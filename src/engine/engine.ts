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

/** The same facts imagined differently from the start. A plain overlay with a later start would leave the old one running until then. */
export const asEdits = (facts: Fact[]): Overlay => facts.map((f) => ({ ...toRow(f), edit: true }));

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
export function whatIf(db: Db, asOf: string, session: number, overlay: Overlay): Promise<Verdict[]> {
  return db.query<Verdict>(`select ${VERDICT} from review_advice($1::date, $2::int, $3::jsonb)`,
    [asOf, session, JSON.stringify(overlay)]);
}

export async function decide(db: Db, d: FamilyDecision): Promise<void> {
  await db.query("select record_decision($1::jsonb)", [JSON.stringify({
    kind: d.kind, session: d.session, choice: d.choice, reason: d.reason, decided_by: d.decidedBy,
  })]);
}

/** What following these pieces of advice would change, ready to pass to `metrics` together with `overlay`. */
export async function adviceEffect(db: Db, asOf: string, session: number, kinds: string[], overlay: Overlay = []): Promise<Overlay> {
  const [row] = await db.query<{ effect: Overlay }>("select advice_effect($1::date, $2::int, $3::text[], $4::jsonb) as effect",
    [asOf, session, kinds, JSON.stringify(overlay)]);
  return row!.effect;
}

/** What one verdict rests on, or null when that session gave no verdict on it. */
export async function why(db: Db, kind: string, session: number): Promise<WhyCard | null> {
  const [row] = await db.query<{ card: WhyCard | null }>("select why_card($1::text, $2::int) as card", [kind, session]);
  return row!.card;
}

/** One step of a verdict: the statement, exactly as it ran, and what it returned. */
export interface Proof { step: string; sql: string; rows: Record<string, unknown>[] }

const quoted = (text: string) => `'${text.replaceAll("'", "''")}'`;

/**
 * The SQL behind one verdict, run again on the stored facts. The values are written into the text, so
 * a reader can paste any of it into psql; every one of them comes from the database, not from a request.
 */
export async function proof(db: Db, { kind, as_of, causes, premises, metric }: WhyCard, session: number): Promise<Proof[]> {
  const [before] = await db.query<{ session: number; as_of: string }>("select session, as_of from review_session where session < $1 order by session desc limit 1", [session]);
  const measured = [...new Set([...premises.map((p) => p.metric), ...(metric ? [metric] : [])])].map(quoted).join(", ");
  const steps = [
    { step: "What this advice rests on", sql: `select role, grp, metric, op, threshold\n  from premise\n where kind = ${quoted(kind)}\n order by role, grp, ord` },
    {
      step: before ? "The same measures, last review and now" : "The measures behind it",
      sql: before
        ? `select metric, b.value as before, n.value as now\n  from metrics(${quoted(as_of)}, ${session}) n\n  left join metrics(${quoted(before.as_of)}, ${before.session}) b using (metric)\n where metric in (${measured})\n order by metric`
        : `select metric, value as now\n  from metrics(${quoted(as_of)}, ${session})\n where metric in (${measured})\n order by metric`,
    },
    { step: "The verdict on record", sql: `select verdict, amount_before, amount_after, metric, value_before, value_after, cause_fact_ids\n  from review\n where session = ${session} and kind = ${quoted(kind)}` },
  ];
  const [cause] = causes;
  if (cause) {
    const without = JSON.stringify([{ id: cause.id, removed: true }]).replaceAll('":', '": ').replaceAll(",", ", ");
    steps.push({ step: `The same question without "${cause.wording}"`, sql: `select reason, done, refusal, amount\n  from evaluate(${quoted(as_of)}, ${session}, ${quoted(without)})\n where kind = ${quoted(kind)}` });
  }
  const run: Proof[] = [];
  for (const step of steps) run.push({ ...step, rows: await db.query(step.sql) });
  return run;
}

/** A fact as the plan uses it on that day. The value is null once it went stale. */
export interface LiveFact {
  id: string;
  kind: Fact["kind"];
  person: string | null;
  label: string | null;
  value: number | null;
  starts_on: string | null;
  ends_on: string | null;
  wording: string;
  shared_by: string;
}

export function liveFacts(db: Db, asOf: string, session: number): Promise<LiveFact[]> {
  return db.query<LiveFact>(
    `select l.id, l.kind, l.person, l.label, l.value, l.starts_on, l.ends_on, f.wording, f.shared_by
       from live_facts($1::date, $2::int) l join fact f on f.id = l.id order by l.id`, [asOf, session]);
}
