import { createHash } from "node:crypto";
import type { Fact } from "../engine/types.ts";
import type { UnderstoodCard } from "./claude.ts";
import { amountsIn, checkNumbers, percentsIn, saysDate } from "./numbers.ts";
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
  /** Who shared it. For a learning this is not known until one of the two does. */
  sharedBy?: string;
  /** The day it was said, which tells what "in May" means. */
  saidOn: string;
  fact: Fact;
  headline?: string;
}

const NAMES: Record<string, string> = {
  income: "income", benefit: "benefit", leave: "leave from work", essential: "a cost we cannot skip", flexible: "flexible spending",
  commitment: "a commitment, no reason given", child: "a child", one_off: "a cost with a deadline", goal: "a goal",
};

/** Kinds that are news in themselves, and the words that tell the news. */
const REVEALING: Record<string, { news: string; said: RegExp }> = {
  child: { news: "a child", said: /\b(bab(?:y|ies)|child|children|kids?|newborn|twins|son|daughter|adopt\w*)\b/i },
  leave: { news: "leave from work", said: /\b(leave|maternity|paternity|sabbatical|time off|off work)\b/i },
  benefit: { news: "a benefit", said: /\b(benefits?|allowance|welfare|unemployment)\b/i },
};

/** What the family already knows from the fact a card replaces. */
export type Known = Pick<Fact, "kind" | "value" | "label" | "startsOn" | "endsOn" | "wording">;

const longDate = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const amount = (fact: Fact) => (fact.kind === "leave" ? `${fact.value}% of pay` : usd(fact.value!));

function recorded(fact: Fact, { known, besides = [] }: Pick<CardContext, "known" | "besides">, headline?: string): string[] {
  return [
    `Kind: ${NAMES[fact.kind] ?? fact.kind}`,
    fact.label && `Label: ${fact.label}`,
    fact.value != null && `Amount: ${amount(fact)}`,
    fact.startsOn && `From: ${longDate(fact.startsOn)}`,
    fact.endsOn && `Until: ${longDate(fact.endsOn)}`,
    known && `Replaces: "${known.wording}"`,
    // "from May to July I earn less" does not bring the old pay back in August; better to say so before anybody approves
    known && fact.startsOn && fact.endsOn && `After ${longDate(fact.endsOn)}: nothing, until someone shares what comes next`,
    ...(known ? [] : besides.map((wording) => `In addition to: "${wording}"`)),
    headline && `Headline: ${headline}`,
  ].filter((line): line is string => Boolean(line));
}

/**
 * What the record would tell the family that the sentence does not. A value the family already knows
 * from the fact this one replaces is no news. Without this check "plan on less from me" could carry
 * the real salary in a column nobody approved.
 */
export function unsaid(fact: Fact, text: string, today: string, known?: Known): string[] {
  const missing: string[] = [];
  const reveals = REVEALING[fact.kind];
  if (reveals && fact.kind !== known?.kind && !reveals.said.test(text)) missing.push(`that this is about ${reveals.news}`);
  if (fact.value != null && fact.value !== known?.value && !(fact.kind === "leave" ? percentsIn : amountsIn)(text).includes(fact.value)) missing.push(amount(fact));
  for (const day of ["startsOn", "endsOn"] as const) {
    const date = fact[day];
    if (date && date !== known?.[day] && !saysDate(text, date, today)) missing.push(longDate(date));
  }
  if (fact.label && fact.label !== known?.label && !text.toLowerCase().includes(fact.label.toLowerCase())) missing.push(`"${fact.label}"`);
  return missing;
}

/** What a card would record if its person approved these words and this value instead. */
export function revised(card: ShareCard, { text, value }: { text: string; value?: number }, known?: Known): Pick<ShareCard, "recorded" | "unsaid"> {
  const fact = { ...card.fact, value: value ?? card.fact.value };
  return {
    recorded: card.recorded
      .filter((line) => text === card.text || !line.startsWith("Headline: "))
      .map((line) => (line.startsWith("Amount: ") ? `Amount: ${amount(fact)}` : line)),
    unsaid: unsaid(fact, text, card.saidOn, known),
  };
}

const SMALL_WORDS = new Set("a an and are at by due for from in is it its my of on our the to we will with".split(" "));
const wordsOf = (text: string) => (text.toLowerCase().match(/[\p{L}\p{N}$%.,]+/gu) ?? []).map((w) => w.replace(/^[.,]+|[.,]+$/g, "")).filter(Boolean);

/** A headline is a shorter way to say the sentence. With any other word in it, it would be a second message. */
function headlineFrom(headline: string | undefined, text: string, from: string): string | undefined {
  const said = new Set([...wordsOf(text), ...SMALL_WORDS, from.toLowerCase(), "s"]);
  return headline && wordsOf(headline).every((w) => said.has(w)) && checkNumbers(headline, [], [text]) ? headline : undefined;
}

export interface CardContext {
  from: string;
  session: number;
  date: string;
  /** The fact this one replaces, when the family already has it. */
  known?: Known;
  /** Money of the same kind this person already shared. Without a replacement the plan adds them up. */
  besides?: string[];
}

/** The same offer always gets the same id, so telling it twice does not make two cards. */
export function toCard(offer: UnderstoodCard, { from, session, date, known, besides }: CardContext): ShareCard {
  const about = from === "learning" ? {} : { person: from };
  const id = offer.fact.id ?? `card-${createHash("sha256").update(JSON.stringify([from, session, offer.fact, offer.text])).digest("hex").slice(0, 20)}`;
  const fact: Fact = { ...about, ...offer.fact, id, sharedBy: from, wording: offer.text };
  const headline = headlineFrom(offer.headline, offer.text, from);
  return {
    id, from, session, text: offer.text, status: "proposed", saidOn: date, fact, headline,
    recorded: recorded(fact, { known, besides }, headline), unsaid: unsaid(fact, offer.text, date, known),
  };
}
