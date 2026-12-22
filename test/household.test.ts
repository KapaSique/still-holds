import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Writer } from "../src/agents/claude.ts";
import { Household, ShareError, type SessionReport } from "../src/household.ts";
import { openDb } from "../src/engine/db.ts";
import { review as engineReview } from "../src/engine/engine.ts";
import { MekoError, type MekoPort } from "../src/meko/port.ts";
import { LINES, OPENINGS } from "../src/story/private.ts";
import { SESSIONS } from "../src/story/sessions.ts";
import { play, stage, type Stage, wordsIn } from "./play.ts";

const TABLES = ["event", "fact", "recommendation", "family_decision", "review", "review_session", "advice_note", "plan_version"];
const allRows = async ({ db }: Stage) => JSON.stringify(await Promise.all(TABLES.map((t) => db.query(`select * from ${t} order by 1, 2`))));
const amounts = (r: SessionReport) => r.advice.map(({ card: c }) => [c.kind, c.verdict, c.amount_before, c.amount_after]);

describe.each([{ way: "the stub", wire: false }, { way: "the cloud adapter and Meko's message format", wire: true }])("three sessions through $way", ({ wire }) => {
  let s: Stage;
  const reports: SessionReport[] = [];
  const notices: string[] = [];

  beforeAll(async () => {
    s = await stage({ wire });
    for (const n of [1, 2, 3]) {
      const played = await play(s, n);
      reports.push(played.report);
      notices.push(...played.notices);
    }
  });
  afterAll(() => s.db.close());

  it("gives the same verdicts as the engine alone", () => {
    expect(amounts(reports[0]!)).toEqual([
      ["card_extra", "new", null, 780], ["buffer_3m", "new", null, 320], ["house", "new", null, 210],
      ["trip", "new", null, 1800], ["flex_cap", "new", null, 900], ["car_refi", "new", null, 205],
    ]);
    expect(amounts(reports[1]!)).toEqual([
      ["card_extra", "holds_new_amount", 780, 70], ["baby_fund", "new", null, 1140], ["buffer_3m", "no_longer_holds", 320, null],
      ["buffer_6m", "new", null, 0], ["house", "no_longer_holds", 210, null], ["trip", "no_longer_holds", 1800, null],
      ["flex_cap", "holds", 900, 900], ["childcare_slot", "new", null, 1150],
    ]);
    expect(amounts(reports[2]!)).toEqual([
      ["card_extra", "no_longer_holds", 70, null], ["baby_fund", "done", 1140, null], ["buffer_6m", "holds", 0, 0],
      ["flex_cap", "no_longer_holds", 900, null], ["flex_cut", "new", null, 450], ["childcare_slot", "no_longer_holds", 1150, null],
      ["childcare_delay", "new", null, 1150], ["car_refi", "reopened", 205, 205],
    ]);
  });

  it("shows headlines people approved and the way out of the October gap", () => {
    expect(reports.map((r) => r.title)).toEqual(["First plan", "A baby is due in September", "Daniel's contract ends"]);
    expect(reports[2]!.path.map((p) => [p.kind, p.steadySurplus])).toEqual([["childcare_delay", -281], ["flex_cut", 169], ["car_refi", 274]]);
    expect(reports.map((r) => r.summary)).toEqual([
      '$1,310 is left each month. It goes like this: $780 for "Pay extra on the credit card", $320 for "Build a 3-month buffer", $210 for "Put money toward the house".',
      '$1,219 is left each month. It goes like this: $70 for "Pay extra on the credit card", $1,140 for "Save for the baby\'s first costs". Later months leave $69 each.',
      "If nothing changes, later months fall $1,431 short and the savings run out within 6 months. If you follow \"Postpone childcare\", \"Halve flexible spending\" and \"Refinance the car loan\", later months leave $274 each.",
    ]);
  });

  it("saves everything to Meko, and every fact links to its shared memory", async () => {
    expect(notices).toEqual([]);
    expect(reports.map((r) => r.notice)).toEqual([null, null, null]);
    const at = await s.ports.Daniel.startConversation(s.packs.household, "check", "check");
    const shared = new Map((await s.ports.Daniel.listShared(at)).map((m) => [m.id, m.text]));
    const facts = await s.db.query<{ wording: string; meko_memory_id: string }>("select wording, meko_memory_id from fact");
    expect(facts).toHaveLength(SESSIONS.flatMap((x) => x.facts).length);
    for (const f of facts) expect(shared.get(f.meko_memory_id)).toBe(f.wording);
  });

  it("both adults can read the trace behind every verdict", async () => {
    for (const report of reports) {
      for (const { card, text } of report.advice) {
        const { status, trace } = await s.home.trace(report.session, card.kind, "Daniel");
        expect(status).toBe("saved");
        expect(trace!.output).toContain(text);
        expect(trace!.reasoning).toContain(card.title);
        expect(trace!.plan).toHaveLength(3);
      }
    }
    expect((await s.home.trace(3, "childcare_slot", "Maya")).trace!.reasoning).toContain('Daniel said: "My contract ends on 31 October."');
  });

  it("chains the plan versions by hash", async () => {
    const versions = await s.db.query<{ content_hash: string }>("select content_hash from plan_version order by session");
    const at = await s.ports.Daniel.startConversation(s.packs.household, "check", "check");
    const files = await Promise.all(versions.map((v) => s.ports.Daniel.getArtifact(at, v.content_hash)));
    expect(files.map((f) => JSON.parse(f.body).previous)).toEqual([null, versions[0]!.content_hash, versions[1]!.content_hash]);
    expect(createHash("sha256").update(files[2]!.body).digest("hex")).toBe(versions[2]!.content_hash);
    expect(files.every((f) => f.body.includes("Not financial advice"))).toBe(true);
  });

  it("no private word reaches the household datapack, the plan's database or the other adult", async () => {
    const secrets = LINES.flatMap((l) => l.keeps.map((word) => [l.person, wordsIn(word)] as const));
    expect(secrets.length).toBeGreaterThan(10);
    const household = wordsIn(s.meko.dump(s.packs.household));
    const plan = wordsIn(await allRows(s));
    const own = { Maya: wordsIn(s.meko.dump(s.packs.maya)), Daniel: wordsIn(s.meko.dump(s.packs.daniel)) };
    for (const [person, word] of secrets) {
      expect(own[person as "Maya"], `${word} is in ${person}'s own room`).toContain(word);
      expect(household, word).not.toContain(word);
      expect(plan, word).not.toContain(word);
      expect(own[person === "Maya" ? "Daniel" : "Maya"], word).not.toContain(word);
    }
  });

  it("asked the same thing, each assistant answers from its own room only", async () => {
    const question = "What is the $200 a month for?";
    expect((await s.home.ask("Maya", question)).found.join()).toContain("Theo");
    expect(await s.home.ask("Daniel", question)).toEqual({ answer: "You have not told me anything about that.", found: [] });
    const contract = "What did I say about the contract?";
    expect((await s.home.ask("Daniel", contract)).found.join()).toContain("Norwell");
    expect((await s.home.ask("Maya", contract)).found).toEqual([]);
  });

  it("one full run fits the Free allowance many times", () => {
    const { turns, memoryAdds, searches } = s.ports.Maya.usage();
    expect(turns.used).toBe(17); // 5 agents x 3 sessions + 2 private messages
    expect(memoryAdds.used).toBeLessThanOrEqual(45);
    expect(searches.used).toBe(0);
  });

  it("doing it all again adds nothing", async () => {
    const [rows, stored] = [await allRows(s), s.meko.dump(s.packs.household)];
    await s.home.openSession(OPENINGS[2]!);
    expect(await s.home.review(3)).toEqual(reports[2]);
    const shared = s.home.cardsFor("Daniel").find((c) => c.status === "shared")!;
    expect(await s.home.share(shared.id, "Daniel", { text: "Something else entirely" })).toEqual({ notice: null });
    expect(await allRows(s)).toBe(rows);
    expect(s.meko.dump(s.packs.household)).toBe(stored);
  });
});

