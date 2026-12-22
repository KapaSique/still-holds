import type { VerdictName } from "../src/engine/types.ts";
import type { CardView, PremiseView, SessionView } from "../src/views.ts";

export const usd = (n: number) => `${n < 0 ? "−" : ""}$${Math.abs(Math.round(n)).toLocaleString("en-US")}`;

export const longDate = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
export const monthOf = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", timeZone: "UTC" });

/** Groups in the order a family needs them: questions first, finished things last. */
export const GROUPS: { name: string; verdicts: VerdictName[]; note: string }[] = [
  { name: "Needs an answer", verdicts: ["needs_answer"], note: "A fact is missing or out of date" },
  { name: "No longer holds", verdicts: ["no_longer_holds"], note: "A reason for it fell away" },
  { name: "Still holds", verdicts: ["holds_new_amount", "holds"], note: "Its reasons are still true" },
  { name: "New", verdicts: ["new"], note: "Its reasons are true now" },
  { name: "Open again", verdicts: ["reopened"], note: "The reason for the “no” fell away" },
  { name: "Done", verdicts: ["done"], note: "Its goal is reached" },
];

export const VERDICT: Record<VerdictName, string> = {
  done: "Done", needs_answer: "Needs an answer", no_longer_holds: "No longer holds", holds_new_amount: "Still holds, new amount",
  holds: "Still holds", new: "New", reopened: "Open again",
};

/** What one amount of this advice is measured in. */
export const unit = (kind: string) => (kind === "trip" ? "once" : "a month");
export const amountOf = (n: number) => (n === 0 ? "$0 for now" : usd(n));

/** The premises that decided the verdict: a reached goal, the grounds of a refusal, or the reasons. */
export function groundsOf({ verdict, premises }: Pick<CardView, "verdict" | "premises">): PremiseView[] {
  const role = verdict === "done" ? "done" : verdict === "reopened" ? "refusal" : "reason";
  const groups = Map.groupBy(premises.filter((p) => p.role === role), (p) => p.group);
  // one group is enough, so show the one that carries the advice, or carried it last time
  const all = [...groups.values()];
  return all.find((g) => g.every((p) => p.holds)) ?? all.find((g) => g.every((p) => p.held)) ?? all[0] ?? [];
}

const SOURCE: Record<string, string> = { statement: "A statement shows", learning: "Your spending shows" };
export const saidBy = (who: string) => SOURCE[who] ?? `${who} shared`;

export const newest = (sessions: SessionView[]) => sessions.findLast((s) => s.status === "reviewed");

export const list = (parts: string[]) => (parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : (parts[0] ?? ""));

/** The one sentence the main screen exists for, and the rest of the count. */
export function answer(advice: { card: Pick<CardView, "verdict"> }[]): string[] {
  const n = (...names: VerdictName[]) => advice.filter((a) => names.includes(a.card.verdict)).length;
  const [fallen, held, changed, fresh, again, done, asks] = [n("no_longer_holds"), n("holds", "holds_new_amount"), n("holds_new_amount"), n("new"), n("reopened"), n("done"), n("needs_answer")];
  const earlier = fallen + held + done + asks;
  if (earlier === 0) return [`${fresh} pieces of advice to start with.`, "Each one stands on what you shared. When a fact changes, you will see which of them still hold."];
  const parts: (string | false)[] = [
    fallen === 0 ? `All ${earlier} pieces of earlier advice still count.` : `${fallen} of ${earlier} earlier pieces of advice no longer ${fallen === 1 ? "holds" : "hold"}.`,
    fallen > 0 && held > 0 && `${held} still ${held === 1 ? "does" : "do"}${changed > 0 ? `, ${changed === held ? "with a new amount" : `${changed} with a new amount`}` : ""}.`,
    done > 0 && `${done} ${done === 1 ? "is" : "are"} done.`,
    asks > 0 && `${asks} ${asks === 1 ? "needs" : "need"} an answer from you.`,
    fresh + again > 0 && `${list([fresh > 0 ? `${fresh} ${fresh === 1 ? "is" : "are"} new` : "", again > 0 ? `${again} ${again === 1 ? "is" : "are"} open again` : ""].filter(Boolean))}.`,
  ];
  return parts.filter((part) => part !== false);
}

export const capital = (s: string) => s[0]!.toUpperCase() + s.slice(1);
