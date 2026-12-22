import type { VerdictName, WhyCard } from "../engine/types.ts";

/** What an agent knows about one verdict: sentences with finished numbers, nothing to calculate. */
export interface Brief {
  kind: string;
  title: string;
  verdict: string;
  amountBefore: string | null;
  amountAfter: string | null;
  measureBefore: string | null;
  measureAfter: string | null;
  causes: string[];
  refusal: string | null;
}

const VERDICT: Record<VerdictName, string> = {
  done: "Done", needs_answer: "Needs an answer", no_longer_holds: "No longer holds", holds_new_amount: "Still holds, new amount",
  holds: "Still holds", new: "New", reopened: "Open again",
};

export function usd(value: number): string {
  return `${value < 0 ? "-" : ""}$${Math.abs(Math.round(value)).toLocaleString("en-US")}`;
}

const count = (n: number, one: string, many: string) => (n === 0 ? `no ${many}` : `${n} ${n === 1 ? one : many}`);
const left = (n: number) => (n < 0 ? `the month is ${usd(-n)} short` : `${usd(n)} is left each month`);
/** The month after every change the family already knows about. */
const later = (n: number) => (n < 0 ? `later months fall ${usd(-n)} short` : `later months leave ${usd(n)} each`);
const flag = (yes: string, no: string) => (n: number) => (n > 0 ? yes : no);

const MEASURE: Record<string, (n: number) => string> = {
  surplus: left,
  steady_surplus: later,
  room_after_dated: (n) => (n < 0 ? `the month is ${usd(-n)} short once money with a deadline is set aside` : `${usd(n)} is left each month once money with a deadline is set aside`),
  dated_need_monthly: (n) => (n > 0 ? `${usd(n)} a month has to be saved by a deadline` : "nothing has to be saved by a deadline"),
  dated_left: (n) => (n > 0 ? `${usd(n)} still has to be saved by a deadline` : "nothing is left to save by a deadline"),
  dependents: (n) => count(n, "child to plan for", "children to plan for"),
  earners: (n) => count(n, "income", "incomes"),
  adult_at_home: flag("a parent is at home", "no parent is at home"),
  childcare_planned: flag("childcare is planned", "no childcare is planned"),
  card_apr: (n) => `the card charges ${n}% a year`,
  card_balance: (n) => `${usd(n)} is owed on the card`,
  car_saving: (n) => `refinancing frees ${usd(n)} a month`,
  buffer_months: (n) => `the buffer covers ${n} months`,
  house_left: (n) => `${usd(n)} is missing for the house`,
  trip_ahead: flag("the trip is still ahead", "the trip date has passed"),
};

/** Each premise of the catalogue as a statement that is either true or not. */
const RULE: Record<string, string> = {
  "steady_surplus >= 0": "Later months do not run short",
  "steady_surplus < 0": "Later months run short",
  "card_apr >= 10": "The card charges 10% a year or more",
  "card_balance < 1": "The card is paid off",
  "dated_left >= 1": "Something still has to be saved by a deadline",
  "dated_left < 1": "Nothing is left to save by a deadline",
  "dated_goal = 1": "There is a cost with a deadline",
  "dependents = 0": "There are no children to plan for",
  "dependents >= 1": "There is a child to plan for",
  "earners >= 2": "Two people bring in money",
  "earners = 1": "One person brings in money",
  "buffer_months >= 3": "The buffer covers 3 months",
  "buffer_months >= 6": "The buffer covers 6 months",
  "dated_need_monthly = 0": "Nothing has to be saved by a deadline",
  "house_left < 1": "The house fund is full",
  "trip_ahead = 1": "The trip is still ahead",
  "childcare_planned = 1": "Childcare is planned",
  "adult_at_home = 0": "No parent is at home",
  "adult_at_home >= 1": "A parent is at home",
  "car_saving >= 1": "Refinancing frees money each month",
};

export const ruleFor = ({ metric, op, threshold }: { metric: string; op: string; threshold: number }): string =>
  RULE[`${metric} ${op} ${threshold}`] ?? `${metric} ${op} ${threshold}`;

const AMOUNT: Record<string, (n: number, saving?: number | null) => string> = {
  flex_cap: (n) => `up to ${usd(n)} a month`,
  flex_cut: (n) => `down to ${usd(n)} a month`,
  trip: (n) => `${usd(n)} once`,
  childcare_delay: (n) => `frees ${usd(n)} a month`,
  // the amount is what the family would pay, so it never stands alone: it would read as money saved
  car_refi: (n, saving) => (saving ? `frees ${usd(saving)} a month, new payment ${usd(n)}` : `new payment ${usd(n)} a month`),
};

