import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Db, openDb } from "../src/engine/db.ts";
import { adviceEffect, applyEvent, metrics, toOverlay } from "../src/engine/engine.ts";
import type { Fact } from "../src/engine/types.ts";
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

  // April's facts, with one of them unknown or odd. Shared by a test person, so nothing here is the story.
  const april = (...facts: Partial<Fact>[]) => at(2, toOverlay(facts.map((f) => ({ sharedBy: "Maya", wording: "test", ...f }) as Fact)));

  it("a cost with a deadline and no amount, or no date, is a need nobody can put a number on", async () => {
    const costs = { id: "x", kind: "one_off", label: "baby", value: 3500, startsOn: "2027-09-01", supersedes: "baby_costs" } as const;
    expect(await april(costs)).toMatchObject({ dated_need_monthly: 1140 });
    for (const odd of [{ value: undefined }, { startsOn: undefined }]) {
      expect(await april({ ...costs, ...odd }), JSON.stringify(odd)).toMatchObject({ dated_left: null, dated_need_monthly: null, room_after_dated: null });
    }
  });

  it("a fund that went out of date is unknown, not empty", async () => {
    const m = await april({ id: "pot", kind: "balance", label: "baby", value: undefined });
    expect(m).toMatchObject({ dated_left: null, dated_need_monthly: null });
  });

  it("an unknown cost during the leave makes the need unknown, not smaller", async () => {
    const m = await april({ id: "med", kind: "essential", label: "medical", value: undefined, startsOn: "2027-09-01", endsOn: "2027-11-30" });
    expect(m).toMatchObject({ surplus: 1219, dated_left: null, dated_need_monthly: null });
  });

  it("an unknown leave percentage makes that month unknown, not full pay", async () => {
    const m = await april({ id: "off", kind: "leave", person: "Daniel", value: undefined, startsOn: "2027-05-01", endsOn: "2027-05-31" });
    expect(m.surplus).toBeNull();
  });

  it("an unknown month hides when the savings run out, unless they run out before it", async () => {
    const unknown = (startsOn: string, endsOn: string) => ({ id: "med", kind: "essential", label: "medical", value: undefined, startsOn, endsOn }) as const;
    const october = (fact: Partial<Fact>) => at(3, toOverlay([{ sharedBy: "Maya", wording: "test", ...fact } as Fact]));
    expect((await october(unknown("2028-02-01", "2028-02-28"))).months_until_empty).toBeNull();
    expect((await october(unknown("2028-10-01", "2028-10-31"))).months_until_empty).toBe(6);
  });

  it("one unknown part makes a sum unknown", async () => {
    expect((await at(1, toOverlay([{ id: "x", kind: "balance", label: "buffer", value: null, sharedBy: "statement", wording: "test" }]))).buffer_months).toBeNull();
    expect((await at(1, toOverlay([{ id: "x", kind: "flexible", label: "fun", value: null, sharedBy: "Maya", wording: "test" }]))).flexible).toBeNull();
  });

  it("a quote that went out of date is unknown; no quote at all frees nothing", async () => {
    expect((await at(1, toOverlay([{ id: "x", kind: "quote", label: "car", value: null, supersedes: "car_quote", sharedBy: "statement", wording: "test" }]))).car_saving).toBeNull();
    expect((await at(1, [{ id: "car_quote", removed: true }])).car_saving).toBe(0);
  });

  it("a payment counts for the earliest cost first, and the next cost gets its turn", async () => {
    const paid = { id: "p", kind: "paid", label: "baby", value: 3500 } as const;
    expect(await april(paid)).toMatchObject({ dated_goal: 1, dated_left: 0 });
    // January 2028 to 1 March is what the leave no longer touches: only the $1,200 is left, minus nothing saved
    const stroller = { id: "s", kind: "one_off", label: "baby", value: 1200, startsOn: "2028-03-01" } as const;
    expect(await april(paid, stroller)).toMatchObject({ dated_left: 1200, dated_need_monthly: 120 });
    // $1,000 of $3,500 paid: the rest and the leave months are still ahead
    expect((await april({ ...paid, value: 1000 })).dated_left).toBe((await at(2)).dated_left! - 1000);
  });

  it("a leave runs until the one that replaces it starts", async () => {
    const m = await metrics(db, "2027-10-05", 2, toOverlay([{ id: "x", kind: "leave", person: "Maya", value: 30, startsOn: "2027-12-01", endsOn: "2028-02-28", supersedes: "maya_leave", sharedBy: "Maya", wording: "test" }]));
    expect(m.surplus).toBe((await metrics(db, "2027-10-05", 2)).surplus);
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