describe("sharing", () => {
  const january = async () => {
    const s = await stage();
    await s.home.openSession(OPENINGS[0]!);
    await s.home.hear("Daniel", 1, LINES[1]!.says);
    return s;
  };
  const income = (s: Stage) => s.home.cardsFor("Daniel").find((c) => c.fact.kind === "income")!;

  it("a message and a declined card leave the household exactly as it was", async () => {
    const s = await stage();
    await s.home.openSession(OPENINGS[0]!);
    const [rows, stored] = [await allRows(s), s.meko.dump(s.packs.household)];
    await s.home.hear("Daniel", 1, LINES[1]!.says);
    for (const card of s.home.cardsFor("Daniel")) await s.home.decline(card.id, "Daniel");
    expect(await allRows(s)).toBe(rows);
    expect(s.meko.dump(s.packs.household)).toBe(stored);
    await expect(s.home.share(income(s).id, "Daniel", { text: income(s).text })).rejects.toThrow(ShareError);
    expect(s.meko.dump(s.packs.household)).toBe(stored);
  });

  it("the family gets the edited words, never the first draft", async () => {
    const s = await january();
    await s.home.share(income(s).id, "Daniel", { text: "Count on $2,800 from me." });
    expect(s.meko.dump(s.packs.household)).toContain("Count on $2,800 from me.");
    expect(s.meko.dump(s.packs.household)).not.toContain("Plan on $2,800");
  });

  it("refuses to record a number, date or label the sentence does not say", async () => {
    const s = await january();
    const before = s.meko.dump(s.packs.household);
    const card = income(s);
    await expect(s.home.share(card.id, "Daniel", { text: "Plan on less from me." })).rejects.toThrow("$2,800");
    await expect(s.home.share(card.id, "Daniel", { text: card.text, value: 3300 })).rejects.toThrow("$3,300");
    await expect(s.home.share(card.id, "Daniel", { text: "  " })).rejects.toThrow(ShareError);
    expect(s.meko.dump(s.packs.household)).toBe(before);
    await s.home.share(card.id, "Daniel", { text: "Plan on $2,500 a month.", value: 2500 });
    expect(await s.db.query("select value, wording from fact where id = 'daniel_income'")).toEqual([{ value: 2500, wording: "Plan on $2,500 a month." }]);
  });

  it("drops a headline that says more than the edited sentence", async () => {
    const s = await stage();
    for (const n of [1, 2]) await play(s, n);
    await s.home.openSession(OPENINGS[2]!);
    await s.home.hear("Daniel", 3, LINES[3]!.says);
    const card = s.home.cardsFor("Daniel").find((c) => c.headline && c.status === "proposed")!;
    expect(card.recorded).toContain("Headline: Daniel's contract ends");
    await s.home.share(card.id, "Daniel", { text: "Do not plan on my pay after October." });
    expect((await s.home.review(3)).title).toBe("October check-in");
  });

  it("nobody can see, share or decline the other adult's card, or learn that it exists", async () => {
    const s = await january();
    const card = income(s);
    expect(s.home.cardsFor("Maya").filter((c) => c.from === "Daniel")).toEqual([]);
    const notYours = await s.home.share(card.id, "Maya", { text: card.text }).catch((e) => e.message);
    expect(notYours).toBe(await s.home.share("no-such-card", "Maya", { text: "x" }).catch((e) => e.message));
    await expect(s.home.decline(card.id, "Maya")).rejects.toThrow(ShareError);
    expect(income(s).status).toBe("proposed");
  });

  it("a double click shares once", async () => {
    const s = await january();
    const { id, text } = income(s);
    await Promise.all([1, 2, 3].map(() => s.home.share(id, "Daniel", { text })));
    expect(s.meko.dump(s.packs.household).split(text)).toHaveLength(2);
  });

  it("money refused for one thing is named, not lost and not moved to another", async () => {
    const s = await stage();
    await play(s, 1);
    await s.home.decide(1, "Maya", { kind: "card_extra", choice: "declined", reason: "Not this year." });
    await s.home.openSession({ session: 2, date: "2027-02-10", title: "Nothing new", facts: [], learnings: [] });
    const { summary, advice } = await s.home.review(2);
    expect(advice.map((a) => [a.card.kind, a.card.verdict])).toContainEqual(["house", "holds"]);
    expect(summary).toBe('$1,310 is left each month. It goes like this: $320 for "Build a 3-month buffer", $210 for "Put money toward the house". $780 stays free, because you said no to "Pay extra on the credit card".');
  });

  it("a change that ends says that nothing follows it", async () => {
    const s = await january();
    const writer: Writer = { explain: async () => new Map(), understand: async () => ({ reply: "Noted.", remember: [], cards: [
      { text: "From May to July 2027 I earn $2,700 a month.", fact: { kind: "income", value: 2700, startsOn: "2027-05-01", endsOn: "2027-07-31", supersedes: "daniel_income" } },
    ] }) };
    await s.home.share(income(s).id, "Daniel", { text: "Plan on $2,800 a month from me." });
    const again = new Household({ db: s.db, accounts: s.ports, writer });
    const { cards } = await again.hear("Daniel", 1, "From May to July 2027 I earn $2,700 a month.");
    expect(cards[0]!.recorded).toContain("After 31 July 2027: nothing, until someone shares what comes next");
  });

  it("a card approved after the review waits for the next session", async () => {
    const s = await january();
    await s.home.review(1);
    const goal = s.home.cardsFor("Daniel").find((c) => c.fact.kind === "goal")!;
    await expect(s.home.share(goal.id, "Daniel", { text: goal.text })).rejects.toThrow("next check-in");
    await s.home.openSession(OPENINGS[1]!);
    await s.home.share(goal.id, "Daniel", { text: goal.text });
    expect(await s.db.query("select session from fact where id = 'house_goal'")).toEqual([{ session: 2 }]);
  });

  it("without a model, free text stays private and says so", async () => {
    const s = await january();
    const { reply, cards } = await s.home.hear("Daniel", 1, "My zebra-code is 4471 and I owe my uncle.");
    expect(cards).toEqual([]);
    expect(reply).toMatch(/kept this in your private room/);
    expect(s.meko.dump(s.packs.daniel)).toContain("zebra-code");
    expect(s.meko.dump(s.packs.household) + await allRows(s)).not.toContain("zebra-code");
  });
});

