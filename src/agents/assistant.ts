import { createHash } from "node:crypto";
import { explainFailure, type At, type MekoPort } from "../meko/port.ts";
import { type CardContext, type ShareCard, toCard } from "./cards.ts";
import type { Hearing, Understood, Writer } from "./claude.ts";
import { checkNumbers } from "./numbers.ts";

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

/** One adult's private assistant. It reads and writes that adult's private datapack and nothing else. */
export class PersonalAssistant {
  readonly #o: AssistantOptions;
  constructor(options: AssistantOptions) {
    this.#o = options;
  }

  async hear(hearing: Omit<Hearing, "person">, session: number, known: (id: string) => CardContext["known"]): Promise<Heard> {
    const { person, port, room } = this.#o;
    const understood = await this.#understand({ ...hearing, person });
    const cards = understood.cards.map((c) => toCard(c, { from: person, session, known: c.fact.supersedes ? known(c.fact.supersedes) : undefined }));
    let notice: string | null = null;
    try {
      const at = await room();
      await port.addTurn(at, {
        input: hearing.text,
        output: understood.reply,
        reasoning: cards.length > 0 ? `Offered ${person} ${cards.length} sentences to share. Nothing leaves this room without approval.` : "Kept private. There was nothing to offer the family.",
        plan: ["Keep the message in the private room.", "Offer only what the plan needs, without reasons.", `Wait for ${person} to approve or decline.`],
        seed: `hear-${session}-${createHash("sha256").update(hearing.text).digest("hex").slice(0, 16)}`,
      });
      await Promise.all(understood.remember.map((text) => port.remember(at, text)));
    } catch (error) {
      notice = `This was not saved to your private Meko room: ${explainFailure(error)}.`;
    }
    return { reply: understood.reply, cards, notice };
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

  async #understand(hearing: Hearing): Promise<Understood> {
    const line = this.#o.script.find((l) => l.person === hearing.person && l.says === hearing.text);
    if (line) return line;
    if (!this.#o.writer) return { reply: "I kept this in your private room. Without a model key I cannot turn it into a card, so nothing was offered to the family.", remember: [], cards: [] };
    try {
      return this.#checked(hearing, await this.#o.writer.understand(hearing));
    } catch {
      return { reply: "I kept this in your private room, but I could not turn it into a card this time. Nothing was offered to the family.", remember: [], cards: [] };
    }
  }

  /** Drops cards with invented numbers, impossible dates or references to facts this person never shared. */
  #checked(hearing: Hearing, said: Understood): Understood {
    const sources = [hearing.text, hearing.date];
    const cards = said.cards.filter(({ text, headline, fact }) =>
      text.trim() !== "" && checkNumbers(`${text} ${headline ?? ""}`, [], sources)
      && [fact.startsOn, fact.endsOn].every((d) => d === undefined || ISO.test(d))
      && (fact.supersedes === undefined || hearing.shared.some((s) => s.id === fact.supersedes)));
    const reply = checkNumbers(said.reply, [], sources) ? said.reply : "I kept this in your private room. These are the sentences I would offer the family.";
    return { ...said, reply, cards };
  }
}
