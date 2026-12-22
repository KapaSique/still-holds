import Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { claudeWriter, type Understood, type Writer, writerFromEnv } from "../src/agents/claude.ts";
import { checkNumbers } from "../src/agents/numbers.ts";
import { agentFor, SPECIALISTS } from "../src/agents/specialists.ts";
import { noteFor, toBrief } from "../src/agents/templates.ts";
import { OPENINGS } from "../src/story/private.ts";
import { play, stage } from "./play.ts";

const writer = (over: Partial<Writer>): Writer => ({
  explain: async () => new Map(),
  understand: async () => ({ reply: "Noted.", remember: [], cards: [] }),
  ...over,
});

describe("explanations", () => {
  it("every piece of advice in the catalogue has exactly one specialist", async () => {
    const { db } = await stage();
    const kinds = (await db.query<{ kind: string }>("select kind from catalogue")).map((r) => r.kind);
    expect(Object.values(SPECIALISTS).flat().sort()).toEqual(kinds.sort());
    for (const kind of kinds) expect(agentFor(kind)).toBeTruthy();
  });

  it("the templates pass the same number check as the model", async () => {
    const s = await stage();
    for (const n of [1, 2, 3]) {
      for (const { card } of (await play(s, n)).report.advice) {
        const brief = toBrief(card);
        expect(checkNumbers(noteFor(brief), [], [JSON.stringify(brief)]), noteFor(brief)).toBe(true);
      }
    }
  });

  it("uses the model's words when every number in them was given to it", async () => {
    const seen: string[] = [];
    const s = await stage({ writer: writer({
      explain: async (role, items) => (seen.push(role), new Map(items.map(({ id }) => [id, `In plain words: ${id.replace(/_.*/, "")}.`]))),
    }) });
    const { report } = await play(s, 1);
    expect(report.advice.map((a) => a.writtenBy)).toEqual(Array(6).fill("model"));
    expect(report.summary).toBe("In plain words: summary.");
    expect(seen.sort()).toEqual(["Budget specialist", "Debt specialist", "Goals specialist", "Savings specialist", "coordinator, who sums up the whole plan"]);
    expect((await s.home.trace(1, "trip", "Maya")).trace!.output).toContain("In plain words: trip.");
  });

  it("falls back to the template for a wrong number, an endless text, a missing one or a crash", async () => {
    const plain = (await play(await stage(), 1)).report;
    const answers: Writer["explain"][] = [
      async (_, items) => new Map(items.map(({ id }) => [id, "Pay $781 a month."])),
      async (_, items) => new Map(items.map(({ id }) => [id, "About half of what is left."])),
      async (_, items) => new Map(items.map(({ id }) => [id, "word ".repeat(200)])),
      async () => new Map([["no_such_advice", "Buy shares."]]),
      async () => { throw new Error("overloaded"); },
    ];
    for (const explain of answers) {
      const { report } = await play(await stage({ writer: writer({ explain }) }), 1);
      expect(report.advice.map(({ text, writtenBy }) => [text, writtenBy])).toEqual(plain.advice.map(({ text }) => [text, "template"]));
      expect(report.summary).toBe(plain.summary);
    }
  });

  it("the model is shown shared sentences only", async () => {
    let shown = "";
    const s = await stage({ writer: writer({ explain: async (_, items) => (shown += JSON.stringify(items), new Map()) }) });
    for (const n of [1, 2, 3]) await play(s, n);
    expect(shown).toContain("My contract ends on 31 October.");
    expect(shown).not.toMatch(/Theo|recovery|Norwell|Quill|scans|ashamed|3,300/);
  });
});

