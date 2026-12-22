/** One thing the household knows. Facts are never edited: a newer fact supersedes an older one. */
export interface Fact {
  id: string;
  kind:
    | "adult" | "child"
    | "income" | "benefit" | "leave"
    | "essential" | "flexible" | "commitment"
    | "debt_balance" | "debt_apr" | "debt_min" | "quote"
    | "balance" | "goal" | "one_off" | "paid";
  /** Dollars, or percent for `debt_apr` and `leave` (share of pay that remains). */
  value?: number | null;
  person?: string;
  label?: string;
  startsOn?: string;
  endsOn?: string;
  /** After this date the value counts as unknown and the family is asked again. */
  staleAfter?: string;
  sharedBy: string;
  /** The exact sentence the person approved for the household. */
  wording: string;
  supersedes?: string;
}

/** Something that happened: a batch of facts plus the family's answers to earlier advice. */
export interface LifeEvent {
  id: string;
  session: number;
  date: string;
  title: string;
  facts: Fact[];
}

export interface FamilyDecision {
  kind: string;
  session: number;
  choice: "accepted" | "declined";
  reason: string;
  decidedBy: string;
}

export type VerdictName =
  | "done" | "needs_answer" | "no_longer_holds" | "holds_new_amount" | "holds" | "new" | "reopened";

export interface Verdict {
  kind: string;
  verdict: VerdictName;
  amount_before: number | null;
  amount_after: number | null;
  /** The measured value the verdict turns on. */
  metric: string | null;
  value_before: number | null;
  value_after: number | null;
  /** New facts that caused the verdict, strongest first. */
  cause_fact_ids: string[];
}

export interface SharedFact {
  id: string;
  wording: string;
  shared_by: string;
  session: number;
  happened_on: string;
  meko_memory_id: string | null;
}

/** What the advice frees each month when its amount says something else: a refinanced loan's amount is the new payment. */
export interface Saving { saving_before: number | null; saving_after: number | null }

export interface WhyCard extends Omit<Verdict, "cause_fact_ids">, Saving {
  title: string;
  as_of: string;
  premises: {
    role: "reason" | "done" | "refusal";
    group: number;
    metric: string;
    op: ">=" | "<" | "=";
    threshold: number;
    before: number | null;
    after: number | null;
    /** Whether the premise was true at the last review and is true now; null when nobody knows. */
    held: boolean | null;
    holds: boolean | null;
  }[];
  causes: SharedFact[];
  /** Every fact behind the measured value. */
  facts: SharedFact[];
  /** The family's earlier "no" to this advice, if there was one. */
  refusal: { reason: string; decided_by: string; session: number } | null;
}
