# How a verdict is worked out

Synthetic data. Demonstration only. Not financial advice.

Every number and every verdict comes from one file, [`src/engine/schema.sql`](../src/engine/schema.sql). This page says the same thing in words, so that you can check a verdict with a pencil. No language model takes part in any of it.

## Facts

A fact is one approved sentence plus what it records: a kind, an amount, sometimes a start and an end date, and the check-in at which the family learned it.

- Facts are never edited. A newer fact may **replace** an older one; then only the newer one counts.
- One exception: "from May I earn less", said in March, leaves April alone. Income, a leave or a cost that is already running keeps running until its replacement starts. If the change comes in the middle of a month, that month belongs to the old income, or to the new cost; of two leaves that touch one month, the lower percentage counts. A fact that had not started yet is simply moved.
- A replacement that ends brings nothing back: after "from May to July I earn $2,700" there is no income in August until somebody shares one. The card says so before it is approved.
- A balance from a statement has a "stale after" date. After that date its value is **unknown**. So is an amount, a percentage or a deadline nobody has stated. Unknown is never treated as zero: whatever is calculated from it is unknown too.
- A leave carries a percentage: the share of the person's income that keeps coming.

## What is measured

**One month's money** is income and benefits, minus essentials, flexible spending, personal commitments and minimum debt payments.

- Income and benefits count only in months they cover completely. A cost counts in every month it touches.
- In every month that a leave touches, that person's income counts at the leave's percentage.

| Measure | Meaning |
|---|---|
| Next month | One month's money in the calendar month after the check-in. |
| Later months | One month's money in the first month after every change to income, benefits, leave or costs that is already known: each of their start dates has been reached by the first of that month, and each of their end dates is in an earlier month. Never earlier than next month. |
| Dated need | For a one-off cost with a deadline: the earliest one that is not paid yet, if there are several. Payments and a fund belong to a cost by its label, and payments go to the earliest cost first. Take what is still to pay, subtract what its own fund already holds, and add the shortfall of every month from the deadline's month up to, not including, the "later months" month in which money runs short. Divide by the months between next month and the deadline's month (May to September is 4), at least 1, and round **up** to $10. It is $0 when there is no such cost or it is paid, and unknown when the deadline has passed and nobody confirmed the payment. |
| Room | Next month minus the dated need. |
| Savings run out within | All balances together, moved month by month: the number of the first month, next month being 1, that would leave them below zero. |
| Buffer in months | The emergency buffer divided by the essentials, commitments and minimum payments of one later month. |
| Children | Children the family has told the plan about, expected ones too. |
| Earners | Adults who have an income in the "later months" month. A benefit is not an income. |
| Adults at home | Adults minus earners. |

## What each piece of advice rests on

| Advice | Holds while | Done when | Amount |
|---|---|---|---|
| `card_extra` Pay extra on the credit card | later months ≥ $0 and card rate ≥ 10% | card balance under $1 | No dated need: 60% of next month. With a dated need: all of the room. Never more than the card balance. |
| `baby_fund` Save for the baby's first costs | there is a dated cost with something left to save | nothing is left to save | the dated need |
| `buffer_3m` Build a 3-month buffer | no children and two earners | buffer ≥ 3 months | 25% of next month; $0 while there is a dated need |
| `buffer_6m` Build a 6-month buffer | a child, or exactly one earner | buffer ≥ 6 months | the same |
| `house` Put money toward the house | dated need is $0 and later months ≥ $0 | the house goal is reached | what is left of next month after the card and buffer amounts, never more than the house still needs |
| `trip` Take the summer trip | dated need is $0, later months ≥ $0, the trip is still ahead | – | its cost |
| `flex_cap` Keep flexible spending where it is | later months ≥ $0 | – | flexible spending |
| `flex_cut` Halve flexible spending | later months < $0 | – | half of flexible spending |
| `childcare_slot` Start childcare when leave ends | childcare is planned and no adult is at home | – | its cost |
| `childcare_delay` Postpone childcare | childcare is planned and an adult is at home | – | its cost |
| `car_refi` Refinance the car loan | the new payment is lower than today's | – | the new payment |

Every share of next month or of the room, the house's included, is rounded **down** to $10 and never goes below $0. The card and buffer shares count only while that advice holds and is not done. A share the family declined still counts here: that money stays free and is not passed on to the house. An amount that depends on something unknown is unknown. When several conditions must hold, one that is false decides, even if another is unknown.

## The verdict

Advice the family follows is judged in this order:

1. **Done**: its goal is reached.
2. **Needs an answer**: its reason, its goal or its amount depends on something unknown. No amount is shown; the last known one is remembered.
3. **No longer holds**: its reason broke.
4. **Holds, new amount**: the amount moved by $10 or more.
5. **Holds**: everything else.

Advice that is not being followed appears as **new** when its reason holds and its goal is known not to be reached. If its reason holds but its goal or amount depends on something unknown, it **needs an answer** first. Advice that was done or stopped holding is no longer followed, and may come back as new later.

Advice the family **declined** stays silent. For one of them, the car loan, the refusal has a ground of its own: "later months ≥ $0". When that ground breaks and the advice makes sense, it comes back as **open again**, with the family's own reason next to it. The other ten have no such ground today, so a "no" to them is final.

Accepting advice changes no fact. If it did, advice that repaired a problem would remove its own reason at the next check-in.

## Which fact changed it

The facts learned since the last check-in are taken away one at a time, and the advice is judged again. Taking a fact away brings back the one it replaced. A fact is named when the result without it is different:

- done: the goal would not be known to be reached;
- needs an answer: nothing would be unknown;
- no longer holds: the reason would hold;
- holds, new amount: the amount would be closer to the old one;
- new: the reason would not hold;
- open again: the ground of the refusal would hold.

When no single fact does it, all of the new facts are named.
