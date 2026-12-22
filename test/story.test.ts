import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Db, openDb } from "../src/engine/db.ts";
import { applyEvent, decide, review, toOverlay, whatIf, why } from "../src/engine/engine.ts";
import type { Verdict } from "../src/engine/types.ts";
import { DECLINED_REFINANCE, SESSIONS } from "../src/story/sessions.ts";

let db: Db;
const told: Verdict[][] = [];
const [january, april, october] = SESSIONS as [typeof SESSIONS[0], typeof SESSIONS[0], typeof SESSIONS[0]];

beforeAll(async () => {
  db = await openDb();
  for (const event of SESSIONS) {
    await applyEvent(db, event);
    told.push(await review(db, event.date, event.session));
    if (event.session === 1) await decide(db, DECLINED_REFINANCE);
  }
});
afterAll(() => db.close());

const amounts = (verdicts: Verdict[]) => verdicts.map((v) => [v.kind, v.verdict, v.amount_before, v.amount_after]);
const causes = (verdicts: Verdict[]) => Object.fromEntries(verdicts.map((v) => [v.kind, v.cause_fact_ids]));
const rowCounts = async () => {
  const tables = ["event", "fact", "recommendation", "family_decision", "review", "review_session"];
  return Promise.all(tables.map(async (t) => (await db.query<{ n: number }>(`select count(*)::int as n from ${t}`))[0]!.n));
};

describe("three sessions, one household", () => {
  it("January: the first plan", () => {
    expect(amounts(told[0]!)).toEqual([
      ["card_extra", "new", null, 780],
      ["buffer_3m", "new", null, 320],
      ["house", "new", null, 210],
      ["trip", "new", null, 1800],
      ["flex_cap", "new", null, 900],
      ["car_refi", "new", null, 205],
    ]);
  });

  it("April: the baby takes down three pieces of advice and shrinks a fourth", () => {
    expect(amounts(told[1]!)).toEqual([
      ["card_extra", "holds_new_amount", 780, 70],
      ["baby_fund", "new", null, 1140],
      ["buffer_3m", "no_longer_holds", 320, null],
      ["buffer_6m", "new", null, 0],
      ["house", "no_longer_holds", 210, null],
      ["trip", "no_longer_holds", 1800, null],
      ["flex_cap", "holds", 900, 900],
      ["childcare_slot", "new", null, 1150],
    ]);
  });

  it("April: names the fact behind each verdict, strongest first", () => {
    expect(causes(told[1]!)).toEqual({
      card_extra: ["baby_costs", "maya_leave", "groceries_actual"],
      baby_fund: ["baby_costs"],
      buffer_3m: ["baby"],
      buffer_6m: ["baby"],
      house: ["baby_costs"],
      trip: ["baby_costs"],
      flex_cap: [],
      childcare_slot: ["childcare"],
    });
  });

  it("October: the contract ends, the refused refinancing comes back", () => {
    expect(amounts(told[2]!)).toEqual([
      ["card_extra", "no_longer_holds", 70, null],
      ["baby_fund", "done", 1140, null],
      ["buffer_6m", "holds", 0, 0],
      ["flex_cap", "no_longer_holds", 900, null],
      ["flex_cut", "new", null, 450],
      ["childcare_slot", "no_longer_holds", 1150, null],
      ["childcare_delay", "new", null, 1150],
      ["car_refi", "reopened", 205, 205],
    ]);
  });

  it("October: every change except the finished baby fund comes from Daniel's contract", () => {
    const { baby_fund, buffer_6m, ...rest } = causes(told[2]!);
    expect(baby_fund).toEqual(["baby_paid"]);
    expect(buffer_6m).toEqual([]);
    expect(Object.values(rest)).toEqual(Array(6).fill(["daniel_contract_ends"]));
  });

  it("shows the measured value before and after", () => {
    expect(told[2]!.find((v) => v.kind === "flex_cap")).toMatchObject({ metric: "steady_surplus", value_before: 69, value_after: -1431 });
    expect(told[1]!.find((v) => v.kind === "buffer_3m")).toMatchObject({ metric: "dependents", value_before: 0, value_after: 1 });
  });
});

describe("why", () => {
  it("October refinancing: the broken refusal, the fact behind it and who shared it", async () => {
    const card = (await why(db, "car_refi", 3))!;
    expect(card).toMatchObject({
      title: "Refinance the car loan", verdict: "reopened", metric: "steady_surplus", value_before: 69, value_after: -1431,
      refusal: { reason: "We don't want a longer debt.", decided_by: "Maya and Daniel", session: 1 },
    });
    expect(card.causes).toEqual([expect.objectContaining({ wording: "My contract ends on 31 October.", shared_by: "Daniel", happened_on: "2027-10-05" })]);
    expect(card.premises).toContainEqual({ role: "refusal", group: 1, metric: "steady_surplus", op: ">=", threshold: 0, before: 69, after: -1431, held: true, holds: false });
  });

  it("every October verdict that names a value lists the facts behind it", async () => {
    for (const v of told[2]!.filter((x) => x.metric)) expect((await why(db, v.kind, 3))!.facts.length, v.kind).toBeGreaterThan(0);
  });

  it("is null for advice that session said nothing about", async () => {
    expect(await why(db, "trip", 3)).toBeNull();
  });
});

describe("repeats and what-ifs", () => {
  it("the same event and the same review twice change nothing", async () => {
    const before = await rowCounts();
    expect(await applyEvent(db, october)).toBe(false);
    expect(await review(db, october.date, 3)).toEqual(told[2]);
    expect(await rowCounts()).toEqual(before);
  });

  it("refuses new facts for a session that is already reviewed", async () => {
    await expect(applyEvent(db, { ...april, id: "late", facts: [] })).rejects.toThrow(/already reviewed/);
  });

  it("a what-if answers without writing", async () => {
    const before = await rowCounts();
    const verdicts = await whatIf(db, october.date, 3, toOverlay([{
      id: "new_job", kind: "income", person: "Daniel", value: 3000, startsOn: "2027-11-01",
      supersedes: "daniel_contract_ends", sharedBy: "Daniel", wording: "What if I find a job at $3,000 from November?",
    }]));
    const byKind = Object.fromEntries(verdicts.map((v) => [v.kind, v.verdict]));
    expect(byKind).toMatchObject({ flex_cut: "no_longer_holds", childcare_delay: "no_longer_holds", flex_cap: "new", childcare_slot: "new" });
    expect(await rowCounts()).toEqual(before);
  });

  it("time passing without news changes no verdict", async () => {
    const quiet = await openDb();
    await applyEvent(quiet, january);
    await review(quiet, january.date, 1);
    await applyEvent(quiet, { id: "nothing", session: 2, date: "2027-01-20", title: "Nothing new", facts: [] });
    const verdicts = await review(quiet, "2027-01-20", 2);
    expect(verdicts.map((v) => v.verdict)).toEqual(Array(6).fill("holds"));
    await quiet.close();
  });
});
