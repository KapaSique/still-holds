import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import type { Fact } from "../engine/types.ts";

/** What a person's message says, before anything is offered to the family. */
export interface Understood {
  reply: string;
  /** Sentences for the private room only. */
  remember: string[];
  cards: UnderstoodCard[];
}

export interface UnderstoodCard {
  fact: Pick<Fact, "kind"> & Partial<Pick<Fact, "id" | "value" | "label" | "startsOn" | "endsOn" | "supersedes">>;
  /** The sentence offered to the family. */
  text: string;
  headline?: string;
}

export interface Hearing {
  person: string;
  date: string;
  text: string;
  /** What this person already shared, so that a new fact can replace an old one. */
  shared: { id: string; kind: string; wording: string }[];
}

/** The two things a language model does here. It never calculates and never chooses advice. */
export interface Writer {
  /** One text per item id. Items it could not write are missing. */
  explain(role: string, items: { id: string }[]): Promise<Map<string, string>>;
  understand(hearing: Hearing): Promise<Understood>;
}

/** Kinds a person can talk about. Statements bring the rest. */
const KINDS = {
  income: "monthly take-home pay to plan on; value in dollars",
  benefit: "monthly public benefit; value in dollars",
  leave: "time off work; value is the percent of pay that remains",
  essential: "a monthly cost the family cannot skip; value in dollars",
  flexible: "monthly spending on everything else; value in dollars",
  commitment: "money this person has already promised each month, reason kept private; value in dollars",
  child: "a child joining the family; startsOn is the expected date, no value",
  one_off: "the first costs of a new baby, due by a date; value in dollars, label is baby, startsOn is the deadline",
  goal: "something to save for; value in dollars, label is house or trip",
} as const;

const NOTES = z.object({ notes: z.array(z.object({ id: z.string(), text: z.string() })) });
const HEARD = z.object({
  reply: z.string(),
  remember: z.array(z.string()),
  cards: z.array(z.object({
    kind: z.enum(Object.keys(KINDS) as [keyof typeof KINDS]),
    value: z.number().nullable(),
    label: z.string().nullable(),
    startsOn: z.string().nullable(),
    endsOn: z.string().nullable(),
    supersedes: z.string().nullable(),
    text: z.string(),
    headline: z.string().nullable(),
  })),
});

const EXPLAIN = `You write short explanations for a family's money plan. Every number and every verdict is already
calculated; you only say in plain words why it came out that way.
For each item write one or two sentences, at most 45 words. Name the fact that changed things and who shared it.
Use only numbers and dates that appear in that item, written the same way. Do not calculate, round, compare or estimate.
Do not add advice, and do not guess at feelings or reasons nobody stated.`;

const UNDERSTAND = `You are one adult's private money assistant in a family planning app. Only this person reads your reply.
Turn the message into sentences the family could be shown, one card per fact. The person approves, edits or declines each one.
A card says what the plan needs and nothing about why: leave out reasons, worries, employers, health and other people.
If the person gives a number to plan on instead of the real one, the card uses the number to plan on.
The text of a card is in the first person and states every value, month and label you fill in.
Use only numbers from the message. Leave a field null when the message does not say it. Dates are YYYY-MM-DD.
Set supersedes to the id of an earlier shared fact of the same kind that this one replaces.
A headline names the life event using only words from the card's text, only when the message is about one.
"remember" holds what should stay private, as short sentences. The reply is one or two sentences and gives no financial advice.
Kinds: ${Object.entries(KINDS).map(([kind, meaning]) => `${kind} (${meaning})`).join("; ")}.`;

const MODEL = "claude-opus-5-6";

/** Claude writes only when a key was set on purpose; otherwise the app stays on its own templates. */
export function writerFromEnv(env: NodeJS.ProcessEnv = process.env): Writer | null {
  return env.ANTHROPIC_API_KEY ? claudeWriter(new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, timeout: 20_000, maxRetries: 1 })) : null;
}

export function claudeWriter(client: Anthropic): Writer {
  async function ask<T extends z.ZodType>(system: string, input: unknown, schema: T): Promise<z.infer<T>> {
    const reply = await client.beta.messages.parse({
      model: MODEL,
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system,
      messages: [{ role: "user", content: JSON.stringify(input) }],
      output_config: { effort: "low", format: betaZodOutputFormat(schema) },
    });
    if (reply.stop_reason !== "end_turn" || !reply.parsed_output) throw new Error(`no usable text: ${reply.stop_reason}`);
    return reply.parsed_output;
  }

  return {
    async explain(role, items) {
      const { notes } = await ask(`${EXPLAIN}\nYou speak as the family's ${role}.`, { items }, NOTES);
      return new Map(notes.map((n) => [n.id, n.text]));
    },
    async understand(hearing) {
      const { reply, remember, cards } = await ask(UNDERSTAND, hearing, HEARD);
      return {
        reply, remember,
        cards: cards.map(({ kind, value, label, startsOn, endsOn, supersedes, text, headline }) => ({
          text, headline: headline ?? undefined,
          fact: { kind, value: value ?? undefined, label: label ?? undefined, startsOn: startsOn ?? undefined, endsOn: endsOn ?? undefined, supersedes: supersedes ?? undefined },
        })),
      };
    },
  };
}
