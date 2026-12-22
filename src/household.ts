import { createHash, randomUUID } from "node:crypto";
import { PersonalAssistant, type Heard, type ScriptedLine } from "./agents/assistant.ts";
import { type ShareCard, toCard, unsaid } from "./agents/cards.ts";
import type { Writer } from "./agents/claude.ts";
import { type Agent, agentFor, type Note, planOf, reasoningOf, SUMMARY, writeNotes } from "./agents/specialists.ts";
import { type MoneyBrief, toBrief } from "./agents/templates.ts";
import type { Db } from "./engine/db.ts";
import { addFact, adviceEffect, applyEvent, metrics, review, why } from "./engine/engine.ts";
import type { Fact, WhyCard } from "./engine/types.ts";
import { type At, explainFailure, type MekoPort, type Trace } from "./meko/port.ts";
import type { Opening } from "./story/private.ts";

export const DISCLAIMER = "Synthetic data. Demonstration only. Not financial advice.";
export const HOUSEHOLD = "household";

/** New advice that changes the monthly numbers, biggest first. */
const PATH = ["childcare_delay", "flex_cut", "car_refi"];
const MONTHLY_SHARES = ["card_extra", "baby_fund", "buffer_3m", "buffer_6m", "house"];

/** A request the person can fix; the message is written for them. */
export class ShareError extends Error {
  override name = "ShareError";
}

export interface HouseholdOptions {
  db: Db;
  /** One Meko account per adult. The first one owns the household datapack. */
  accounts: Record<string, MekoPort>;
  writer?: Writer | null;
  script?: ScriptedLine[];
}

export interface AdviceView {
  card: WhyCard;
  agent: Agent;
  text: string;
  writtenBy: Note["writtenBy"];
  traceSaved: boolean;
}

export interface SessionReport {
  session: number;
  date: string;
  title: string;
  advice: AdviceView[];
  summary: string;
  path: { kind: string; title: string; steadySurplus: number }[];
  /** Says what is missing from Meko. The plan itself never depends on it. */
  notice: string | null;
}

export interface TraceView {
  status: "saved" | "still_writing" | "not_saved" | "unavailable";
  trace: Trace | null;
  message: string | null;
}

interface NoteRow {
  kind: string;
  agent: Agent;
  body: string;
  written_by: Note["writtenBy"];
  datapack_id: string | null;
  conversation_id: string | null;
  message_id: string | null;
}

interface EventRow { id: string; session: number; happened_on: string; title: string }

export class Household {
  readonly #db: Db;
  readonly #accounts: Map<string, MekoPort>;
  readonly #owner: string;
  readonly #writer: Writer | null;
  readonly #assistants: Map<string, PersonalAssistant>;
  readonly #rooms = new Map<string, Promise<At>>();
  readonly #cards = new Map<string, ShareCard>();
  #queue: Promise<unknown> = Promise.resolve();

