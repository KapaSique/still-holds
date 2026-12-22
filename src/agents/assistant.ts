import { createHash } from "node:crypto";
import { explainFailure, type At, type MekoPort } from "../meko/port.ts";
import { type CardContext, type ShareCard, toCard } from "./cards.ts";
import type { Hearing, Understood, Writer } from "./claude.ts";
import { amountsIn, checkNumbers } from "./numbers.ts";

export interface Heard {
  reply: string;
  cards: ShareCard[];
  /** Set when the private record did not reach Meko. */
  notice: string | null;
}

/** A line of the prepared story, so that the three sessions run the same way without a model. */
export interface ScriptedLine extends Understood {
  person: string;
  says: string;
}

export interface AssistantOptions {
  person: string;
  port: MekoPort;
  /** The person's own datapack. The assistant is given no other. */
  room: () => Promise<At>;
  writer: Writer | null;
  script: ScriptedLine[];
}

const ISO = /^20\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const COMMON = new Set("about and any anything are can did does for from had has have how into know money month much not our say tell that the their them there they this told was what when where which who why will with you your".split(" "));
const words = (text: string) => new Set((text.toLowerCase().replace(/(\d),(?=\d{3})/g, "$1").match(/[a-z0-9]{3,}/g) ?? []).filter((w) => !COMMON.has(w)));

/** What was understood from one message, and how much of it is already in the private room. */
interface Message {
  understood: Promise<Understood & { failed?: boolean }>;
  saved: Set<string>;
  saving: Promise<unknown>;
}

const FAILED = "I kept this in your private room, but I could not turn it into a card this time. Nothing was offered to the family.";
const NO_MODEL = "I kept this in your private room. Without a model key I cannot turn it into a card, so nothing was offered to the family.";
const ADDS_UP = new Set(["income", "benefit", "commitment", "flexible"]);
/** What the plan can hold under these kinds; anything else would be shown as something it is not. */
const LABELS: Partial<Record<string, string[]>> = { one_off: ["baby"], goal: ["house", "trip"] };

/** One adult's private assistant. It reads and writes that adult's private datapack and nothing else. */
export class PersonalAssistant {
  readonly #o: AssistantOptions;
  readonly #messages = new Map<string, Message>();
  constructor(options: AssistantOptions) {
    this.#o = options;
  }

  /** The same message in the same session is one message: a second click only saves what is missing. */
  async hear(hearing: Omit<Hearing, "person">, session: number, known: (id: string) => CardContext["known"]): Promise<Heard> {
    const { person } = this.#o;
    const seed = `hear-${session}-${createHash("sha256").update(hearing.text).digest("hex").slice(0, 16)}`;
    const message: Message = this.#messages.get(seed) ?? { understood: this.#understand({ ...hearing, person }), saved: new Set(), saving: Promise.resolve() };
    this.#messages.set(seed, message);
    const understood = await message.understood;
    if (understood.failed) this.#messages.delete(seed); // worth asking the model again
    const cards = understood.cards.map((c) => toCard(c, {
      from: person, session, date: hearing.date,
      known: c.fact.supersedes ? known(c.fact.supersedes) : undefined,
      besides: ADDS_UP.has(c.fact.kind) ? hearing.shared.filter((s) => s.kind === c.fact.kind).map((s) => s.wording) : [],
    }));
    const saving = message.saving.then(() => this.#save(message, seed, hearing.text, understood, cards.length));
    message.saving = saving.catch(() => {});
    try {
      await saving;
      return { reply: understood.reply, cards, notice: null };
    } catch (error) {
      return { reply: understood.reply, cards, notice: `This was not saved to your private Meko room: ${explainFailure(error)}.` };
    }
  }

  async #save({ saved }: Message, seed: string, input: string, { reply, remember }: Understood, offered: number): Promise<void> {
    const { person, port, room } = this.#o;
    const at = await room();
    if (!saved.has(seed)) {
      await port.addTurn(at, {
        input, output: reply, seed,
        reasoning: offered > 0 ? `Offered ${person} ${offered} sentences to share. Nothing leaves this room without approval.` : "Kept private. There was nothing to offer the family.",
        plan: ["Keep the message in the private room.", "Offer only what the plan needs, without reasons.", `Wait for ${person} to approve or decline.`],
      });
      saved.add(seed);
    }
    const notes = [...new Set(remember)].filter((text) => !saved.has(text));
    if (notes.length === 0) return;
    const there = new Set((await port.listMemories(at)).map((m) => m.text));
    const results = await Promise.allSettled(notes.map(async (text) => {
      if (!there.has(text)) await port.remember(at, text);
      saved.add(text);
    }));
    const refused = results.find((r) => r.status === "rejected");
    if (refused) throw refused.reason;
  }

  /** Answers from this person's private memories only. */
  async ask(question: string): Promise<{ answer: string; found: string[] }> {
    const wanted = words(question);
    try {
      const memories = await this.#o.port.listMemories(await this.#o.room());
      const found = memories.map((m) => ({ text: m.text, hits: [...words(m.text)].filter((w) => wanted.has(w)).length }))
        .filter((m) => m.hits > 0).sort((a, b) => b.hits - a.hits).slice(0, 3).map((m) => m.text);
      return { answer: found.length > 0 ? "Here is what you told me." : "You have not told me anything about that.", found };
    } catch (error) {
      return { answer: `I cannot look right now: ${explainFailure(error)}.`, found: [] };
    }
  }

  async #understand(hearing: Hearing): Promise<Understood & { failed?: boolean }> {
    const line = this.#o.script.find((l) => l.person === hearing.person && l.says === hearing.text);
    if (line) return line;
    if (!this.#o.writer) return { reply: NO_MODEL, remember: [], cards: [] };
    try {
      return this.#checked(hearing, await this.#o.writer.understand(hearing));
    } catch {
      return { reply: FAILED, remember: [], cards: [], failed: true };
    }
  }

  /** Drops what the message does not support: invented numbers, impossible dates, facts this person never shared. */
  #checked(hearing: Hearing, said: Understood): Understood {
    const sources = [hearing.text, hearing.date];
    // people write "4100" and mean dollars, so the unit is theirs to judge on the card
    const supported = (text: string) => checkNumbers(text, amountsIn(hearing.text), sources);
    const cards = said.cards.filter(({ text, fact }) =>
      text.trim() !== "" && supported(text)
      && [fact.startsOn, fact.endsOn].every((d) => d === undefined || ISO.test(d))
      && (LABELS[fact.kind]?.includes(fact.label ?? "") ?? true)
      && (fact.supersedes === undefined || hearing.shared.some((s) => s.id === fact.supersedes)),
    ).map((card) => {
      const old = hearing.shared.find((s) => s.id === card.fact.supersedes);
      return old && old.kind !== card.fact.kind ? { ...card, fact: { ...card.fact, supersedes: undefined } } : card;
    });
    const reply = supported(said.reply) ? said.reply : "I kept this in your private room.";
    const left = said.cards.length - cards.length;
    return {
      reply: left > 0 ? `${reply} I left out ${left === 1 ? "a sentence" : "some sentences"} I could not check against your words.` : reply,
      remember: said.remember.filter(supported),
      cards,
    };
  }
}
