import type { WhyCard } from "../engine/types.ts";
import type { Writer } from "./claude.ts";
import { checkNumbers } from "./numbers.ts";
import { type Brief, type MoneyBrief, noteFor, reasoningFor, summaryFor, toBrief } from "./templates.ts";

/** Each specialist owns part of the catalogue. Which advice applies, and how much, is decided in SQL. */
export const SPECIALISTS = {
  Budget: ["flex_cap", "flex_cut", "childcare_slot", "childcare_delay"],
  Debt: ["card_extra", "car_refi"],
  Savings: ["buffer_3m", "buffer_6m"],
  Goals: ["baby_fund", "house", "trip"],
} as const satisfies Record<string, readonly string[]>;

export type Specialist = keyof typeof SPECIALISTS;
export type Agent = Specialist | "Coordinator";

/** The coordinator's text is stored beside the verdicts under this name. */
export const SUMMARY = "summary";

export interface Note {
  kind: string;
  agent: Agent;
  body: string;
  writtenBy: "model" | "template";
}

export function agentFor(kind: string): Specialist {
  const found = (Object.keys(SPECIALISTS) as Specialist[]).find((name) => (SPECIALISTS[name] as readonly string[]).includes(kind));
  if (!found) throw new Error(`no specialist for advice "${kind}"`);
  return found;
}

const LONGEST = 420;

/** Whether a text about an item may be shown: short, and every number in it was in the item. */
export const showable = (text: string, item: object): boolean => text.length <= LONGEST && checkNumbers(text, [], [JSON.stringify(item)]);

/** Asks the model for the texts and keeps only the showable ones. */
async function written(writer: Writer | null, role: string, items: { id: string }[]): Promise<Map<string, string>> {
  if (!writer || items.length === 0) return new Map();
  try {
    const texts = await writer.explain(role, items);
    return new Map(items.flatMap((item) => {
      const text = texts.get(item.id)?.trim();
      return text && showable(text, item) ? [[item.id, text] as const] : [];
    }));
  } catch {
    return new Map();
  }
}

/** The four specialists explain their own verdicts, then the coordinator sums up the money. */
export async function writeNotes(writer: Writer | null, cards: WhyCard[], money: MoneyBrief): Promise<Note[]> {
  const note = (kind: string, agent: Agent, texts: Map<string, string>, template: string): Note => {
    const text = texts.get(kind);
    return { kind, agent, body: text ?? template, writtenBy: text ? "model" : "template" };
  };
  const bySpecialist = (Object.keys(SPECIALISTS) as Specialist[]).map(async (agent) => {
    const briefs = cards.filter((c) => agentFor(c.kind) === agent).map(toBrief);
    const texts = await written(writer, `${agent} specialist`, briefs.map(({ kind, ...brief }) => ({ id: kind, ...brief })));
    return briefs.map((b) => note(b.kind, agent, texts, noteFor(b)));
  });
  const summary = summaryFor(money);
  const coordinator = written(writer, "coordinator, who sums up the whole plan", [{ id: SUMMARY, facts: summary } as { id: string }])
    .then((texts) => [note(SUMMARY, "Coordinator", texts, summary)]);
  return (await Promise.all([...bySpecialist, coordinator])).flat();
}

/** What Meko keeps as the reasoning of one agent's turn. */
export const reasoningOf = (cards: WhyCard[]): string => cards.map((c) => reasoningFor(toBrief(c))).join("\n");

export function planOf(agent: Agent, briefs: Pick<Brief, "title" | "verdict">[]): string[] {
  if (agent === "Coordinator") {
    return ["Take the verdicts and amounts from the database.", "Add up what the plan gives out each month.", "Say where the month ends up if the family follows it."];
  }
  return [
    "Recompute what each piece of advice rests on from the shared facts.",
    `Compare it with the last review: ${briefs.map((b) => `${b.title} (${b.verdict.toLowerCase()})`).join("; ")}.`,
    "Name the new fact that changed the result.",
  ];
}
