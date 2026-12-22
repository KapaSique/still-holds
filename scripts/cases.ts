import type { Fact, LifeEvent } from "../src/engine/types.ts";
import { SESSIONS } from "../src/story/sessions.ts";

/** Things that could have happened to the same invented family after January instead of the story. */
const other = (title: string, date: string, facts: Omit<Fact, "sharedBy" | "wording">[]): LifeEvent => ({
  id: title, title, date, session: 2, facts: facts.map((f) => ({ sharedBy: "statement", wording: title, ...f })),
});

const [january, april, october] = SESSIONS as [LifeEvent, LifeEvent, LifeEvent];

/** Each case is a list of check-ins. After January the family declines `car_refi` and follows the rest. */
export const CASES: Record<string, LifeEvent[]> = {
  story: [january, april, october],
  "pay cut": [january, other("Maya's pay is cut", "2027-03-08", [{ id: "maya_cut", kind: "income", person: "Maya", value: 2700, startsOn: "2027-05-01", supersedes: "maya_salary" }])],
  "cheap card": [january, other("The card moves to a low rate", "2027-02-15", [
    { id: "card_low", kind: "debt_apr", label: "card", value: 7.9, supersedes: "card_apr" },
    { id: "phone_down", kind: "essential", label: "phone", value: 85, supersedes: "phone" },
  ])],
  "rent up": [january, other("Rent goes up", "2027-05-20", [
    { id: "rent_up", kind: "essential", label: "rent", value: 2300, startsOn: "2027-07-01", supersedes: "rent" },
    { id: "card_may", kind: "debt_balance", label: "card", value: 400, staleAfter: "2027-12-31", supersedes: "card_jan" },
  ])],
  "statements too old": [january, other("Nothing was updated", "2027-08-20", [{ id: "transport_aug", kind: "essential", label: "transport", value: 455, supersedes: "transport" }])],
  "twins in june": [january, other("Twins", "2027-02-03", [
    { id: "twin_a", kind: "child", startsOn: "2027-06-10" },
    { id: "twin_b", kind: "child", startsOn: "2027-06-10" },
    { id: "twin_costs", kind: "one_off", label: "baby", value: 5200, startsOn: "2027-06-01" },
    { id: "daniel_leave", kind: "leave", person: "Daniel", value: 50, startsOn: "2027-06-10", endsOn: "2027-08-15" },
  ])],
  "one income": [january, other("Daniel stops working", "2027-04-02", [
    { id: "daniel_stops", kind: "income", person: "Daniel", value: 2800, endsOn: "2027-05-14", supersedes: "daniel_income" },
    { id: "buffer_big", kind: "balance", label: "buffer", value: 28000, staleAfter: "2027-10-31", supersedes: "buffer_jan" },
  ])],
};