describe("what an edited sentence may still give away", () => {
  const toldBy = async (person: "Maya" | "Daniel", session: number) => {
    const s = await stage();
    for (let n = 1; n < session; n++) await play(s, n);
    await s.home.openSession(OPENINGS[session - 1]!);
    await s.home.hear(person, session, LINES.find((l) => l.person === person && l.session === session)!.says);
    return s;
  };

  it("the record cannot say baby, leave or benefit when the sentence does not", async () => {
    const s = await toldBy("Maya", 2);
    await expect(s.home.share("baby", "Maya", { text: "Something changes for us in September." })).rejects.toThrow("this is about a child");
    await expect(s.home.share("maya_leave", "Maya", { text: "Plan on 60% from me September to November." })).rejects.toThrow("leave from work");
    await expect(s.home.share("maya_leave", "Maya", { text: "I take 60 days of leave from September to November." })).rejects.toThrow("60% of pay");
    await s.home.share("baby", "Maya", { text: "A child joins us in September." });
    expect((await s.home.review(2)).title).toBe("April check-in");
  });

  it("nor a day or a year the sentence gets wrong or leaves out", async () => {
    const s = await toldBy("Daniel", 3);
    await expect(s.home.share("daniel_contract_ends", "Daniel", { text: "My contract ends on 15 October." })).rejects.toThrow("31 October 2027");
    await expect(s.home.share("daniel_contract_ends", "Daniel", { text: "My contract ends in October 2028." })).rejects.toThrow("31 October 2027");
    await s.home.share("daniel_contract_ends", "Daniel", { text: "My contract ends in October." });
  });

  it("the card shows which earlier sentence it replaces", async () => {
    const s = await toldBy("Daniel", 3);
    expect(s.home.cardsFor("Daniel").find((c) => c.id === "daniel_contract_ends")!.recorded).toContain('Replaces: "Plan on $2,800 a month from me."');
  });
});

