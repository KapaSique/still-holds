import { afterEach, describe, expect, it } from "vitest";
import { type Db, openDb } from "../src/engine/db.ts";
import { adviceEffect, applyEvent, decide, metrics, review } from "../src/engine/engine.ts";
import type { Fact, Verdict } from "../src/engine/types.ts";
import { SESSIONS } from "../src/story/sessions.ts";

const january = SESSIONS[0]!;
let db: Db;
afterEach(() => db.close());

/** Runs January, then one later session with the given facts, and returns its verdicts by kind. */
async function after(facts: Partial<Fact>[], date = "2027-02-10", first: Partial<Fact>[] = []) {
  db = await openDb();
  const overrides = new Map(first.map((f) => [f.id, f]));
  await applyEvent(db, { ...january, facts: january.facts.map((f) => ({ ...f, ...overrides.get(f.id) })) });
  await review(db, january.date, 1);
  await applyEvent(db, {
    id: "later", session: 2, date, title: "Later",
    facts: facts.map((f) => ({ sharedBy: "Maya", wording: "test", ...f }) as Fact),
  });
  return Object.fromEntries((await review(db, date, 2)).map((v) => [v.kind, v])) as Record<string, Verdict>;
}

describe("each verdict and its edge", () => {
  it.each([
    [10, "holds"],
    [9.9, "no_longer_holds"],
  ])("card at %d%% a year: %s", async (value, verdict) => {
    const v = await after([{ id: "apr2", kind: "debt_apr", label: "card", value, supersedes: "card_apr" }]);
    expect(v.card_extra!.verdict).toBe(verdict);
  });

  it.each([
    // January leaves 1310 free, so 60% is 786, shown as 780
    [2799, 780, "holds"],
    [2783, 770, "holds_new_amount"],
  ])("Daniel's share at $%d gives $%d for the card: %s", async (value, amount, verdict) => {
    const v = await after([{ id: "d2", kind: "income", person: "Daniel", value, supersedes: "daniel_income" }]);
    expect(v.card_extra).toMatchObject({ verdict, amount_after: amount });
  });

  it("a cleared card is done, and its share moves on", async () => {
    const v = await after([{ id: "card2", kind: "debt_balance", label: "card", value: 0, supersedes: "card_jan" }]);
    expect(v.card_extra).toMatchObject({ verdict: "done", metric: "card_balance", cause_fact_ids: ["card2"] });
    expect(v.house).toMatchObject({ verdict: "holds_new_amount", amount_before: 210, amount_after: 990 });
  });

  it("advice that is done does not come back as new", async () => {
    await after([{ id: "card2", kind: "debt_balance", label: "card", value: 0, supersedes: "card_jan" }]);
    await applyEvent(db, { id: "quiet", session: 3, date: "2027-03-10", title: "Quiet", facts: [] });
    expect((await review(db, "2027-03-10", 3)).map((v) => v.kind)).not.toContain("card_extra");
  });

  it("one earner needs a bigger buffer even without children", async () => {
    const v = await after([{ id: "d2", kind: "income", person: "Daniel", value: 2800, endsOn: "2027-01-31", supersedes: "daniel_income" }]);
    expect(v.buffer_3m).toMatchObject({ verdict: "no_longer_holds", metric: "earners" });
    expect(v.buffer_6m).toMatchObject({ verdict: "new", metric: "earners" });
  });

  it("never asks for more than the card still owes", async () => {
    const v = await after([{ id: "card2", kind: "debt_balance", label: "card", value: 55, supersedes: "card_jan" }]);
    expect(v.card_extra!.amount_after).toBe(55);
  });

  it("an outdated statement asks instead of guessing", async () => {
    const v = await after([], "2027-08-02");
    expect(v.card_extra).toMatchObject({ verdict: "needs_answer", metric: "card_balance", cause_fact_ids: [] });
  });

  it("an amount that depends on an outdated statement is unknown too", async () => {
    const v = await after([], "2027-08-02");
    for (const kind of ["card_extra", "house"]) expect(v[kind], kind).toMatchObject({ verdict: "needs_answer", amount_after: null });
  });

  it("without a known income no share of it has an amount", async () => {
    const v = await after([], "2027-02-10", [{ id: "daniel_income", staleAfter: "2027-02-01" }]);
    for (const kind of ["card_extra", "buffer_3m", "house"]) expect(v[kind], kind).toMatchObject({ verdict: "needs_answer", amount_after: null });
    expect(v.trip!.verdict).toBe("needs_answer");
  });

  it("money is not moved on from a debt whose rate is unknown", async () => {
    const v = await after([], "2027-02-10", [{ id: "card_apr", staleAfter: "2027-02-01" }]);
    expect(v.card_extra!.verdict).toBe("needs_answer");
    expect(v.house).toMatchObject({ verdict: "needs_answer", amount_after: null });
  });

  it("asks before sharing out money that an unconfirmed payment may have taken", async () => {
    const v = await after([], "2027-08-02", [{ id: "card_jan", staleAfter: undefined }, { id: "buffer_jan", staleAfter: undefined }, { id: "house_jan", staleAfter: undefined }]);
    expect(v.card_extra!.verdict).toBe("holds");
    await applyEvent(db, { id: "due", session: 3, date: "2027-08-20", title: "Due", facts: [
      { id: "costs", kind: "one_off", label: "baby", value: 3500, startsOn: "2027-08-10", sharedBy: "Maya", wording: "test" },
    ] });
    const due = Object.fromEntries((await review(db, "2027-08-20", 3)).map((x) => [x.kind, x]));
    expect(due.card_extra).toMatchObject({ verdict: "needs_answer", amount_after: null, metric: "dated_need_monthly", cause_fact_ids: ["costs"] });
  });

  it("a quote past its date asks; it does not say that refinancing stopped paying off", async () => {
    db = await openDb();
    await applyEvent(db, { ...january, facts: january.facts.map((f) => (f.id === "car_quote" ? { ...f, staleAfter: "2027-02-28" } : f)) });
    await review(db, january.date, 1);
    await applyEvent(db, { id: "e2", session: 2, date: "2027-03-08", title: "Later", facts: [] });
    expect((await review(db, "2027-03-08", 2)).find((v) => v.kind === "car_refi")).toMatchObject({ verdict: "needs_answer", metric: "car_saving", cause_fact_ids: [] });
  });

  it("childcare whose price became unknown is still planned, and asks for the price", async () => {
    await after([{ id: "cc", kind: "essential", label: "childcare", value: 1150, startsOn: "2027-06-01" }]);
    await applyEvent(db, { id: "e3", session: 3, date: "2027-05-10", title: "Later", facts: [
      { id: "cc2", kind: "essential", label: "childcare", startsOn: "2027-06-01", supersedes: "cc", sharedBy: "Maya", wording: "test" },
    ] });
    expect((await review(db, "2027-05-10", 3)).find((v) => v.kind === "childcare_slot")).toMatchObject({ verdict: "needs_answer", metric: "childcare_cost", cause_fact_ids: ["cc2"] });
  });

  it("the house gets no amount while nobody knows whether the buffer is full", async () => {
    const lasting = ["card_jan", "house_jan", "car_jan"].map((id) => ({ id, staleAfter: "2027-12-31" }));
    const v = await after([], "2027-03-08", [...lasting, { id: "buffer_jan", staleAfter: "2027-02-28" }]);
    expect(v.card_extra!.verdict).toBe("holds");
    for (const kind of ["buffer_3m", "house"]) expect(v[kind], kind).toMatchObject({ verdict: "needs_answer", amount_after: null });
  });

  it("new advice whose amount is unknown asks, and becomes new once it is known", async () => {
    const v = await after([
      { id: "child", kind: "child", startsOn: "2027-09-10" },
      { id: "costs", kind: "one_off", label: "baby", startsOn: "2027-09-01" },
    ]);
    expect(v.buffer_3m!.verdict).toBe("no_longer_holds");
    expect(v.buffer_6m).toMatchObject({ verdict: "needs_answer", amount_before: null, amount_after: null, metric: "dated_need_monthly", cause_fact_ids: ["costs"] });
    await applyEvent(db, { id: "e3", session: 3, date: "2027-02-20", title: "Later", facts: [
      { id: "costs2", kind: "one_off", label: "baby", value: 3500, startsOn: "2027-09-01", supersedes: "costs", sharedBy: "Maya", wording: "test" },
    ] });
    expect((await review(db, "2027-02-20", 3)).find((x) => x.kind === "buffer_6m")).toMatchObject({ verdict: "new", amount_after: 0 });
  });

  it("halving flexible spending halves all of it, however many facts it is made of", async () => {
    await after([{ id: "fun", kind: "flexible", label: "fun", value: 300 }]);
    const [before, then] = [await metrics(db, "2027-02-10", 2), await metrics(db, "2027-02-10", 2, await adviceEffect(db, "2027-02-10", 2, ["flex_cut"]))];
    expect(then.flexible).toBe(before.flexible! / 2);
    expect(then.steady_surplus).toBe(before.steady_surplus! + before.flexible! / 2);
  });

  it("no free money pauses advice at $0, never below", async () => {
    const v = await after([{ id: "d2", kind: "income", person: "Daniel", value: 2800 - 1310, supersedes: "daniel_income" }]);
    for (const kind of ["card_extra", "buffer_3m", "house"]) expect(v[kind]).toMatchObject({ verdict: "holds_new_amount", amount_after: 0 });
  });

  it("a shortfall removes advice that needs free money and never shows a negative amount", async () => {
    const v = await after([{ id: "d2", kind: "income", person: "Daniel", value: 0, supersedes: "daniel_income" }]);
    expect(v.card_extra!.verdict).toBe("no_longer_holds");
    expect(v.flex_cut!.verdict).toBe("new");
    for (const verdict of Object.values(v)) expect(verdict.amount_after ?? 0).toBeGreaterThanOrEqual(0);
  });

  it("two facts that only matter together are both shown", async () => {
    const v = await after([
      { id: "cut_a", kind: "income", person: "Maya", value: 2900, supersedes: "maya_salary" },
      { id: "cut_b", kind: "income", person: "Daniel", value: 1500, supersedes: "daniel_income" },
      { id: "rent2", kind: "essential", label: "rent", value: 3400, supersedes: "rent" },
    ]);
    expect(v.flex_cap).toMatchObject({ verdict: "no_longer_holds", cause_fact_ids: ["cut_a", "cut_b", "rent2"] });
  });

  it("advice the family refused stays silent until the reason for refusing breaks", async () => {
    db = await openDb();
    await applyEvent(db, january);
    await review(db, january.date, 1);
    await decide(db, { kind: "car_refi", session: 1, choice: "declined", reason: "No longer debt.", decidedBy: "Maya" });
    const later = async (session: number, date: string, value: number, supersedes: string) => {
      const fact = { id: `d${session}`, kind: "income", person: "Daniel", value, supersedes, sharedBy: "Daniel", wording: "test" } as Fact;
      await applyEvent(db, { id: `e${session}`, session, date, title: "Later", facts: [fact] });
      return (await review(db, date, session)).find((v) => v.kind === "car_refi")?.verdict;
    };
    expect(await later(2, "2027-02-10", 2000, "daniel_income")).toBeUndefined();
    expect(await later(3, "2027-03-10", 1000, "d2")).toBe("reopened");
  });

  it("cannot decline advice that was never given", async () => {
    db = await openDb();
    await expect(decide(db, { kind: "car_refi", session: 1, choice: "declined", reason: "x", decidedBy: "Maya" })).rejects.toThrow(/no open advice/);
  });
});