export const amount = (kind: string, n: number | null, saving?: number | null) => {
  if (n === null) return null;
  return n === 0 ? "$0 a month until there is money for it" : (AMOUNT[kind] ?? ((x: number) => `${usd(x)} a month`))(n, saving);
};
export const measure = (metric: string | null, n: number | null) => (metric === null || n === null ? null : (MEASURE[metric]?.(n) ?? null));

const SOURCE: Record<string, string> = { statement: "The statements say", learning: "Your spending shows" };

export function toBrief(card: WhyCard): Brief {
  return {
    kind: card.kind,
    title: card.title,
    verdict: VERDICT[card.verdict],
    amountBefore: amount(card.kind, card.amount_before, card.saving_before),
    amountAfter: amount(card.kind, card.amount_after, card.saving_after),
    measureBefore: measure(card.metric, card.value_before),
    measureAfter: measure(card.metric, card.value_after),
    causes: card.causes.map((c) => `${SOURCE[c.shared_by] ?? `${c.shared_by} said`}: "${c.wording}"`),
    refusal: card.refusal && `${card.refusal.decided_by} said no before: "${card.refusal.reason}"`,
  };
}

const sentence = (text: string | null) => text && `${text[0]!.toUpperCase()}${text.slice(1)}${/[.!?]"?$/.test(text) ? "" : "."}`;
const PAST: Record<string, string> = { is: "was", has: "had", leave: "left", fall: "fell", covers: "covered", charges: "charged", frees: "freed" };
/** A measure as it was at the last review. The verbs are the ones MEASURE uses. */
const past = (measured: string) => measured.replace(/\b(is|has|leave|fall|covers|charges|frees)\b/g, (verb) => PAST[verb]!);
const join = (...parts: (string | null | false | undefined)[]) => parts.filter(Boolean).map((p) => sentence(p as string)).join(" ");

/** The text shown when no model is set up, or when its text failed the number check. */
export function noteFor(b: Brief): string {
  const changed = b.measureBefore && b.measureAfter && b.measureBefore !== b.measureAfter
    ? `Before, ${past(b.measureBefore)}; now ${b.measureAfter}` : b.measureAfter && `Now ${b.measureAfter}`;
  switch (b.verdict) {
    case VERDICT.done: return join("Done", b.measureAfter, ...b.causes);
    case VERDICT.needs_answer: return join("A fact behind this is missing or out of date, so we ask instead of guessing");
    case VERDICT.holds: return join(`Nothing it rests on has changed: ${b.amountAfter}`);
    case VERDICT.holds_new_amount: return join(`Still right, but the amount goes from ${b.amountBefore} to ${b.amountAfter}`, b.measureAfter, ...b.causes);
    case VERDICT.reopened: return join(b.refusal, changed, ...b.causes, b.amountAfter);
    // the refinancing amount already says what the measure would repeat
    case VERDICT.new: return join(b.amountAfter, b.kind !== "car_refi" && b.measureAfter, ...b.causes);
    default: return join(changed, ...b.causes);
  }
}

/** What Meko's trace keeps for one verdict. */
export function reasoningFor(b: Brief): string {
  const move = b.measureBefore === b.measureAfter ? b.measureAfter : [b.measureBefore, b.measureAfter].filter(Boolean).join(" -> ");
  return `${b.title}: ${join(b.verdict, move, ...b.causes)}`;
}

export interface MoneyBrief {
  surplus: number | null;
  steadySurplus: number | null;
  monthsUntilEmpty: number | null;
  /** Monthly money the plan gives out, by advice title. */
  shares: { title: string; amount: number }[];
  /** Shares the family said no to. The money is not moved to anything else. */
  refused: { title: string; amount: number }[];
  /** Where each piece of new advice brings the month, in order. */
  path: { title: string; steadySurplus: number }[];
}

export function summaryFor(m: MoneyBrief): string {
  if (m.surplus === null || m.steadySurplus === null) return "A fact the plan needs is missing or out of date, so some amounts wait for your answer.";
  if (m.steadySurplus >= 0) {
    const shares = m.shares.map((s) => `${usd(s.amount)} for "${s.title}"`);
    return join(left(m.surplus), shares.length > 0 && `It goes like this: ${shares.join(", ")}`,
      ...m.refused.map((r) => `${usd(r.amount)} stays free, because you said no to "${r.title}"`),
      m.steadySurplus !== m.surplus && later(m.steadySurplus));
  }
  const end = m.path.at(-1);
  const steps = m.path.map((p) => `"${p.title}"`);
  return join(`If nothing changes, ${later(m.steadySurplus)}${m.monthsUntilEmpty === null ? "" : ` and the savings run out within ${count(m.monthsUntilEmpty, "month", "months")}`}`,
    end && `If you follow ${steps.length > 1 ? `${steps.slice(0, -1).join(", ")} and ${steps.at(-1)}` : steps[0]}, ${later(end.steadySurplus)}`);
}