describe("the private room", () => {
  it("is never another datapack the person owns, whatever Meko lists first", async () => {
    for (const joint of ["holiday-2026", "Household"]) {
      const s = await stage();
      const other = s.meko.addDatapack(joint, "Maya", ["Daniel"]);
      const listed = async () => (await s.ports.Maya.datapacks()).sort((a, b) => Number(b.id === other) - Number(a.id === other));
      const home = new Household({ db: s.db, accounts: { Maya: { ...s.ports.Maya, datapacks: listed }, Daniel: s.ports.Daniel }, script: LINES });
      await home.openSession(OPENINGS[0]!);
      expect((await home.hear("Maya", 1, LINES[0]!.says)).notice).toBeNull();
      expect(s.meko.dump(other)).not.toContain("Theo");
      expect(s.meko.dump(s.packs.maya)).toContain("Theo");
    }
  });

  it("stays closed when it is not clear which datapack it is", async () => {
    const s = await stage();
    const second = s.meko.addDatapack("meko_default_datapack", "Maya", ["Daniel"]);
    await s.home.openSession(OPENINGS[0]!);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await s.home.hear("Maya", 1, LINES[0]!.says)).notice).toContain("not saved to your private Meko room");
    expect(log).toHaveBeenCalledOnce();
    log.mockRestore();
    expect(s.meko.dump(second) + s.meko.dump(s.packs.maya)).not.toContain("Theo");
  });
});

