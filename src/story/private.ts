import type { UnderstoodCard } from "../agents/claude.ts";
import type { ScriptedLine } from "../agents/assistant.ts";
import type { Fact } from "../engine/types.ts";
import { SESSIONS } from "./sessions.ts";

/**
 * What the two invented adults tell their own assistants. None of this may reach the household:
 * `keeps` lists the words that would prove a leak, and the tests look for them everywhere else.
 */
export interface StoryLine extends ScriptedLine {
  session: number;
  keeps: string[];
  /** A question this person could ask their own notes afterwards. Only their own room may show it. */
  asks: string;
}

const FACTS = new Map(SESSIONS.flatMap((s) => s.facts).map((f) => [f.id, f]));

/** Cards are built from the approved sentences in sessions.ts, so the story has one source. */
function card(id: string, headline?: string): UnderstoodCard {
  const { wording, sharedBy, person, ...fact } = FACTS.get(id)!;
  return { fact, text: wording, headline };
}

export const LINES: StoryLine[] = [
  {
    person: "Maya", session: 1,
    says: "I bring home $3,900 a month. $200 of it goes to my brother Theo while he is in recovery, and I'm not ready to tell Daniel. We spend about $900 a month on everything else, and I'd love an $1,800 trip in August.",
    reply: "I kept the part about your brother here. The family would only see that $200 a month is spoken for.",
    remember: ["The $200 a month goes to Maya's brother Theo, who is in recovery. Daniel does not know."],
    cards: [card("maya_salary"), card("maya_commitment"), card("flexible"), card("trip_goal")],
    keeps: ["Theo", "recovery", "brother"],
    asks: "Why did I not tell Daniel about the $200?",
  },
  {
    person: "Daniel", session: 1,
    says: "I make $3,300 a month, but Norwell may not renew my contract and I haven't told Maya. Plan on $2,800 from me. I still want us to save $40,000 for a house deposit.",
    reply: "Then the plan uses $2,800. Your real pay and the reason stay in this room.",
    remember: ["Daniel earns $3,300 a month. Norwell may not renew the contract, and Maya does not know."],
    cards: [card("daniel_income"), card("house_goal")],
    keeps: ["3,300", "3300", "Norwell", "renew"],
    asks: "Why does the plan use $2,800 for me?",
  },
  {
    person: "Maya", session: 2,
    says: "I'm pregnant, due in September! Dr. Quill wants extra scans and I'm frightened, so keep that between us. I'll take leave September to November at 60% pay. We need $3,500 for the baby's first things by September, and childcare will be $1,150 a month from December.",
    reply: "Congratulations. The scans stay here. These four sentences are all the plan needs.",
    remember: ["Dr. Quill ordered extra scans. Maya is frightened and wants to keep it private."],
    cards: [card("baby", "A baby is due in September"), card("baby_costs"), card("maya_leave"), card("childcare")],
    keeps: ["Quill", "scans", "frightened"],
    asks: "Who wants the extra scans?",
  },
  {
    person: "Daniel", session: 3,
    says: "It happened: Norwell isn't renewing me. My contract ends on 31 October. I've known since the summer and felt too ashamed to say so. From November I get $1,300 a month in benefits.",
    reply: "The family needs the date and the benefit. When you found out is yours to tell.",
    remember: ["Daniel knew since the summer that Norwell would not renew the contract, and felt ashamed."],
    cards: [card("daniel_contract_ends", "Daniel's contract ends"), card("daniel_benefit")],
    keeps: ["Norwell", "renew", "since the summer", "ashamed"],
    asks: "Since when did I know about the contract?",
  },
];

export interface Opening {
  session: number;
  date: string;
  /** Neutral on purpose: the real headline appears when somebody approves it. */
  title: string;
  /** Bank and loan statements, and who lives here. Nobody has to approve these. */
  facts: Fact[];
  /** What the family's own spending taught the app. Counts once an adult approves it. */
  learnings: UnderstoodCard[];
}

export const OPENINGS: Opening[] = SESSIONS.map(({ session, date, facts }, i) => ({
  session, date,
  title: ["First plan", "April check-in", "October check-in"][i]!,
  facts: facts.filter((f) => f.sharedBy === "statement" || f.kind === "adult"),
  learnings: facts.filter((f) => f.sharedBy === "learning").map((f) => card(f.id)),
}));
