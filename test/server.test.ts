import { readdirSync, readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type Api, createApi, type World } from "../src/api.ts";
import type { Fact } from "../src/engine/types.ts";
import { ShareError } from "../src/household.ts";
import { LINES } from "../src/story/private.ts";
import { SESSIONS } from "../src/story/sessions.ts";
import { type Around, inHousehold, stage, type Stage } from "./play.ts";

afterEach(() => vi.restoreAllMocks());

async function serve(options: { mode?: World["mode"]; wire?: boolean; around?: Around } = {}) {
  let on: Stage = await stage(options);
  const world = (s: Stage): World => ({ db: s.db, home: s.home, mode: options.mode ?? "stand-in", hasWriter: false });
  const api: Api = createApi(world(on), async () => world((on = await stage(options))));
  const call = async (method: string, path: string, token?: string, body?: unknown) => {
    const res = await api.request(`/api${path}`, {
      method,
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body === undefined ? {} : { "content-type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as any };
  };
  const enter = async (person: string) => (await call("POST", "/enter", undefined, { person })).body.token as string;
  return { call, enter, stage: () => on, maya: await enter("Maya"), daniel: await enter("Daniel") };
}

const says = (person: string, session: number) => LINES.find((l) => l.person === person && l.session === session)!.says;

/** One check-in through HTTP, the way two people would click through it. */
async function checkIn(s: Awaited<ReturnType<typeof serve>>, session: number) {
  await s.call("POST", `/sessions/${session}/open`, s.maya);
  for (const [person, token] of [["Maya", s.maya], ["Daniel", s.daniel]] as const) {
    if (LINES.some((l) => l.person === person && l.session === session)) await s.call("POST", "/room/say", token, { text: says(person, session) });
    const { cards } = (await s.call("GET", "/room", token)).body;
    for (const card of cards) if (card.status === "proposed") await s.call("POST", `/room/cards/${card.id}/share`, token, { text: card.text });
  }
  return (await s.call("POST", `/sessions/${session}/review`, s.maya)).body;
}

describe("who is asking", () => {
  it("tells a visitor only what the door needs", async () => {
    const { call } = await serve();
    const { body } = await call("GET", "/status");
    expect(body).toEqual({ disclaimer: "Synthetic data. Demonstration only. Not financial advice.", people: ["Maya", "Daniel"], mode: "stand-in", hasWriter: false, canRestart: true });
  });

  it("refuses everything else without a session, and strangers at the door", async () => {
    const { call } = await serve();
    for (const [method, path] of [["GET", "/home"], ["GET", "/room"], ["POST", "/room/say"], ["POST", "/sessions/1/review"], ["POST", "/save"], ["POST", "/story"]] as const) {
      expect((await call(method, path, undefined, method === "POST" ? {} : undefined)).status, path).toBe(401);
      expect((await call(method, path, "made-up", method === "POST" ? {} : undefined)).status, path).toBe(401);
    }
    expect((await call("POST", "/enter", undefined, { person: "Theo" })).status).toBe(400);
  });

  it("takes the person from the session, whatever the request claims", async () => {
    const s = await serve();
    await s.call("POST", "/sessions/1/open", s.maya);
    await s.call("POST", "/room/say", s.maya, { text: says("Maya", 1) });
    const asDaniel = await s.call("POST", "/room/say", s.daniel, { text: "hello", person: "Maya" });
    expect(asDaniel.body.lines.map((l: any) => l.text).join()).not.toContain("Theo");
    const room = await s.call("GET", "/room?person=Maya", s.daniel);
    expect(room.body.person).toBe("Daniel");
    expect(JSON.stringify(room.body)).not.toMatch(/Theo|spoken for/);
    // and he cannot approve her card, nor learn that it exists
    const hers = (await s.call("GET", "/room", s.maya)).body.cards[0].id;
    const taken = await s.call("POST", `/room/cards/${hers}/share`, s.daniel, { text: "x" });
    const none = await s.call("POST", "/room/cards/nothing/share", s.daniel, { text: "x" });
    expect([taken.status, taken.body]).toEqual([none.status, none.body]);
  });

  it("forgets the session when the person leaves", async () => {
    const s = await serve();
    await s.call("POST", "/leave", s.maya);
    expect((await s.call("GET", "/home", s.maya)).status).toBe(401);
    expect((await s.call("GET", "/home", s.daniel)).status).toBe(200);
  });
});

describe("what each adult has shared", () => {
  it("counts a learning only for the one who approved it", async () => {
    const s = await serve();
    await checkIn(s, 1);
    await s.call("POST", "/sessions/2/open", s.maya);
    const cards = async (token: string) => (await s.call("GET", "/room", token)).body.cards as { id: string; from: string; status: string }[];
    const offered = (await cards(s.daniel)).find((c) => c.from === "learning")!;
    expect(await cards(s.maya)).toContainEqual(expect.objectContaining({ id: offered.id, status: "proposed" }));
    const text = (offered as unknown as { text: string }).text;
    // the family will read "Your spending shows", so neither the words nor the number may be anybody's own
    for (const changed of [{ text: "Groceries really run $1,400 a month.", value: 1400 }, { text, value: 1400 }, { text: `${text} So there.` }]) {
      expect((await s.call("POST", `/room/cards/${offered.id}/share`, s.daniel, changed)).status, JSON.stringify(changed)).toBe(409);
    }
    expect((await s.call("POST", `/room/cards/${offered.id}/share`, s.daniel, { text })).status).toBe(200);
    expect(await cards(s.daniel)).toContainEqual(expect.objectContaining({ id: offered.id, status: "shared" }));
    expect((await cards(s.maya)).map((c) => c.id)).not.toContain(offered.id);
    // a click on the card still open in the other room is no error and changes nothing
    expect((await s.call("POST", `/room/cards/${offered.id}/share`, s.maya, { text })).status).toBe(200);
    expect((await cards(s.maya)).map((c) => c.id)).not.toContain(offered.id);
  });
});

describe("three check-ins", () => {
  it("runs the whole story over HTTP", async () => {
    const s = await serve();
    const first = await checkIn(s, 1);
    expect(first.advice.map((a: any) => a.card.kind)).toContain("car_refi");
    await s.call("POST", "/sessions/1/decide", s.maya, { kind: "car_refi", choice: "declined", reason: "We don't want a longer debt." });

    const second = await checkIn(s, 2);
    expect(second.title).toBe("A baby is due in September");
    const trip = second.advice.find((a: any) => a.card.kind === "trip");
    expect(trip.card.verdict).toBe("no_longer_holds");

    const third = await checkIn(s, 3);
    const refi = third.advice.find((a: any) => a.card.kind === "car_refi");
    expect(refi.card.verdict).toBe("reopened");
    expect(refi.text).toContain("Maya said no before: \"We don't want a longer debt.\"");

    const { sessions } = (await s.call("GET", "/home", s.daniel)).body;
    expect(sessions.map((x: any) => x.status)).toEqual(["reviewed", "reviewed", "reviewed"]);
  });

  it("opens check-ins in order and reviews only an open one", async () => {
    const s = await serve();
    expect((await s.call("GET", "/home", s.maya)).body.sessions.map((x: any) => x.status)).toEqual(["next", "later", "later"]);
    expect((await s.call("POST", "/sessions/2/open", s.maya)).status).toBe(409);
    expect((await s.call("POST", "/sessions/1/review", s.maya)).status).toBe(409);
    expect((await s.call("GET", "/sessions/1/plan", s.maya)).status).toBe(409);
    expect((await s.call("POST", "/sessions/9/open", s.maya)).status).toBe(404);
    await s.call("POST", "/sessions/1/open", s.maya);
    expect((await s.call("POST", "/sessions/1/open", s.daniel)).status).toBe(200);
    // looking at the plan must not close the check-in
    expect((await s.call("GET", "/sessions/1/plan", s.maya)).status).toBe(409);
  });

  it("shows the plan before Meko has it, and says so until it is saved", async () => {
    const s = await serve();
    await s.call("POST", "/sessions/1/open", s.maya);
    s.stage().meko.down = true;
    const plan = (await s.call("POST", "/sessions/1/review", s.maya)).body;
    expect(plan.advice.length).toBeGreaterThan(0);
    expect(plan.notice).toMatch(/^Not saved to Meko yet/);
    expect((await s.call("POST", "/save", s.maya)).body.notice).toMatch(/Meko did not answer/);
    s.stage().meko.down = false;
    expect((await s.call("POST", "/save", s.maya)).body.notice).toBeNull();
    expect((await s.call("GET", "/sessions/1/plan", s.maya)).body.notice).toBeNull();
  });

  it("lists each version of the plan with the hash of the one before", async () => {
    const s = await serve();
    await s.call("POST", "/story", s.maya, { through: 3 });
    const { sessions } = (await s.call("GET", "/home", s.maya)).body;
    expect(sessions[1].previous).toBe(sessions[0].hash);
    expect(sessions[2].previous).toBe(sessions[1].hash);
    expect(sessions[1].shared.map((f: any) => f.wording)).toContain("We are expecting a baby in September.");
    const file = (await s.call("GET", "/sessions/2/file", s.daniel)).body;
    expect(file).toMatchObject({ status: "saved", matches: true });
    expect(JSON.parse(file.body).previous).toBe(sessions[0].hash);
  });

  it("takes a decision only while it still counts", async () => {
    const s = await serve();
    await s.call("POST", "/story", s.maya, { through: 2 });
    const late = await s.call("POST", "/sessions/1/decide", s.maya, { kind: "car_refi", choice: "accepted", reason: "ok" });
    expect(late.status).toBe(409);
    const fallen = await s.call("POST", "/sessions/2/decide", s.maya, { kind: "trip", choice: "declined", reason: "no" });
    expect(fallen.status).toBe(409);
    const plan = (await s.call("GET", "/sessions/1/plan", s.maya)).body;
    expect(plan.decisions).toEqual([{ kind: "car_refi", choice: "declined", reason: "We don't want a longer debt.", decided_by: "Maya and Daniel" }]);
  });
});

describe("while Meko is slow", () => {
  const FACTS = SESSIONS.flatMap((x) => x.facts);
  const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
  /** Every sentence once, every fact linked, every review traced and filed, and the measured spending. */
  async function expectAllSavedOnce({ db, ports, packs }: Stage) {
    const at = await ports.Daniel.startConversation(packs.household, "check", "check");
    const shared = (await ports.Daniel.listShared(at)).map((m) => m.text);
    expect(shared.toSorted()).toEqual([...new Set(FACTS.map((f) => f.wording))].toSorted());
    expect(await db.query("select id from fact where meko_memory_id is null")).toEqual([]);
    expect(await db.query("select session from advice_note where message_id is null")).toEqual([]);
    expect(await db.query("select session from plan_version where saved order by session")).toHaveLength(3);
    const used = (person: "Maya" | "Daniel") => Object.values(ports[person].usage()).map((u) => u.used);
    expect({ Maya: used("Maya"), Daniel: used("Daniel") }).toEqual({ Maya: [17, 35, 0], Daniel: [2, 7, 0] });
  }

  it("each check-in opens, takes sentences and gives its plan at once, and nothing is called saved early", async () => {
    let held: (() => void)[] | null = null;
    const s = await serve({
      around: async (call, run) => {
        if (held && inHousehold(call)) await new Promise<void>((go) => held!.push(go));
        return run();
      },
    });
    const home = async (token: string) => (await s.call("GET", "/home", token)).body;
    for (const n of [1, 2, 3]) {
      held = [];
      const opened = await s.call("POST", `/sessions/${n}/open`, s.maya);
      expect(opened.body).toMatchObject({ saving: true, unsaved: expect.stringContaining("some shared facts") });
      const plan = await checkIn(s, n);
      expect(plan.advice.length).toBeGreaterThan(0);
      expect(plan.advice.some((a: any) => a.traceSaved)).toBe(false);
      // both adults are told the same, whoever pressed the button
      for (const token of [s.maya, s.daniel]) {
        const { saving, unsaved, sessions } = await home(token);
        expect({ saving, unsaved, saved: sessions[n - 1].saved }).toEqual({ saving: true, unsaved: expect.stringContaining("the plan file"), saved: false });
      }
      expect((await s.call("GET", `/sessions/${n}/why/${plan.advice[0].card.kind}`, s.daniel)).body.trace.status).toBe("not_saved");
      expect((await s.call("GET", `/sessions/${n}/file`, s.daniel)).body.status).toBe("not_saved");

      const release = held;
      held = null;
      for (const go of release) go();
      expect((await s.call("POST", "/save", s.daniel)).body.notice).toBeNull();
      const { saving, unsaved, sessions } = await home(s.daniel);
      expect({ saving, unsaved, saved: sessions[n - 1].saved }).toEqual({ saving: false, unsaved: null, saved: true });
      expect((await s.call("GET", `/sessions/${n}/why/${plan.advice[0].card.kind}`, s.daniel)).body.trace.status).toBe("saved");
    }
    await expectAllSavedOnce(s.stage());
  });

  it.each([0, 1, 2])("going on before the last step is saved loses nothing, repeats nothing and costs the same (%i)", async (seed) => {
    const log: string[] = [];
    let calls = seed;
    const s = await serve({
      wire: true,
      around: async (call, run) => {
        await pause((calls++ * 7) % (5 + seed * 4)); // answers come back out of order
        const answer = await run();
        if (inHousehold(call)) log.push(call.method === "remember" ? call.args[1] : call.method === "addTurn" ? call.args[1].seed : call.method);
        return answer;
      },
    });
    // nobody ever waits, and two windows press the same buttons
    for (const n of [1, 2, 3]) {
      await Promise.all([s.call("POST", `/sessions/${n}/open`, s.maya), s.call("POST", `/sessions/${n}/open`, s.daniel)]);
      await checkIn(s, n);
      await s.call("POST", `/sessions/${n}/review`, s.daniel);
    }
    expect((await s.call("POST", "/save", s.maya)).body.notice).toBeNull();
    await expectAllSavedOnce(s.stage());
    // Meko has every sentence of a check-in before the reviews that quote it
    for (const n of [1, 2, 3]) {
      const facts = SESSIONS[n - 1]!.facts.map((f) => log.indexOf(f.wording));
      expect(Math.min(...facts)).toBeGreaterThanOrEqual(0);
      expect(Math.max(...facts)).toBeLessThan(log.findIndex((x) => x.startsWith(`review-${n}-`)));
    }
  });

  it("when Meko fails halfway, both adults read why, and trying again writes the rest once", async () => {
    let written = 0;
    const s = await serve({
      around: async (call, run) => {
        if (call.method === "remember" && inHousehold(call) && ++written === 8) s.stage().meko.down = true;
        return run();
      },
    });
    await s.call("POST", "/sessions/1/open", s.maya);
    let home: any;
    do home = (await s.call("GET", "/home", s.daniel)).body; while (home.saving);
    expect(home.unsaved).toBe("Not saved to Meko yet: some shared facts. Meko did not answer.");
    s.stage().meko.down = false;
    // the family simply goes on; nobody has to press "Try saving again"
    for (const n of [1, 2, 3]) await checkIn(s, n);
    expect((await s.call("POST", "/save", s.maya)).body.notice).toBeNull();
    const { ports, packs, db } = s.stage();
    const at = await ports.Daniel.startConversation(packs.household, "check", "check");
    const shared = (await ports.Daniel.listShared(at)).map((m) => m.text);
    expect(new Set(shared).size).toBe(shared.length);
    expect(await db.query("select id from fact where meko_memory_id is null")).toEqual([]);
  });
});

describe("why", () => {
  it("shows what the advice rests on, whether each reason still holds, and the SQL behind it", async () => {
    const s = await serve();
    await s.call("POST", "/story", s.maya, { through: 2 });
    const why = (await s.call("GET", "/sessions/2/why/trip", s.daniel)).body;
    const fallen = why.premises.filter((p: any) => p.held && !p.holds);
    expect(fallen.map((p: any) => p.rule)).toEqual(["Nothing has to be saved by a deadline"]);
    expect(why.trace.status).toBe("saved");
    expect(why.trace.trace.reasoning).toContain("Take the summer trip");
    // the text on the screen is the text that ran
    for (const { sql, rows } of why.proof) expect(await s.stage().db.query(sql)).toEqual(rows);
    const takenBack = why.proof.at(-1);
    expect(takenBack.sql).toContain('"removed": true');
    expect(takenBack.rows[0].reason).toBe(true);
    expect((await s.call("GET", "/sessions/2/why/nonsense", s.daniel)).status).toBe(404);
  });

  it("has a sentence for every premise in the catalogue", async () => {
    const s = await serve();
    await s.call("POST", "/story", s.maya, { through: 3 });
    for (const n of [1, 2, 3]) {
      for (const { card } of (await s.call("GET", `/sessions/${n}/plan`, s.maya)).body.advice) {
        for (const p of (await s.call("GET", `/sessions/${n}/why/${card.kind}`, s.maya)).body.premises) expect(p.rule, `${card.kind} ${p.metric}`).toMatch(/^[A-Z]/);
      }
    }
  });
});

describe("the private room", () => {
  it("offers the prepared line, keeps the talk, and answers each adult from their own room", async () => {
    const s = await serve();
    expect((await s.call("GET", "/room", s.maya)).body.suggestion).toBeNull();
    await s.call("POST", "/sessions/1/open", s.maya);
    expect((await s.call("GET", "/room", s.maya)).body.suggestion).toBe(says("Maya", 1));
    const room = (await s.call("POST", "/room/say", s.maya, { text: says("Maya", 1) })).body;
    expect(room.suggestion).toBeNull();
    expect(room.lines.map((l: any) => l.from)).toEqual(["Maya", "assistant"]);
    expect(room.kept.join()).toContain("Theo");
    const question = { question: "What is the $200 a month for?" };
    expect(JSON.stringify((await s.call("POST", "/room/ask", s.maya, question)).body.lines.at(-1))).toContain("Theo");
    const his = (await s.call("POST", "/room/ask", s.daniel, question)).body;
    expect(his.lines.at(-1)).toMatchObject({ from: "assistant", text: "You have not told me anything about that.", found: [] });
  });

  it("says what an edited sentence leaves out before anybody presses share", async () => {
    const s = await serve();
    await s.call("POST", "/sessions/1/open", s.maya);
    await s.call("POST", "/room/say", s.daniel, { text: says("Daniel", 1) });
    const check = (text: string, value?: number) => s.call("POST", "/room/cards/daniel_income/check", s.daniel, { text, value });
    expect((await check("Plan on less from me.")).body.unsaid).toEqual(["$2,800"]);
    const lower = (await check("Plan on $2,500 a month from me.", 2500)).body;
    expect(lower).toEqual({ unsaid: [], recorded: ["Kind: income", "Amount: $2,500"] });
    const refused = await s.call("POST", "/room/cards/daniel_income/share", s.daniel, { text: "Plan on less from me." });
    expect(refused.status).toBe(409);
    expect(refused.body.error).toContain("$2,800");
    const done = await s.call("POST", "/room/cards/daniel_income/share", s.daniel, { text: "Plan on $2,500 a month from me.", value: 2500 });
    expect(done.body.cards.find((c: any) => c.id === "daniel_income")).toMatchObject({ status: "shared", text: "Plan on $2,500 a month from me." });
    expect(done.body.notice).toBeNull();
  });

  it("keeps a declined card out of everything Maya can see", async () => {
    const s = await serve();
    await s.call("POST", "/sessions/1/open", s.maya);
    await s.call("POST", "/room/say", s.daniel, { text: says("Daniel", 1) });
    await s.call("POST", "/room/cards/house_goal/decline", s.daniel);
    await s.call("POST", "/sessions/1/review", s.maya);
    const seen = [];
    for (const path of ["/home", "/room", "/sessions/1/plan", "/what-if"]) seen.push((await s.call("GET", path, s.maya)).body);
    expect(JSON.stringify(seen)).not.toMatch(/40,000|40000|Norwell|3,300|3300/);
  });
});

describe("whose words are on the screen", () => {
  const lines = (person: string) => LINES.filter((l) => l.person === person);
  const money = (text: string) => text.match(/\$[\d,]*\d/g) ?? [];

  it("Daniel's room never holds a word of Maya's story, hints included, nor hers a word of his", async () => {
    const s = await serve();
    for (let session = 0; session <= 3; session++) {
      if (session > 0) await checkIn(s, session);
      for (const [person, token, other] of [["Daniel", s.daniel, "Maya"], ["Maya", s.maya, "Daniel"]] as const) {
        const room = JSON.stringify((await s.call("GET", "/room", token)).body);
        for (const line of lines(other)) {
          for (const word of [line.says, line.reply, line.asks, ...line.remember, ...line.keeps, ...line.cards.map((c) => c.text)]) {
            expect(room, `${person}, check-in ${session}: ${word}`).not.toContain(JSON.stringify(word).slice(1, -1));
          }
        }
      }
    }
  });

  it("offers an example question only about what this person already said, and it finds an answer", async () => {
    const s = await serve();
    const example = async (token: string) => (await s.call("GET", "/room", token)).body.example;
    expect([await example(s.maya), await example(s.daniel)]).toEqual([null, null]);
    for (const session of [1, 2, 3]) {
      await checkIn(s, session);
      for (const [person, token] of [["Maya", s.maya], ["Daniel", s.daniel]] as const) {
        const asks = lines(person).findLast((l) => l.session <= session)!.asks;
        expect(await example(token)).toBe(asks);
        const { body } = await s.call("POST", "/room/ask", token, { question: asks });
        expect(body.lines.at(-1).found.length, asks).toBeGreaterThan(0);
      }
    }
  });

  it("the words built into the screens are nobody's story: both adults read them, before anyone shared anything", () => {
    const web = new URL("../web/", import.meta.url);
    const screens = readdirSync(web).filter((f) => /\.(tsx?|html)$/.test(f)).map((f) => readFileSync(new URL(f, web), "utf8")).join("\n");
    const told = LINES.flatMap((l) => [l.asks, ...l.keeps, ...money([l.says, l.asks, ...l.cards.map((c) => c.text)].join(" "))]);
    for (const word of [...told, "baby", "pregnan", "summer trip", "$1,140"]) expect(screens, word).not.toContain(word);
  });
});

describe("what if", () => {
  it("answers on temporary facts and writes nothing", async () => {
    const s = await serve();
    await s.call("POST", "/story", s.maya, { through: 2 });
    const count = () => s.stage().db.query("select (select count(*) from fact) f, (select count(*) from review) r, (select count(*) from recommendation) c");
    const before = await count();
    const start = (await s.call("GET", "/what-if", s.maya)).body;
    expect(start.session).toBe(2);
    expect(start.facts.map((f: any) => f.id)).toContain("daniel_income");
    expect(start.now.steady_surplus).toBe(69);

    const { body } = await s.call("POST", "/what-if", s.maya, { changes: [{ id: "daniel_income", endsOn: "2027-10-31" }], follow: [] });
    expect(body.after.steady_surplus).toBeLessThan(0);
    const card = body.verdicts.find((v: any) => v.kind === "card_extra");
    expect(card).toMatchObject({ verdict: "no_longer_holds", title: "Pay extra on the credit card", causes: ["daniel_income"] });
    expect(await count()).toEqual(before);
  });

  it("an answer names its question, so the screen never puts an old answer under a new one", async () => {
    const s = await serve();
    await s.call("POST", "/story", s.maya, { through: 3 });
    expect((await s.call("GET", "/what-if", s.maya)).body.asked).toEqual({ changes: [], follow: [] });
    const question = { changes: [{ id: "daniel_contract_ends", endsOn: null }], follow: ["car_refi"] };
    expect((await s.call("POST", "/what-if", s.maya, question)).body.asked).toEqual(question);
  });

  it("follows advice on top of a changed fact", async () => {
    const s = await serve();
    await s.call("POST", "/story", s.maya, { through: 3 });
    const ask = async (body: unknown) => (await s.call("POST", "/what-if", s.maya, body)).body.after.steady_surplus;
    expect(await ask({ changes: [], follow: ["childcare_delay"] })).toBe(-281);
    expect(await ask({ changes: [], follow: ["childcare_delay", "flex_cut", "car_refi"] })).toBe(274);
    // half of $700, not half of the $900 the plan knows
    expect(await ask({ changes: [{ id: "flexible", value: 700 }], follow: ["flex_cut"] })).toBe(-1431 + 900 - 350);
  });

  it("a benefit that waits for the contract to end waits for the new end too", async () => {
    const s = await serve();
    await s.call("POST", "/story", s.maya, { through: 3 });
    const ask = async (...changes: unknown[]) => (await s.call("POST", "/what-if", s.maya, { changes, follow: [] })).body;

    const extended = await ask({ id: "daniel_contract_ends", endsOn: "2028-04-30" });
    expect(extended.moved).toEqual([{ id: "daniel_benefit", startsOn: "2028-05-01", endsOn: null }]);
    // $2,800 from November to April instead of $1,300: never both
    expect(extended.after.surplus).toBe(extended.now.surplus + 2800 - 1300);
    expect(extended.after.steady_surplus).toBe(-1431);
    // $7,895 saved, November -$341 on leave pay, five months of +$69, then -$1,431: gone in the sixth of those
    expect(extended.after.months_until_empty).toBe(12);
    expect(extended.verdicts.map((v: any) => v.verdict)).toEqual(Array(4).fill("holds"));
    // the person changed the contract, so nothing is blamed on the benefit
    const better = await ask({ id: "daniel_contract_ends", endsOn: "2028-04-30", value: 3500 });
    expect(better.verdicts.find((v: any) => v.kind === "buffer_6m")).toMatchObject({ verdict: "holds_new_amount", causes: ["daniel_contract_ends"] });

    // a day picked by hand, in the middle of a month, and one that is earlier
    expect((await ask({ id: "daniel_contract_ends", endsOn: "2028-01-15" })).moved).toEqual([{ id: "daniel_benefit", startsOn: "2028-01-16", endsOn: null }]);
    expect((await ask({ id: "daniel_contract_ends", endsOn: "2027-10-10" })).moved).toEqual([{ id: "daniel_benefit", startsOn: "2027-10-11", endsOn: null }]);
    // what the person changed in the benefit itself stays
    const both = await ask({ id: "daniel_benefit", value: 1000 }, { id: "daniel_contract_ends", endsOn: "2028-04-30" });
    expect(both.after.steady_surplus).toBe(-1431 - 300);
    expect(both.after.surplus).toBe(extended.after.surplus);
    // other changes leave the benefit where it was
    for (const change of [{ id: "daniel_contract_ends", value: 2900 }, { id: "maya_salary", endsOn: "2027-12-31" }, { id: "rent", value: 1 }]) expect((await ask(change)).moved, change.id).toEqual([]);
  });

  it("a contract that does not end brings back the advice that fell with it, and the benefit never starts", async () => {
    const s = await serve();
    await s.call("POST", "/story", s.maya, { through: 3 });
    const { body } = await s.call("POST", "/what-if", s.maya, { changes: [{ id: "daniel_contract_ends", endsOn: null }], follow: [] });
    expect(body.moved).toEqual([{ id: "daniel_benefit", startsOn: null, endsOn: null }]);
    // $2,800 in every month, no $1,300 benefit
    expect(body.after).toMatchObject({ steady_surplus: -1431 + 2800 - 1300, months_until_empty: null });
    const by = Object.fromEntries(body.verdicts.map((v: any) => [v.kind, v]));
    for (const kind of ["flex_cut", "childcare_delay"]) expect(by[kind], kind).toMatchObject({ verdict: "no_longer_holds", causes: ["daniel_contract_ends"] });
    for (const kind of ["flex_cap", "childcare_slot"]) expect(by[kind], kind).toMatchObject({ verdict: "new", causes: ["daniel_contract_ends"] });
  });

  it("an imagined later start replaces a benefit that already runs, and does not run beside the pay", async () => {
    const { home, db } = await stage();
    const fact = (f: object) => ({ sharedBy: "statement", wording: "test", ...f }) as Fact;
    await home.openSession({ session: 1, date: "2027-01-10", title: "First", facts: SESSIONS[0]!.facts, learnings: [] });
    await home.review(1);
    await home.openSession({ session: 2, date: "2027-04-12", title: "Later", learnings: [], facts: [
      fact({ id: "ended", kind: "income", person: "Daniel", value: 2800, endsOn: "2027-03-31", supersedes: "daniel_income" }),
      fact({ id: "benefit", kind: "benefit", person: "Daniel", value: 1300, startsOn: "2027-04-01" }),
    ] });
    await home.review(2);
    const { now, after } = await home.whatIf([{ id: "ended", endsOn: "2027-09-30" }], []);
    expect([now.surplus, after.surplus]).toEqual([1310 - 2800 + 1300, 1310]);
    await db.close();
  });

  it("refuses what it cannot calculate", async () => {
    const s = await serve();
    expect((await s.call("GET", "/what-if", s.maya)).status).toBe(409);
    await s.call("POST", "/story", s.maya, { through: 1 });
    for (const changes of [[{ id: "nobody", value: 1 }], [{ id: "rent", value: -5 }], [{ id: "rent", value: "x" }], [{ id: "rent", endsOn: "soon" }], [{ id: "card_jan", value: 5 }]]) {
      expect((await s.call("POST", "/what-if", s.maya, { changes, follow: [] })).status, JSON.stringify(changes)).toBe(400);
    }
  });
});

describe("the prepared story and failures", () => {
  it("plays on from where the family is, only without real accounts", async () => {
    const s = await serve();
    await checkIn(s, 1);
    expect((await s.call("POST", "/story", s.maya, { through: 2 })).body.sessions.map((x: any) => x.status)).toEqual(["reviewed", "reviewed", "next"]);
    expect((await s.call("GET", "/room", s.maya)).body.lines.length).toBe(4);
    const live = await serve({ mode: "cloud" });
    expect((await live.call("POST", "/story", live.maya, { through: 3 })).status).toBe(409);
    expect((await live.call("POST", "/restart", live.maya)).status).toBe(409);
  });

  it("starts over with an empty house and keeps people signed in", async () => {
    const s = await serve();
    await s.call("POST", "/story", s.maya, { through: 3 });
    const { body } = await s.call("POST", "/restart", s.maya);
    expect(body.sessions.map((x: any) => x.status)).toEqual(["next", "later", "later"]);
    expect((await s.call("GET", "/room", s.daniel)).body).toMatchObject({ person: "Daniel", lines: [], cards: [], kept: [] });
  });

  it("does not put an unexpected error on the screen", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const s = await serve();
    vi.spyOn(s.stage().home, "timeline").mockRejectedValue(new Error("relation fact at 10.0.0.1"));
    const { status, body } = await s.call("GET", "/home", s.maya);
    expect(status).toBe(500);
    expect(body).toEqual({ error: "That did not work on our side. Try again." });
    expect(log).toHaveBeenCalled();
    vi.spyOn(s.stage().home, "timeline").mockRejectedValue(new ShareError("Written for people."));
    expect((await s.call("GET", "/home", s.maya)).body).toEqual({ error: "Written for people." });
  });
});