it("a second plan in the same two accounts has traces and files of its own", async () => {
  const first = await stage({ wire: true });
  await play(first, 1);
  const second: Stage = { ...first, db: await openDb() };
  second.home = new Household({ db: second.db, accounts: second.ports, script: LINES });
  expect((await play(second, 1)).notices).toEqual([]);
  for (const s of [first, second]) {
    expect((await s.home.trace(1, "trip", "Daniel")).status).toBe("saved");
    expect(await s.home.planFile(1, "Daniel")).toMatchObject({ status: "saved", matches: true });
    await s.db.close();
  }
});

describe("after a restart", () => {
  const again = (s: Stage): Stage => ({ ...s, home: new Household({ db: s.db, accounts: s.ports, script: LINES }) });

  it("a declined learning stays declined and a shared card stays shared", async () => {
    const first = await stage();
    await play(first, 1);
    await first.home.openSession(OPENINGS[1]!);
    await first.home.decline("groceries_actual", "Maya");
    await first.home.hear("Maya", 2, LINES[2]!.says);
    await first.home.share("baby", "Maya", { text: "We are expecting a baby in September." });
    const s = again(first);
    await s.home.openSession(OPENINGS[1]!);
    expect(s.home.cardsFor("Daniel").find((c) => c.id === "groceries_actual")!.status).toBe("declined");
    await s.home.hear("Maya", 2, LINES[2]!.says);
    expect(s.home.cardsFor("Maya").find((c) => c.id === "baby")!.status).toBe("shared");
    expect(await s.home.share("baby", "Maya", { text: "We are expecting a baby in September." })).toEqual({ notice: null });
  });

  it("a session that stopped between its verdicts and its explanations gets them later", async () => {
    const [good, first] = [await stage(), await stage()];
    await play(good, 1);
    await first.home.openSession(OPENINGS[0]!);
    for (const line of LINES.filter((l) => l.session === 1)) await first.home.hear(line.person, 1, line.says);
    for (const p of ["Maya", "Daniel"]) for (const c of first.home.cardsFor(p)) if (c.status === "proposed") await first.home.share(c.id, p, { text: c.text });
    await engineReview(first.db, OPENINGS[0]!.date, 1);
    const s = again(first);
    expect((await s.home.trace(1, "trip", "Maya")).status).toBe("not_saved");
    expect((await play(s, 2)).report.notice).toBeNull();
    const hash = async (x: Stage) => (await x.db.query<{ content_hash: string }>("select content_hash from plan_version where session = 1"))[0];
    expect(await hash(s)).toEqual(await hash(good));
    expect((await s.home.trace(1, "trip", "Maya")).status).toBe("saved");
  });
});

