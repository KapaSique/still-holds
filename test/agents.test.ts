import Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { claudeWriter, type Understood, type Writer, writerFromEnv } from "../src/agents/claude.ts";
import { checkNumbers } from "../src/agents/numbers.ts";
import { agentFor, SPECIALISTS } from "../src/agents/specialists.ts";
import { amount, noteFor, toBrief } from "../src/agents/templates.ts";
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

  it("says what refinancing frees and what the new payment is, never the payment alone", async () => {
    const s = await stage();
    const refi = [];
    for (const n of [1, 2, 3]) refi.push((await play(s, n)).report.advice.find((a) => a.card.kind === "car_refi"));
    const [january, , october] = refi;
    expect(toBrief(january!.card).amountAfter).toBe("frees $105 a month, new payment $205");
    expect(january!.text).toBe("Frees $105 a month, new payment $205.");
    expect(october!.text).toMatch(/Maya and Daniel said no before.* Frees \$105 a month, new payment \$205\.$/);
    const shown = (await s.home.timeline()).flatMap((t) => t.verdicts).filter((v) => v.kind === "car_refi");
    expect(shown.map((v) => amount(v.kind, v.amount_after, v.saving_after))).toEqual(Array(2).fill("frees $105 a month, new payment $205"));
    // with the loan already cheaper the payment is still called a payment
    expect(amount("car_refi", 205)).toBe("new payment $205 a month");
  });

  it("puts what was true before in the past tense", async () => {
    const s = await stage();
    const texts: string[] = [];
    for (const n of [1, 2, 3]) texts.push(...(await play(s, n)).report.advice.map((a) => a.text));
    const before = texts.flatMap((t) => t.match(/Before, [^;]+;/g) ?? []);
    expect(before).toContain("Before, later months left $69 each;");
    expect(before.join()).not.toMatch(/\b(is|has|leave|fall|covers|charges|frees)\b/);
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
      { ...raise, fact: { ...raise.fact, startsOn: "May" } },
      { ...raise, fact: { ...raise.fact, supersedes: "daniel_income" } },
      { ...raise, text: "  " },
    ] });
    expect(cards).toEqual([]);
  });

  it("the same message twice is one message: one card, one private note, one question to the model", async () => {
    let asked = 0;
    const s = await stage({ writer: writer({ understand: async () => (asked++, { reply: "Noted.", remember: ["Maya's boss is leaving her husband."], cards: [raise] }) }) });
    await s.home.openSession(OPENINGS[0]!);
    const [a, b] = await Promise.all([s.home.hear("Maya", 1, says), s.home.hear("Maya", 1, says)]);
    expect(a.cards.map((c) => c.id)).toEqual(b.cards.map((c) => c.id));
    expect(s.home.cardsFor("Maya").filter((c) => c.from === "Maya")).toHaveLength(1);
    expect(asked).toBe(1);
    expect(s.meko.dump(s.packs.maya).split('"Maya\'s boss is leaving her husband."')).toHaveLength(2);
    expect(s.ports.Maya.usage().turns.used).toBe(1);
  });

  it("says a message again after an outage: only what is missing is saved", async () => {
    const s = await stage({ writer: writer({ understand: async () => ({ reply: "Noted.", remember: ["A private note."], cards: [raise] }) }) });
    await s.home.openSession(OPENINGS[0]!);
    s.meko.down = true;
    expect((await s.home.hear("Maya", 1, says)).notice).toContain("Meko did not answer");
    s.meko.down = false;
    expect((await s.home.hear("Maya", 1, says)).notice).toBeNull();
    expect(s.meko.dump(s.packs.maya).split("A private note.")).toHaveLength(2);
  });

  it("two cards cannot replace the same earlier fact", async () => {
    const said = ["I bring home $3,900 a month.", "Plan on $3,500 a month from me.", "Plan on $3,000 a month from me."];
    let n = 0;
    const shown: string[][] = [];
    const s = await stage({ writer: writer({ understand: async (h) => {
      shown.push(h.shared.map((f) => f.wording));
      const text = said[n++]!;
      const old = h.shared.find((f) => f.wording === said[0]);
      return { reply: "Noted.", remember: [], cards: [{ fact: { kind: "income", value: Number(text.match(/\d,\d+/)![0].replace(",", "")), supersedes: old?.id }, text }] };
    } }) });
    await s.home.openSession(OPENINGS[0]!);
    const tell = async (text: string) => (await s.home.hear("Maya", 1, text)).cards[0]!;
    const first = await tell("I make 3,900");
    await s.home.share(first.id, "Maya", { text: first.text });
    const [second, third] = [await tell("Now 3,500"), await tell("Now 3,000")];
    expect(second.recorded).toContain(`Replaces: "${said[0]}"`);
    await s.home.share(second.id, "Maya", { text: second.text });
    await expect(s.home.share(third.id, "Maya", { text: third.text })).rejects.toThrow("no longer uses");
    n = 0;
    await tell("Anything 3,900");
    expect(shown.at(-1)).toEqual([said[1]]);
  });

  it("a second income says on its card that it comes on top of the first", async () => {
    const s = await stage({ writer: writer({ understand: async (h) => ({ reply: "Noted.", remember: [], cards: [{ fact: { kind: "income", value: Number(h.text) }, text: `Plan on $${h.text} a month from me.` }] }) }) });
    await s.home.openSession(OPENINGS[0]!);
    const { cards: [first] } = await s.home.hear("Maya", 1, "900");
    await s.home.share(first!.id, "Maya", { text: first!.text });
    expect((await s.home.hear("Maya", 1, "800")).cards[0]!.recorded).toEqual(["Kind: income", "Amount: $800", 'In addition to: "Plan on $900 a month from me."']);
  });

  it("a benefit does not replace a salary", async () => {
    let salary = "";
    const s = await stage({ writer: writer({ understand: async (h) => {
      salary = h.shared[0]?.id ?? "";
      return { reply: "Noted.", remember: [], cards: [salary ? { fact: { kind: "benefit", value: 150, supersedes: salary }, text: "I get $150 a month in child benefit." } : { fact: { kind: "income", value: 3900 }, text: "I bring home $3,900 a month." }] };
    } }) });
    await s.home.openSession(OPENINGS[0]!);
    const { cards: [pay] } = await s.home.hear("Maya", 1, "$3,900 a month");
    await s.home.share(pay!.id, "Maya", { text: pay!.text });
    const { cards: [benefit] } = await s.home.hear("Maya", 1, "$150 a month in child benefit");
    expect(salary).not.toBe("");
    expect(benefit!.fact.supersedes).toBeUndefined();
  });

  it("a headline may not say more than its sentence", async () => {
    const { s, cards } = await hear({ cards: [{ ...raise, headline: "Maya's boss is divorcing" }] });
    expect(cards[0]!.headline).toBeUndefined();
    await s.home.share(cards[0]!.id, "Maya", { text: cards[0]!.text });
    expect((await s.home.review(1)).title).toBe("First plan");
    expect((await hear({ cards: [{ ...raise, headline: "Maya, from May" }] })).cards[0]!.headline).toBe("Maya, from May");
  });

  it("keeps invented numbers out of the private notes, and costs the plan cannot name out of the cards", async () => {
    const { s, cards, reply } = await hear({ remember: ["Maya earns $9,999 a month.", "Maya got a raise."], cards: [
      { fact: { kind: "one_off", label: "roof", value: 4100, startsOn: "2027-05-01" }, text: "The roof costs $4,100 by May." },
    ] });
    expect(cards).toEqual([]);
    expect(reply).toContain("I left out a sentence I could not check");
    expect(s.meko.dump(s.packs.maya)).toContain("Maya got a raise.");
    expect(s.meko.dump(s.packs.maya)).not.toContain("9,999");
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
