import type { FamilyDecision, LifeEvent } from "../engine/types.ts";

/**
 * A synthetic household. Maya and Daniel do not exist; every number here is invented.
 * Only sentences a person approved for sharing appear in this file.
 */
const JANUARY: LifeEvent = {
  id: "jan-first-plan",
  session: 1,
  date: "2027-01-10",
  title: "First plan",
  facts: [
    { id: "maya", kind: "adult", person: "Maya", sharedBy: "Maya", wording: "Maya is an adult in this household." },
    { id: "daniel", kind: "adult", person: "Daniel", sharedBy: "Daniel", wording: "Daniel is an adult in this household." },
    { id: "maya_salary", kind: "income", person: "Maya", value: 3900, sharedBy: "Maya", wording: "I bring home $3,900 a month." },
    { id: "daniel_income", kind: "income", person: "Daniel", value: 2800, sharedBy: "Daniel", wording: "Plan on $2,800 a month from me." },
    { id: "maya_commitment", kind: "commitment", person: "Maya", value: 200, sharedBy: "Maya", wording: "$200 a month of mine is already spoken for." },
    { id: "rent", kind: "essential", label: "rent", value: 1950, sharedBy: "statement", wording: "Rent is $1,950 a month." },
    { id: "groceries", kind: "essential", label: "groceries", value: 780, sharedBy: "statement", wording: "Groceries are planned at $780 a month." },
    { id: "utilities", kind: "essential", label: "utilities", value: 260, sharedBy: "statement", wording: "Utilities are $260 a month." },
    { id: "transport", kind: "essential", label: "transport", value: 420, sharedBy: "statement", wording: "Transport is $420 a month." },
    { id: "insurance", kind: "essential", label: "insurance", value: 310, sharedBy: "statement", wording: "Insurance is $310 a month." },
    { id: "phone", kind: "essential", label: "phone", value: 120, sharedBy: "statement", wording: "Phones and internet are $120 a month." },
    { id: "flexible", kind: "flexible", value: 900, sharedBy: "Maya", wording: "We spend about $900 a month on everything else." },
    { id: "card_apr", kind: "debt_apr", label: "card", value: 23.9, sharedBy: "statement", wording: "The credit card charges 23.9% a year." },
    { id: "card_min", kind: "debt_min", label: "card", value: 140, sharedBy: "statement", wording: "The card's minimum payment is $140 a month." },
    { id: "card_jan", kind: "debt_balance", label: "card", value: 4800, staleAfter: "2027-07-31", sharedBy: "statement", wording: "The card balance is $4,800." },
    { id: "car_apr", kind: "debt_apr", label: "car", value: 6.4, sharedBy: "statement", wording: "The car loan charges 6.4% a year." },
    { id: "car_min", kind: "debt_min", label: "car", value: 310, sharedBy: "statement", wording: "The car loan is $310 a month." },
    { id: "car_jan", kind: "debt_balance", label: "car", value: 9600, staleAfter: "2027-07-31", sharedBy: "statement", wording: "The car loan balance is $9,600." },
    { id: "car_quote", kind: "quote", label: "car", value: 205, sharedBy: "statement", wording: "A lender would refinance the car at $205 a month over a longer term." },
    { id: "buffer_jan", kind: "balance", label: "buffer", value: 6200, staleAfter: "2027-07-31", sharedBy: "statement", wording: "The emergency buffer holds $6,200." },
    { id: "house_jan", kind: "balance", label: "house", value: 0, staleAfter: "2027-07-31", sharedBy: "statement", wording: "The house fund is empty." },
    { id: "house_goal", kind: "goal", label: "house", value: 40000, sharedBy: "Daniel", wording: "We want $40,000 for a house deposit." },
    { id: "trip_goal", kind: "goal", label: "trip", value: 1800, startsOn: "2027-08-01", sharedBy: "Maya", wording: "We want an $1,800 trip in August." },
  ],
};