describe("when the server stops in the middle of a save", () => {
  const FIRST = [...new Set(SESSIONS[0]!.facts.map((f) => f.wording))].toSorted();

  // `lost`: Meko did the work, but the server was gone before the answer came
  it.each([1, 3, 6, 9, 12, 17, 21, 26, 31, 34, 38].flatMap((at) => [{ at, lost: false }, { at, lost: true }]))("at call $at, answer lost: $lost, the next start writes the rest once", async ({ at, lost }) => {
    let calls = 0;
    let isDead = false;
    const gone = () => new Promise<never>(() => {});
    let on = false;
    const s = await stage({
      around: async (_, run) => {
        if (!on) return run();
        if (isDead) return gone();
        if (++calls < at) return run();
        isDead = true;
        if (lost) await run();
        return gone();
      },
    });
    await s.home.openSession(OPENINGS[0]!, { save: false });
    for (const line of LINES.filter((l) => l.session === 1)) await s.home.hear(line.person, 1, line.says);
    for (const p of ["Maya", "Daniel"]) for (const c of s.home.cardsFor(p)) if (c.status === "proposed") await s.home.share(c.id, p, { text: c.text }, { save: false });
    await s.home.review(1, { save: false });
    on = true;
    void s.home.save();
    while (!isDead) await new Promise((done) => setTimeout(done, 1));
    await new Promise((done) => setTimeout(done, 5));

    on = false;
    const home = new Household({ db: s.db, accounts: s.ports, script: LINES });
    expect((await home.unsaved()).missing).toMatch(/^Not saved to Meko yet/);
    expect(await home.save()).toBeNull();
    expect(await home.unsaved()).toEqual({ saving: false, missing: null });
    const room = await s.ports.Daniel.startConversation(s.packs.household, "check", "check");
    expect((await s.ports.Daniel.listShared(room)).map((m) => m.text).toSorted()).toEqual(FIRST);
    // only the five reviews are left unshared: Meko makes a memory of each turn by itself
    expect(await s.ports.Daniel.listMemories(room)).toHaveLength(5);
    const added = s.ports.Maya.usage().memoryAdds.used + s.ports.Daniel.usage().memoryAdds.used;
    expect(added).toBe(FIRST.length + 2); // and one private note each
    expect(await s.db.query("select session from plan_version where saved")).toHaveLength(1);
  });
});

it("a declined card comes back when its owner says it again", async () => {
  const s = await stage();
  await s.home.openSession(OPENINGS[0]!);
  await s.home.hear("Daniel", 1, LINES[1]!.says);
  await s.home.decline("daniel_income", "Daniel");
  const { cards } = await s.home.hear("Daniel", 1, LINES[1]!.says);
  expect(cards[0]!.status).toBe("proposed");
  await s.home.share("daniel_income", "Daniel", { text: cards[0]!.text });
});

it("declining during a share tells the truth about what happened", async () => {
  const s = await stage();
  await s.home.openSession(OPENINGS[0]!);
  await s.home.hear("Daniel", 1, LINES[1]!.says);
  const shared = s.home.share("daniel_income", "Daniel", { text: "Plan on $2,800 a month from me." });
  await expect(s.home.decline("daniel_income", "Daniel")).rejects.toThrow("already has this sentence");
  await shared;
});