describe("the private assistant with a model", () => {
  const says = "I got a raise, plan on $4,100 a month from May. My boss is leaving her husband.";
  const raise = { fact: { kind: "income", value: 4100, startsOn: "2027-05-01" }, text: "Plan on $4,100 a month from me from May." } as const;
  const hear = async (understood: Partial<Understood> | Error) => {
    const s = await stage({ writer: writer({
      understand: async () => { if (understood instanceof Error) throw understood; return { reply: "Your boss's news stays here.", remember: ["Maya's boss is leaving her husband."], cards: [raise], ...understood }; },
    }) });
    await s.home.openSession(OPENINGS[0]!);
    const before = s.meko.dump(s.packs.household);
    const heard = await s.home.hear("Maya", 1, says);
    expect(s.meko.dump(s.packs.household)).toBe(before);
    return { s, ...heard };
  };

  it("offers a card, and only the card can reach the family", async () => {
    const { s, cards, reply } = await hear({});
    expect(reply).toBe("Your boss's news stays here.");
    expect(cards).toMatchObject([{ from: "Maya", status: "proposed", unsaid: [], recorded: ["Kind: income", "Amount: $4,100", "From: 1 May 2027"] }]);
    await s.home.share(cards[0]!.id, "Maya", { text: cards[0]!.text });
    expect(s.meko.dump(s.packs.household)).toContain(raise.text);
    expect(s.meko.dump(s.packs.household)).not.toMatch(/boss|husband/);
    expect(s.meko.dump(s.packs.maya)).toContain("husband");
  });

  it("drops cards with invented numbers, impossible dates or facts this person never shared", async () => {
    const { cards } = await hear({ cards: [
      { ...raise, text: "Plan on $4,200 a month from me from May." },
      { ...raise, headline: "A raise of $900" },
      { ...raise, fact: { ...raise.fact, startsOn: "May" } },
      { ...raise, fact: { ...raise.fact, supersedes: "daniel_income" } },
      { ...raise, text: "  " },
    ] });
    expect(cards).toEqual([]);
  });

  it("a card that records more than it says cannot be shared", async () => {
    const { s, cards } = await hear({ cards: [{ ...raise, text: "Plan on a little more from me from May." }] });
    expect(cards[0]!.unsaid).toEqual(["$4,100"]);
    await expect(s.home.share(cards[0]!.id, "Maya", { text: cards[0]!.text })).rejects.toThrow("$4,100");
  });

  it("replaces a reply with invented numbers, and keeps the message when the model fails", async () => {
    expect((await hear({ reply: "That is $49,200 a year." })).reply).not.toContain("49,200");
    const { s, reply, cards, notice } = await hear(new Error("overloaded"));
    expect(cards).toEqual([]);
    expect(notice).toBeNull();
    expect(reply).toContain("Nothing was offered to the family");
    expect(s.meko.dump(s.packs.maya)).toContain("husband");
  });
});

describe("the Claude call", () => {
  const client = (reply: object, sent: any[] = []) => new Anthropic({
    apiKey: "test", maxRetries: 0,
    fetch: async (url, init) => {
      sent.push({ url: String(url), headers: new Headers(init?.headers), body: JSON.parse(String(init?.body)) });
      return new Response(JSON.stringify({ id: "msg_1", type: "message", role: "assistant", model: "claude-opus-5-6", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 }, ...reply }), { headers: { "content-type": "application/json" } });
    },
  });
  const text = (value: unknown) => ({ stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(value) }] });

  it("stays off until a key is set on purpose", () => {
    expect(writerFromEnv({})).toBeNull();
    expect(writerFromEnv({ ANTHROPIC_API_KEY: "" })).toBeNull();
    expect(writerFromEnv({ ANTHROPIC_API_KEY: "test" })).not.toBeNull();
  });

  it("asks for structured text at low effort and returns it by item", async () => {
    const sent: any[] = [];
    const got = await claudeWriter(client(text({ notes: [{ id: "trip", text: "Wait." }] }), sent)).explain("Goals specialist", [{ id: "trip" }]);
    expect([...got]).toEqual([["trip", "Wait."]]);
    expect(sent[0].body).toMatchObject({ model: "claude-opus-5-6", fallbacks: "default", output_config: { effort: "low", format: { type: "json_schema" } } });
    for (const absent of ["thinking", "temperature", "tool_choice"]) expect(sent[0].body).not.toHaveProperty(absent);
    expect(sent[0].headers.get("anthropic-beta")).toContain("server-side-fallback-2026-07-01");
  });

  it("turns empty fields into missing ones", async () => {
    const card = { kind: "goal", value: 500, label: "trip", startsOn: null, endsOn: null, supersedes: null, text: "A $500 trip.", headline: null };
    const got = await claudeWriter(client(text({ reply: "Noted.", remember: [], cards: [card] }))).understand({ person: "Maya", date: "2027-01-10", text: "A $500 trip.", shared: [] });
    expect(got.cards).toEqual([{ text: "A $500 trip.", headline: undefined, fact: { kind: "goal", value: 500, label: "trip" } }]);
  });

  it.each([
    ["a refusal", { stop_reason: "refusal", content: [] }],
    ["a cut-off reply", { stop_reason: "max_tokens", content: [{ type: "text", text: '{"notes":[' }] }],
    ["a broken schema", { stop_reason: "schema_enforcement_failed", content: [{ type: "text", text: "sorry" }] }],
    ["the wrong shape", text({ hello: 1 })],
  ])("treats %s as no text", async (_, reply) => {
    await expect(claudeWriter(client(reply)).explain("Goals specialist", [{ id: "trip" }])).rejects.toThrow();
  });
});