const APRIL: LifeEvent = {
  id: "apr-baby",
  session: 2,
  date: "2027-04-12",
  title: "A baby is due in September",
  facts: [
    { id: "groceries_actual", kind: "essential", label: "groceries", value: 871, supersedes: "groceries", sharedBy: "learning", wording: "Groceries really run $871 a month, 12% over plan." },
    { id: "card_apr_statement", kind: "debt_balance", label: "card", value: 2277, supersedes: "card_jan", staleAfter: "2027-10-31", sharedBy: "statement", wording: "The card balance is $2,277." },
    { id: "car_apr_statement", kind: "debt_balance", label: "car", value: 8819, supersedes: "car_jan", staleAfter: "2027-10-31", sharedBy: "statement", wording: "The car loan balance is $8,819." },
    { id: "buffer_apr", kind: "balance", label: "buffer", value: 6887, supersedes: "buffer_jan", staleAfter: "2027-10-31", sharedBy: "statement", wording: "The emergency buffer holds $6,887." },
    { id: "house_apr", kind: "balance", label: "house", value: 630, supersedes: "house_jan", staleAfter: "2027-10-31", sharedBy: "statement", wording: "The house fund holds $630." },
    { id: "baby", kind: "child", startsOn: "2027-09-01", sharedBy: "Maya", wording: "We are expecting a baby in September." },
    { id: "baby_costs", kind: "one_off", label: "baby", value: 3500, startsOn: "2027-09-01", sharedBy: "Maya", wording: "We need $3,500 for the birth and first things by September." },
    { id: "maya_leave", kind: "leave", person: "Maya", value: 60, startsOn: "2027-09-01", endsOn: "2027-11-30", sharedBy: "Maya", wording: "I will be on leave September to November at 60% pay." },
    { id: "childcare", kind: "essential", label: "childcare", value: 1150, startsOn: "2027-12-01", sharedBy: "Maya", wording: "Childcare will cost $1,150 a month from December." },
  ],
};

const OCTOBER: LifeEvent = {
  id: "oct-contract",
  session: 3,
  date: "2027-10-05",
  title: "Daniel's contract ends",
  facts: [
    { id: "daniel_contract_ends", kind: "income", person: "Daniel", value: 2800, endsOn: "2027-10-31", supersedes: "daniel_income", sharedBy: "Daniel", wording: "My contract ends on 31 October." },
    { id: "daniel_benefit", kind: "benefit", person: "Daniel", value: 1300, startsOn: "2027-11-01", sharedBy: "Daniel", wording: "From November I get $1,300 a month in benefits." },
    { id: "baby_paid", kind: "paid", label: "baby", value: 3500, sharedBy: "statement", wording: "The $3,500 baby costs were paid in September." },
    { id: "baby_pot_oct", kind: "balance", label: "baby", value: 378, staleAfter: "2028-04-30", sharedBy: "statement", wording: "The baby fund has $378 left." },
    { id: "card_oct", kind: "debt_balance", label: "card", value: 1380, supersedes: "card_apr_statement", staleAfter: "2028-04-30", sharedBy: "statement", wording: "The card balance is $1,380." },
    { id: "car_oct", kind: "debt_balance", label: "car", value: 7220, supersedes: "car_apr_statement", staleAfter: "2028-04-30", sharedBy: "statement", wording: "The car loan balance is $7,220." },
    { id: "buffer_oct", kind: "balance", label: "buffer", value: 6887, supersedes: "buffer_apr", staleAfter: "2028-04-30", sharedBy: "statement", wording: "The emergency buffer holds $6,887." },
    { id: "house_oct", kind: "balance", label: "house", value: 630, supersedes: "house_apr", staleAfter: "2028-04-30", sharedBy: "statement", wording: "The house fund holds $630." },
  ],
};

export const SESSIONS: LifeEvent[] = [JANUARY, APRIL, OCTOBER];

/** What the family answered in January; everything else it accepted. */
export const DECLINED_REFINANCE: FamilyDecision = {
  kind: "car_refi",
  session: 1,
  choice: "declined",
  reason: "We don't want a longer debt.",
  decidedBy: "Maya and Daniel",
};