  constructor({ db, accounts, writer = null, script = [] }: HouseholdOptions) {
    this.#db = db;
    this.#accounts = new Map(Object.entries(accounts));
    this.#owner = Object.keys(accounts)[0]!;
    this.#writer = writer;
    this.#assistants = new Map([...this.#accounts].map(([person, port]) =>
      [person, new PersonalAssistant({ person, port, writer, script, room: () => this.#room(person, "private") })]));
  }

  // --- private rooms -------------------------------------------------------------------------------

  /** Something an adult tells their own assistant. Only cards they approve later leave the room. */
  async hear(person: string, session: number, text: string): Promise<Heard> {
    const { happened_on } = await this.#event(session);
    const shared = await this.#db.query<{ id: string; wording: string }>("select id, wording from fact where shared_by = $1 order by session, id", [person]);
    const known = await this.#knownFacts();
    const heard = await this.#assistant(person).hear({ date: happened_on, text, shared }, session, (id) => known.get(id));
    for (const card of heard.cards) if (!this.#cards.has(card.id)) this.#cards.set(card.id, card);
    return heard;
  }

  ask(person: string, question: string): Promise<{ answer: string; found: string[] }> {
    return this.#assistant(person).ask(question);
  }

  /** Cards this person may see: their own, and learnings that wait for either adult. */
  cardsFor(person: string): ShareCard[] {
    this.#assistant(person);
    return [...this.#cards.values()].filter((c) => c.from === person || c.from === "learning");
  }

  // --- the household -------------------------------------------------------------------------------

  /** Starts a session with the statements everybody can see. Repeating it changes nothing. */
  openSession({ session, date, title, facts, learnings }: Opening): Promise<{ notice: string | null }> {
    return this.#inTurn(async () => {
      await applyEvent(this.#db, { id: eventId(session), session, date, title, facts });
      const known = await this.#knownFacts();
      for (const offer of learnings) {
        const card = toCard(offer, { from: "learning", session, known: offer.fact.supersedes ? known.get(offer.fact.supersedes) : undefined });
        if (!this.#cards.has(card.id) && !known.has(card.id)) this.#cards.set(card.id, card);
      }
      return { notice: await this.#saveFacts(session) };
    });
  }

  /**
   * Puts one approved sentence into the family plan and into the household datapack.
   * `text` is what the person approved, word for word; nothing else of theirs is sent.
   */
  share(cardId: string, by: string, approved: { text: string; value?: number }): Promise<{ notice: string | null }> {
    return this.#inTurn(async () => {
      const card = this.#cardFor(cardId, by);
      if (card.status === "shared") return { notice: await this.#saveFacts(card.session) };
      if (card.status === "declined") throw new ShareError("This card was declined. Tell your assistant again if you changed your mind.");
      const text = approved.text.trim();
      if (!text) throw new ShareError("Write the sentence the family should see.");
      const fact: Fact = { ...card.fact, value: approved.value ?? card.fact.value, wording: text };
      const replaced = fact.supersedes ? (await this.#knownFacts()).get(fact.supersedes) : undefined;
      const missing = unsaid(fact, text, replaced);
      if (missing.length > 0) throw new ShareError(`The plan would also record ${missing.join(" and ")}, which your sentence does not say. Add it, or decline the card.`);
      const session = await this.#openFor(card.session);
      // the headline belongs to the sentence it was shown with
      await addFact(this.#db, eventId(session), fact, text === card.text ? card.headline : undefined);
      this.#cards.set(cardId, { ...card, session, status: "shared", text, fact });
      return { notice: await this.#saveFacts(session) };
    });
  }

  /** Keeps a card private for good. Nothing is written anywhere the other adult could look. */
  decline(cardId: string, by: string): void {
    const card = this.#cardFor(cardId, by);
    if (card.status === "shared") throw new ShareError("The family already has this sentence.");
    this.#cards.set(cardId, { ...card, status: "declined" });
  }

  /**
   * Reviews all earlier advice, has the agents explain the result and saves their traces.
   * The verdicts come first and need nothing but the database. Calling it again keeps them and
   * only saves what Meko is still missing.
   */
  review(session: number): Promise<SessionReport> {
    return this.#inTurn(async () => {
      const event = await this.#event(session);
      const verdicts = await review(this.#db, event.happened_on, session);
      const cards = await this.#whyCards(session, verdicts.map((v) => v.kind));
      const { money, path } = await this.#money(event, cards);
      if ((await this.#notes(session)).length <= cards.length) await this.#keepNotes(session, await writeNotes(this.#writer, cards, money));

      const notices = [await this.#saveFacts(session)];
      // earlier sessions too: Meko may have been down when they were reviewed
      for (const past of await this.#db.query<EventRow & { kinds: string[] }>(UNSAVED_SESSIONS, [session])) {
        const about = past.session === session ? cards : await this.#whyCards(past.session, past.kinds);
        notices.push(await this.#saveTraces(past, about), await this.#savePlan(past, about));
      }
      const notes = new Map((await this.#notes(session)).map((n) => [n.kind, n]));
      return {
        session, date: event.happened_on, title: event.title, path,
        advice: cards.map((card) => {
          const note = notes.get(card.kind)!;
          return { card, agent: note.agent, text: note.body, writtenBy: note.written_by, traceSaved: note.message_id !== null };
        }),
        summary: notes.get(SUMMARY)!.body,
        notice: [...new Set(notices.filter(Boolean))].join(" ") || null,
      };
    });
  }

  /** The trace behind one verdict, read back from Meko through the reader's own account. */
  async trace(session: number, kind: string, reader: string): Promise<TraceView> {
    const note = (await this.#notes(session)).find((n) => n.kind === kind);
    if (!note) throw new Error(`session ${session} says nothing about "${kind}"`);
    if (!note.message_id) return { status: "not_saved", trace: null, message: "The trace of this verdict was not saved to Meko." };
    try {
      const trace = await this.#port(reader).readTrace({ datapack: note.datapack_id!, conversation: note.conversation_id! }, note.message_id);
      return trace ? { status: "saved", trace, message: null } : { status: "still_writing", trace: null, message: "Meko is still writing this trace." };
    } catch (error) {
      return { status: "unavailable", trace: null, message: `The trace cannot be read now: ${explainFailure(error)}.` };
    }
  }

  // --- saving to Meko ------------------------------------------------------------------------------

  /** Saves every shared fact Meko does not have yet, each through the account of whoever shared it. */
  async #saveFacts(session: number): Promise<string | null> {
    const missing = await this.#db.query<{ id: string; wording: string; shared_by: string }>(
      "select id, wording, shared_by from fact where meko_memory_id is null and session <= $1 order by session, id", [session]);
    const byAccount = Map.groupBy(missing, (f) => (this.#accounts.has(f.shared_by) ? f.shared_by : this.#owner));
    let failure: string | null = null;
    for (const [person, facts] of byAccount) {
      try {
        const port = this.#port(person);
        const at = await this.#room(person, HOUSEHOLD);
        // a sentence that is already there is linked, not written twice
        const [shared, waiting] = [await port.listShared(at), await port.listMemories(at)];
        const idOf = new Map([...waiting, ...shared].map((m) => [m.text, m.id]));
        const isShared = new Set(shared.map((m) => m.id));
        // balances often repeat word for word between sessions: one sentence is one memory
        const sentences = [...Map.groupBy(facts, (f) => f.wording)].map(([text, same]) => ({ text, facts: same.map((f) => f.id) }));
        for (let i = 0; i < sentences.length; i += 5) {
          const batch = await Promise.allSettled(sentences.slice(i, i + 5).map(async (s) => ({ facts: s.facts, memory: idOf.get(s.text) ?? await port.remember(at, s.text) })));
          const stored = batch.flatMap((b) => (b.status === "fulfilled" ? [b.value] : []));
          const fresh = stored.map((s) => s.memory).filter((id) => !isShared.has(id));
          if (fresh.length > 0) await port.promote(at, fresh);
          for (const s of stored) await this.#db.query("update fact set meko_memory_id = $1 where id = any ($2)", [s.memory, s.facts]);
          const refused = batch.find((b) => b.status === "rejected");
          if (refused) throw refused.reason;
        }
      } catch (error) {
        failure ??= `The plan has every shared fact, but some are not saved to Meko: ${explainFailure(error)}.`;
      }
    }
    return failure;
  }

  /** One turn per agent. Its reasoning is what the "Why?" panel reads back. */
  async #saveTraces(event: EventRow, cards: WhyCard[]): Promise<string | null> {
    const missing = Map.groupBy((await this.#notes(event.session)).filter((n) => !n.message_id), (n) => n.agent);
    if (missing.size === 0) return null;
    try {
      const port = this.#port(this.#owner);
      const at = await this.#room(this.#owner, HOUSEHOLD);
      const byKind = new Map(cards.map((c) => [c.kind, c]));
      const saved = await Promise.allSettled([...missing].map(async ([agent, notes]) => {
        const about = notes.flatMap((n) => byKind.get(n.kind) ?? []);
        const message = await port.addTurn(at, {
          input: `Session ${event.session}, "${event.title}": ${agent === "Coordinator" ? "how does the whole plan look now?" : `which ${agent.toLowerCase()} advice still holds?`}`,
          output: notes.map((n) => (n.kind === SUMMARY ? n.body : `${byKind.get(n.kind)!.title}: ${n.body}`)).join("\n"),
          reasoning: agent === "Coordinator" ? reasoningOf(cards.filter((c) => c.verdict !== "holds")) || "No fact changed since the last review." : reasoningOf(about),
          plan: planOf(agent, about.map(toBrief)),
          seed: `review-${event.session}-${agent}`,
        });
        await this.#db.query("update advice_note set datapack_id = $1, conversation_id = $2, message_id = $3 where session = $4 and agent = $5",
          [at.datapack, at.conversation, message, event.session, agent]);
      }));
      const refused = saved.find((s) => s.status === "rejected");
      if (refused) throw refused.reason;
      return null;
    } catch (error) {
      return `The plan is up to date, but its trace is not saved to Meko: ${explainFailure(error)}.`;
    }
  }

  /** The plan as a file. Each version names the hash of the one before it. */
  async #savePlan(event: EventRow, cards: WhyCard[]): Promise<string | null> {
    const versions = await this.#db.query<{ session: number; content_hash: string; saved: boolean }>("select * from plan_version where session <= $1 order by session desc", [event.session]);
    const current = versions.find((v) => v.session === event.session);
    if (current?.saved) return null;
    const notes = new Map((await this.#notes(event.session)).map((n) => [n.kind, n.body]));
    const body = JSON.stringify({
      note: DISCLAIMER, session: event.session, date: event.happened_on, title: event.title,
      previous: versions.find((v) => v.session < event.session)?.content_hash ?? null,
      summary: notes.get(SUMMARY),
      advice: cards.map((c) => ({ kind: c.kind, title: c.title, verdict: c.verdict, before: c.amount_before, after: c.amount_after, because: notes.get(c.kind) })),
    }, null, 2);
    const hash = createHash("sha256").update(body).digest("hex");
    await this.#db.query("insert into plan_version (session, content_hash) values ($1, $2) on conflict (session) do nothing", [event.session, hash]);
    try {
      const at = await this.#room(this.#owner, HOUSEHOLD);
      await this.#port(this.#owner).putArtifact(at, { filename: `plan-session-${event.session}.json`, contentType: "application/json", body });
      await this.#db.query("update plan_version set saved = true where session = $1", [event.session]);
      return null;
    } catch (error) {
      return `This version of the plan is not saved as a file in Meko: ${explainFailure(error)}.`;
    }
  }

  // --- helpers -------------------------------------------------------------------------------------

  async #money(event: EventRow, cards: WhyCard[]): Promise<{ money: MoneyBrief; path: SessionReport["path"] }> {
    const { happened_on: date, session } = event;
    const now = await metrics(this.#db, date, session);
    const path: SessionReport["path"] = [];
    if (now.steady_surplus != null && now.steady_surplus < 0) {
      const followed: string[] = [];
      for (const kind of PATH) {
        const card = cards.find((c) => c.kind === kind && c.amount_after !== null);
        if (!card) continue;
        followed.push(kind);
        const after = await metrics(this.#db, date, session, await adviceEffect(this.#db, date, session, followed));
        path.push({ kind, title: card.title, steadySurplus: after.steady_surplus! });
      }
    }
    const shares = cards.filter((c) => MONTHLY_SHARES.includes(c.kind) && (c.amount_after ?? 0) > 0).map((c) => ({ title: c.title, amount: c.amount_after! }));
    return { path, money: { surplus: now.surplus ?? null, steadySurplus: now.steady_surplus ?? null, monthsUntilEmpty: now.months_until_empty ?? null, shares, path } };
  }

  async #keepNotes(session: number, notes: Note[]): Promise<void> {
    for (const n of notes) {
      await this.#db.query("insert into advice_note (session, kind, agent, body, written_by) values ($1, $2, $3, $4, $5) on conflict do nothing", [session, n.kind, n.agent, n.body, n.writtenBy]);
    }
  }

  #notes(session: number): Promise<NoteRow[]> {
    return this.#db.query<NoteRow>("select kind, agent, body, written_by, datapack_id, conversation_id, message_id from advice_note where session = $1 order by agent, kind", [session]);
  }

  async #whyCards(session: number, kinds: string[]): Promise<WhyCard[]> {
    const cards: WhyCard[] = [];
    for (const kind of kinds) cards.push((await why(this.#db, kind, session))!);
    return cards;
  }

  /** The session that can still take a fact: the card's own, or a later one if that was reviewed meanwhile. */
  async #openFor(session: number): Promise<number> {
    const [open] = await this.#db.query<{ session: number }>(
      "select session from event where session >= $1 and session > coalesce((select max(session) from review_session), 0) order by session limit 1", [session]);
    if (!open) throw new ShareError("The plan was reviewed before you shared this. Share it when the next check-in opens.");
    return open.session;
  }

  async #event(session: number): Promise<EventRow> {
    const [event] = await this.#db.query<EventRow>("select id, session, happened_on, title from event where id = $1", [eventId(session)]);
    if (!event) throw new Error(`session ${session} is not open`);
    return event;
  }

  async #knownFacts(): Promise<Map<string, Pick<Fact, "value" | "label" | "startsOn" | "endsOn">>> {
    const rows = await this.#db.query<{ id: string; value: number | null; label: string | null; starts_on: string | null; ends_on: string | null }>("select id, value, label, starts_on, ends_on from fact");
    return new Map(rows.map((r) => [r.id, { value: r.value, label: r.label ?? undefined, startsOn: r.starts_on ?? undefined, endsOn: r.ends_on ?? undefined }]));
  }

  #cardFor(id: string, by: string): ShareCard {
    this.#assistant(by);
    const card = this.#cards.get(id);
    // the same answer for "not yours" and "no such card": even its existence is private
    if (!card || (card.from !== by && card.from !== "learning")) throw new ShareError("There is no such card in your room.");
    return card;
  }

  #assistant(person: string): PersonalAssistant {
    const found = this.#assistants.get(person);
    if (!found) throw new Error(`"${person}" is not in this household`);
    return found;
  }

  #port(person: string): MekoPort {
    const found = this.#accounts.get(person);
    if (!found) throw new Error(`"${person}" is not in this household`);
    return found;
  }

  /** The person's conversation in their own datapack or in the household one. A failed start is tried again. */
  #room(person: string, where: "private" | typeof HOUSEHOLD): Promise<At> {
    const key = `${person}/${where}`;
    const open = this.#rooms.get(key) ?? this.#openRoom(person, where);
    this.#rooms.set(key, open);
    open.catch(() => this.#rooms.delete(key));
    return open;
  }

  async #openRoom(person: string, where: "private" | typeof HOUSEHOLD): Promise<At> {
    const port = this.#port(person);
    const packs = await port.datapacks();
    const pack = where === HOUSEHOLD ? packs.find((p) => p.name === HOUSEHOLD) : packs.find((p) => p.name !== HOUSEHOLD && p.role === "owner");
    if (!pack) throw new Error(`${person}'s Meko account has no ${where} datapack`);
    const [run] = await this.#db.query<{ id: string }>("insert into app_run select $1 where not exists (select 1 from app_run) returning id", [randomUUID()]);
    const id = run?.id ?? (await this.#db.query<{ id: string }>("select id from app_run"))[0]!.id;
    return port.startConversation(pack.id, where === HOUSEHOLD ? "Family plan" : "My private room", `still-holds-${id}-${where}`);
  }

  /** Runs changes to the shared plan one at a time, so that a double click cannot write twice. */
  #inTurn<T>(work: () => Promise<T>): Promise<T> {
    const result = this.#queue.then(work);
    this.#queue = result.catch(() => {});
    return result;
  }
}

const UNSAVED_SESSIONS = `
  select e.id, e.session, e.happened_on, e.title, (select array_agg(r.kind order by r.position) from review r where r.session = e.session) as kinds
    from event e join review_session s on s.session = e.session
   where e.session <= $1 and e.id = 'session-' || e.session
     and (exists (select 1 from advice_note n where n.session = e.session and n.message_id is null)
          or not exists (select 1 from plan_version p where p.session = e.session and p.saved))
   order by e.session`;

const eventId = (session: number) => `session-${session}`;
