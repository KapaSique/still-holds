import { randomUUID } from "node:crypto";
import type { Fact } from "../engine/types.ts";
import type { UnderstoodCard } from "./claude.ts";
import { amountsIn, namesMonth } from "./numbers.ts";
import { usd } from "./templates.ts";

/** A sentence somebody may show to the family. Until they approve it, only they can see it. */
export interface ShareCard {
  id: string;
  /** Who has to approve it. A learning comes from the family's own spending, so either adult may. */
  from: string;
  session: number;
  text: string;
  /** What the plan stores besides the text. The card has to show this too. */
  recorded: string[];
  /** Said by the record but not by the text. Sharing is refused until this is empty. */
  unsaid: string[];
  status: "proposed" | "shared" | "declined";
  fact: Fact;
  headline?: string;
}

const NAMES: Record<string, string> = {
  income: "income", benefit: "benefit", leave: "leave from work", essential: "a cost we cannot skip", flexible: "flexible spending",
  commitment: "a commitment, no reason given", child: "a child", one_off: "a cost with a deadline", goal: "a goal",
};

const longDate = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const amount = (fact: Fact) => (fact.kind === "leave" ? `${fact.value}% of pay` : usd(fact.value!));

function recorded(fact: Fact, headline?: string): string[] {
  return [
    `Kind: ${NAMES[fact.kind] ?? fact.kind}`,
    fact.label && `Label: ${fact.label}`,
    fact.value != null && `Amount: ${amount(fact)}`,
    fact.startsOn && `From: ${longDate(fact.startsOn)}`,
    fact.endsOn && `Until: ${longDate(fact.endsOn)}`,
    headline && `Headline: ${headline}`,
  ].filter((line): line is string => Boolean(line));
}

/**
 * What the record would tell the family that the sentence does not. A value the family already knows
 * from the fact this one replaces is no news. Without this check "plan on less from me" could carry
 * the real salary in a column nobody approved.
 */
export function unsaid(fact: Fact, text: string, known?: Pick<Fact, "value" | "label" | "startsOn" | "endsOn">): string[] {
  const missing: string[] = [];
  if (fact.value != null && fact.value !== known?.value && !amountsIn(text).includes(fact.value)) missing.push(amount(fact));
  for (const day of ["startsOn", "endsOn"] as const) {
    const date = fact[day];
    if (date && date !== known?.[day] && !namesMonth(text, date)) missing.push(longDate(date));
  }
  if (fact.label && fact.label !== known?.label && !text.toLowerCase().includes(fact.label.toLowerCase())) missing.push(`"${fact.label}"`);
  return missing;
}

export interface CardContext {
  from: string;
  session: number;
  /** The fact this one replaces, when the family already has it. */
  known?: Pick<Fact, "value" | "label" | "startsOn" | "endsOn">;
}

export function toCard(offer: UnderstoodCard, { from, session, known }: CardContext): ShareCard {
  const about = from === "learning" ? {} : { person: from };
  const fact: Fact = { ...about, ...offer.fact, id: offer.fact.id ?? `card-${randomUUID()}`, sharedBy: from, wording: offer.text };
  return {
    id: fact.id, from, session, text: offer.text, status: "proposed", fact, headline: offer.headline,
    recorded: recorded(fact, offer.headline), unsaid: unsaid(fact, offer.text, known),
  };
}