describe("when Meko fails", () => {
  /** Lets tests hold back or fail one kind of call. */
  const through = (port: MekoPort, over: Partial<MekoPort>): MekoPort => ({ ...port, ...over });

  it("the plan does not wait for a Meko that never answers", async () => {
    const s = await stage();
    await s.home.openSession(OPENINGS[0]!);
    const never = () => new Promise<never>(() => {});
    const home = new Household({ db: s.db, accounts: { Maya: through(s.ports.Maya, { datapacks: never }), Daniel: s.ports.Daniel } });
    void home.save();
    const report = await home.review(1, { save: false });
    expect(report.advice.length).toBeGreaterThan(0);
    expect(report.notice).toBe("Not saved to Meko yet: the trace and the plan file.");
  });

  it("one unanswered call ends the attempt, and nothing is counted while Meko is down", async () => {
    const s = await stage();
    await play(s, 1);
    const before = s.ports.Maya.usage();
    let calls = 0;
    const down = new Proxy(s.ports.Maya, { get: (port, key: keyof MekoPort) => (key === "usage" ? port.usage : (...args: unknown[]) => (calls++, (port[key] as (...a: unknown[]) => unknown)(...args))) });
    const home = new Household({ db: s.db, accounts: { Maya: down, Daniel: s.ports.Daniel }, script: LINES });
    s.meko.down = true;
    await home.openSession(OPENINGS[1]!);
    calls = 0;
    for (let i = 0; i < 5; i++) await home.review(2);
    expect(calls).toBe(5);
    expect(s.ports.Maya.usage()).toEqual(before);
  });

  it("a lost turn costs one call, not five", async () => {
    const s = await stage();
    await s.home.openSession(OPENINGS[0]!);
    let turns = 0;
    const addTurn = async () => { turns++; throw new MekoError("unreachable", "conversation_add_message"); };
    const home = new Household({ db: s.db, accounts: { Maya: through(s.ports.Maya, { addTurn }), Daniel: s.ports.Daniel } });
    expect((await home.review(1)).notice).toContain("the trace and the plan file. Meko did not answer.");
    expect(turns).toBe(1);
  });

  it("the plan is the same, the screen says what is not saved, and a later review saves it", async () => {
    const [good, s] = [await stage(), await stage()];
    s.meko.down = true;
    for (const n of [1, 2]) {
      const [expected, played] = [await play(good, n), await play(s, n)];
      expect(amounts(played.report)).toEqual(amounts(expected.report));
      expect(played.report.summary).toBe(expected.report.summary);
      expect(played.report.advice.every((a) => !a.traceSaved)).toBe(true);
      expect(played.report.notice).toBe("Not saved to Meko yet: some shared facts, the trace and the plan file. Meko did not answer.");
      expect(played.notices.length).toBeGreaterThan(0);
    }
    expect(await s.home.trace(1, "trip", "Maya")).toMatchObject({ status: "not_saved", trace: null });

    s.meko.down = false;
    const { report } = await play(s, 3);
    await play(good, 3);
    expect(report.notice).toBeNull();
    expect((await s.home.trace(1, "trip", "Maya")).status).toBe("saved");
    const shape = async (x: Stage) => [x.meko.dump(x.packs.household).length, (await x.db.query("select * from plan_version where saved")).length, (await x.db.query("select * from fact where meko_memory_id is null")).length];
    expect(await shape(s)).toEqual(await shape(good));

    s.meko.down = true;
    expect(await s.home.trace(1, "trip", "Maya")).toMatchObject({ status: "unavailable", message: "The trace cannot be read now: Meko did not answer." });
  });

  it("a used-up allowance is named as such and does not touch the numbers", async () => {
    const s = await stage({ ceiling: { turns: 2, memoryAdds: 10, searches: 0 } });
    const { report } = await play(s, 1);
    expect(report.advice).toHaveLength(6);
    expect(report.notice).toContain("The Meko allowance is used up.");
    expect(s.ports.Maya.usage()).toMatchObject({ turns: { used: 2 }, memoryAdds: { used: 10 } });
  });
});
