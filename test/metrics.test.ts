import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Db, openDb } from "../src/engine/db.ts";
import { adviceEffect, applyEvent, metrics, toOverlay } from "../src/engine/engine.ts";
import { SESSIONS } from "../src/story/sessions.ts";

let db: Db;
beforeAll(async () => {
  db = await openDb();
  for (const event of SESSIONS) await applyEvent(db, event);
});
afterAll(() => db.close());

const at = (session: number, overlay?: unknown[]) => metrics(db, SESSIONS[session - 1]!.date, session, overlay);

describe("what the household can afford", () => {
  it("January: $1,310 is free each month and the buffer covers 1.38 months", async () => {
    expect(await at(1)).toMatchObject({
      surplus: 1310, steady_surplus: 1310, dated_need_monthly: 0, room_after_dated: 1310,
      buffer_months: 1.38, buffer_target_3m: 13470, dependents: 0, earners: 2, adult_at_home: 0,
      months_until_empty: null, card_apr: 23.9, card_balance: 4800,
    });
  });

  it("April: the baby needs $1,140 a month and leaves $79", async () => {
    expect(await at(2)).toMatchObject({
      surplus: 1219, dated_need_monthly: 1140, room_after_dated: 79, steady_surplus: 69,
      dependents: 1, earners: 2, adult_at_home: 0, childcare_planned: 1, buffer_target_6m: 34386,
      months_until_empty: null,
    });
  });

  it("October: on the old plan the money runs out in month 6", async () => {
    expect(await at(3)).toMatchObject({
      surplus: -1841, steady_surplus: -1431, months_until_empty: 6, earners: 1, adult_at_home: 1,
      dated_left: 0, dated_need_monthly: 0,
    });
  });

  it.each([
    [["childcare_delay"], -281, 23],
    [["childcare_delay", "flex_cut"], 169, null],
    [["childcare_delay", "flex_cut", "car_refi"], 274, null],
  ])("October with %j: %i a month", async (kinds, steady, month) => {
    const effect = await adviceEffect(db, SESSIONS[2]!.date, 3, kinds);
    expect(await at(3, effect)).toMatchObject({ steady_surplus: steady, months_until_empty: month });
  });

  it("looks at each session with only what was known then", async () => {
    expect((await at(1)).surplus).toBe(1310);
    expect((await metrics(db, SESSIONS[1]!.date, 1)).surplus).toBe(1310);
  });
});

describe("incomplete or awkward facts", () => {
  it("an outdated statement makes the value unknown instead of reusing it", async () => {
    expect((await metrics(db, "2028-05-02", 3)).card_balance).toBeNull();
  });

  it("an unknown income makes the surplus unknown, not smaller", async () => {
    const overlay = toOverlay([{ id: "x", kind: "income", person: "Daniel", value: null, supersedes: "daniel_contract_ends", sharedBy: "Daniel", wording: "Not sure yet." }]);
    expect((await at(3, overlay)).surplus).toBeNull();
  });

  it("a month with only part of a salary counts as a month without it", async () => {
    const overlay = toOverlay([{ id: "x", kind: "income", person: "Daniel", value: 2800, endsOn: "2027-02-15", supersedes: "daniel_income", sharedBy: "Daniel", wording: "I stop mid-February." }]);
    expect((await at(1, overlay)).surplus).toBe(1310 - 2800);
  });

  it.each([
    ["the old pay runs until the new one starts", { id: "x", kind: "income", person: "Maya", value: 2700, startsOn: "2027-05-01", supersedes: "maya_salary" }, 1310, 1310 - 1200],
    ["also when the new pay starts mid-month", { id: "x", kind: "income", person: "Maya", value: 2700, startsOn: "2027-05-15", supersedes: "maya_salary" }, 1310, 1310 - 1200],
    ["a cost is replaced from its first month, never paid twice", { id: "x", kind: "essential", label: "rent", value: 2300, startsOn: "2027-02-15", supersedes: "rent" }, 1310 - 350, 1310 - 350],
  ] as const)("%s", async (_, fact, next, later) => {
    expect(await at(1, toOverlay([{ ...fact, sharedBy: "Maya", wording: "From then on." }]))).toMatchObject({ surplus: next, steady_surplus: later });
  });

  it("a later start replaces one that has not happened yet, and does not run beside it", async () => {
    const moved = { id: "x", kind: "essential", label: "childcare", value: 1150, startsOn: "2028-02-01", supersedes: "childcare", sharedBy: "Maya", wording: "Childcare starts in February." } as const;
    const m = await at(2, toOverlay([moved]));
    expect(m).toMatchObject({ steady_surplus: 69, childcare_cost: 1150 });
    // December and January are ordinary months again, so nothing more has to be saved for them
    expect(m.dated_left).toBe((await at(2)).dated_left);
  });

  it("a dated cost that is due but not confirmed as paid is unknown", async () => {
    expect((await metrics(db, "2027-10-05", 2)).dated_left).toBeNull();
  });

  it("survives a household with nothing in it", async () => {
    const empty = await openDb();
    const m = await metrics(empty, "2027-01-10", 1);
    expect(m).toMatchObject({ surplus: 0, buffer_months: null, dependents: 0 });
    await empty.close();
  });
});

describe("the story's statements follow from the plan", () => {
  const card = (balance: number, payment: number, months: number) => {
    for (let i = 0; i < months; i++) balance = balance * (1 + 0.239 / 12) - payment;
    return balance;
  };
  it("card, buffer, house and baby fund land where the advice would take them", () => {
    expect(Math.round(card(4800, 140 + 780, 3))).toBe(2277);
    expect(6200 + 3 * (320 - 91)).toBe(6887);
    expect(3 * 210).toBe(630);
    expect(Math.round(card(card(2277, 140 + 70, 4), 140, 2))).toBe(1380);
    expect(4 * 1140 - 3500 - 2 * 341).toBe(378);
  });
});
