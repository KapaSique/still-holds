import type { ShareCard } from "./agents/cards.ts";
import type { Proof } from "./engine/engine.ts";
import type { WhyCard } from "./engine/types.ts";
import type { AdviceView, SessionReport, TimelineRow, TraceView } from "./household.ts";

type Premise = WhyCard["premises"][number];

/** What the API answers with. The screens import these types, so both sides change together. */

export interface StatusView {
  disclaimer: string;
  people: string[];
  mode: "stand-in" | "cloud";
  hasWriter: boolean;
  canRestart: boolean;
}

export interface SessionView extends TimelineRow {
  status: "reviewed" | "open" | "next" | "later";
}

export interface HomeView {
  person: string;
  sessions: SessionView[];
  waiting: number;
  /** The app is writing to Meko now. */
  saving: boolean;
  /** What Meko does not have yet and, once the app has stopped trying, why. */
  unsaved: string | null;
}

export type PremiseView = Premise & {
  /** The premise as a statement that is true or not. */
  rule: string;
  beforeText: string | null;
  afterText: string | null;
};

export interface CardView extends Omit<WhyCard, "premises"> {
  premises: PremiseView[];
  measureBefore: string | null;
  measureAfter: string | null;
}

export interface Decision { kind: string; choice: string; reason: string; decided_by: string }

export interface PlanView extends Omit<SessionReport, "advice"> {
  advice: (Omit<AdviceView, "card"> & { card: CardView })[];
  decisions: Decision[];
}

export interface WhyView extends CardView {
  proof: Proof[];
  trace: TraceView;
}

/** One line of the talk between an adult and their own assistant. */
export interface Line {
  from: string;
  text: string;
  /** Private memories an answer was found in. */
  found?: string[];
}

export interface RoomView {
  person: string;
  session: number | null;
  lines: Line[];
  cards: ShareCard[];
  kept: string[];
  suggestion: string | null;
  /** A question about something this person already said here. It comes with the room, so nobody reads the other's. */
  example: string | null;
  notice: string | null;
}
