import type { Db } from "./db.ts";
import type { Fact, FamilyDecision, LifeEvent, Verdict, WhyCard } from "./types.ts";

/** One row of a fact overlay, in the shape schema.sql reads. */
export type Overlay = unknown[];

const toRow = (f: Fact) => ({
  id: f.id, kind: f.kind, person: f.person, label: f.label, value: f.value,
  starts_on: f.startsOn, ends_on: f.endsOn, stale_after: f.staleAfter,
  shared_by: f.sharedBy, wording: f.wording, supersedes: f.supersedes,
});

export const toOverlay = (facts: Fact[]): Overlay => facts.map(toRow);

/** Stores an event. Returns false when it was already stored. */
export async function applyEvent(db: Db, event: LifeEvent): Promise<boolean> {
  const payload = { ...event, facts: event.facts.map(toRow) };
  const [row] = await db.query<{ added: boolean }>("select apply_event($1::jsonb) as added", [JSON.stringify(payload)]);
  return row!.added;
}

/** Adds one approved fact to an open event. `title` replaces the event's headline. */
export async function addFact(db: Db, eventId: string, fact: Fact, title?: string): Promise<void> {
  await db.query("select add_fact($1::text, $2::jsonb, $3::text)", [eventId, JSON.stringify(toRow(fact)), title ?? null]);
}

export async function metrics(db: Db, asOf: string, session: number, overlay: Overlay = []): Promise<Record<string, number | null>> {
  const rows = await db.query<{ metric: string; value: number | null }>(
    "select metric, value from metrics($1::date, $2::int, $3::jsonb)", [asOf, session, JSON.stringify(overlay)]);
  return Object.fromEntries(rows.map((r) => [r.metric, r.value]));
}

const VERDICT = "kind, verdict, amount_before, amount_after, metric, value_before, value_after, cause_fact_ids";

/** Reviews all earlier advice against what is known in `session` and remembers the result. */
export async function review(db: Db, asOf: string, session: number): Promise<Verdict[]> {
  await db.query("select record_review($1::date, $2::int)", [asOf, session]);
  return db.query<Verdict>(`select ${VERDICT} from review where session = $1 order by position`, [session]);
}

/** The same review for facts that are only imagined. Writes nothing. */
export function whatIf(db: Db, asOf: string, session: number, facts: Fact[]): Promise<Verdict[]> {
  return db.query<Verdict>(`select ${VERDICT} from review_advice($1::date, $2::int, $3::jsonb)`,
    [asOf, session, JSON.stringify(toOverlay(facts))]);
}

export async function decide(db: Db, d: FamilyDecision): Promise<void> {
  await db.query("select record_decision($1::jsonb)", [JSON.stringify({
    kind: d.kind, session: d.session, choice: d.choice, reason: d.reason, decided_by: d.decidedBy,
  })]);
}

/** What following these pieces of advice would change, ready to pass to `metrics`. */
export async function adviceEffect(db: Db, asOf: string, session: number, kinds: string[]): Promise<Overlay> {
  const [row] = await db.query<{ effect: Overlay }>("select advice_effect($1::date, $2::int, $3::text[]) as effect", [asOf, session, kinds]);
  return row!.effect;
}

/** What one verdict rests on, or null when that session gave no verdict on it. */
export async function why(db: Db, kind: string, session: number): Promise<WhyCard | null> {
  const [row] = await db.query<{ card: WhyCard | null }>("select why_card($1::text, $2::int) as card", [kind, session]);
  return row!.card;
}
