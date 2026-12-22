# Still Holds

**When life changes, which of your earlier advice still holds?**

> Synthetic data. Demonstration only. Not financial advice.

A family gets financial advice once and follows it for months. Then a baby is on the way, or a contract ends. Some of that advice is now wrong, some is still right, and nobody tells them which is which.

Still Holds remembers what every piece of advice stood on. When a fact gives way, it shows which advice fell with it, which did not, and whose sentence changed it.

![October: 3 of 5 earlier pieces of advice no longer hold](docs/images/plan.jpg)

Built on [Meko](https://mekodata.ai/) for ContextCon, topic 5: a planner for two adults who share a budget, but not every secret.

## Run it in two minutes

You need Node 22.18 or newer. No keys and no accounts; after `npm install`, no network.

```bash
npm install
```

```bash
npm start
```

Open <http://localhost:4310>, choose **I am Maya**, then **Play all three check-ins for me**. Without keys, Meko is played by an in-memory stand-in, and everything is forgotten when you stop the server.

What to look at, in this order:

1. **What still holds.** Switch between January, April and October. A broken red bar is a reason that gave way.
2. **Why?** on "Start childcare when leave ends". You see the fact that changed it, the SQL behind it and the record kept in Meko.
3. **Private room.** Ask "What is the $200 a month for?". Then open a second window, choose **I am Daniel** and ask the same.
4. **What if.** Press "Daniel's contract is extended by six months".

Prefer to click through it yourself? Choose **Open the first check-in** instead. In the private room, **Use this line** fills in what Maya or Daniel says in the story.

## The story

Maya and Daniel are invented. So is every number.

| Check-in | What the family learns | What happens to the advice |
|---|---|---|
| January | First plan, $1,310 free a month | Six pieces of advice. They refuse one: refinancing the car, "We don't want a longer debt." |
| April | A baby is due in September | The trip, the house fund and the 3-month buffer fall. The card payment shrinks from $780 to $70. The spending limit still holds. |
| October | Daniel's contract ends | 3 of 5 no longer hold, 1 does, 1 is done, 2 are new. The refinancing they refused is **open again**, because the reason for the "no" fell away. |

October in one line: without changes, later months fall $1,431 short and the savings last 6 months. The new advice brings that to $274 left over each month.

## Two adults, two rooms

Maya sends $200 a month to her brother and is not ready to say so. Daniel knows that his contract may not be renewed. Both tell their own assistant. The family plan gets only the sentences they approve, word for word: "$200 a month of mine is already spoken for."

| Maya asks | Daniel asks the same |
|---|---|
| ![Maya's assistant finds what she said about her brother](docs/images/maya-room.jpg) | ![Daniel's assistant: You have not told me anything about that](docs/images/daniel-room.jpg) |

A card also shows what the plan would **record** besides the sentence. If the record says more than the sentence does (a date, an amount, the word "baby"), the card cannot be shared.

## How it uses Meko

```mermaid
flowchart LR
  subgraph A["Maya's Meko account"]
    MA["Maya's assistant"] <--> MP[("Private datapack<br/>talk and memories")]
  end
  subgraph B["Daniel's Meko account"]
    DA["Daniel's assistant"] <--> DP[("Private datapack<br/>talk and memories")]
  end
  subgraph H["Datapack household: Maya owns it, Daniel is a maintainer"]
    F["Shared facts<br/>promoted memories"]
    T["Agents' turns<br/>decision traces"]
    P["Plan versions<br/>artifacts, linked by hash"]
  end
  MA -- "approved sentence only" --> F
  DA -- "approved sentence only" --> F
  F -- "memory id kept on every fact" --> SQL[("Postgres in the app<br/>facts, amounts, verdicts")]
  SQL --> S["Budget, Debt, Savings, Goals<br/>and a Coordinator"]
  S --> T
  S --> P
  T -- "read back in Why?" --> UI["The five screens"]
  P -- "read back in Check-ins" --> UI
```

**The wall between the two adults is Meko's, not ours.** Each adult is a separate Meko account with a private datapack. Our server holds one key per account, and neither key opens the other room. The household datapack gets a new sentence, never a pointer to the private one, because its maintainer can read memories there before they are promoted.

| Part of Meko | What it does here | Code | Seen working on real Meko |
|---|---|---|---|
| Datapacks and members | One private room per adult, one shared household | [`household.ts`](src/household.ts) | Yes: the second account joined, and was refused the first one's private datapack |
| Conversations | Every private message and every agent's review is a turn with `reasoning` and `plan` | [`cloud.ts`](src/meko/cloud.ts) | Yes with `reasoning`; `plan` not yet |
| Memory | Private notes stay unpromoted in the private datapack. An approved sentence is written to `household` and promoted | [`household.ts`](src/household.ts) | Yes: the second account read the promoted fact |
| Learnings | "Groceries really run $871 a month, 12% over plan" waits as a card. It counts once either adult approves it, then becomes shared knowledge | [`household.ts`](src/household.ts) | Promotion, yes. This card, not yet |
| Decision traces | **Why?** reads the specialist's reasoning back from Meko through the reader's own account | [`Why.tsx`](web/Why.tsx) | Yes: both accounts read a trace |
| Artifacts | Each plan version is a JSON file that names the hash of the version before it. The screen reads it back and checks the hash | [`Sessions.tsx`](web/Sessions.tsx) | Not yet |
| Knowledge search | Implemented and covered by the contract test. The app itself lists shared facts instead: a budget needs all of them, not the most similar ones | [`port.ts`](src/meko/port.ts) | Yes: it found the promoted fact |

"Yes" means a separate access check with two real Free accounts on 22 December 2026. **The app itself has so far run only on the stand-in**, and through our cloud adapter against Meko's message format in the tests. There are no figures from real Meko in this README.

**How the context gets better together.** Each approved sentence can replace an earlier one, and the old one is kept. A private message never changes the plan, an approved one can overturn advice from two check-ins ago, and the family's own "no" is remembered with its reason.

**If Meko is down**, the plan still comes out, because the verdicts need only the database. The screen says what is not saved yet, and the next save sends it once.

### Where Postgres is

Every amount and every verdict is computed by Postgres, in one file: [`schema.sql`](src/engine/schema.sql). Today that Postgres runs **inside the app** (PGlite, or any server you name in `DATABASE_URL`). We meant to run it inside the household datapack, on Meko's AMP. AMP is not enabled on our account: the `amp_*` tools are absent and the API answers 404. The link between the two is in place, since each fact row carries the id of its Meko memory. What we have not tested is this SQL on AMP or YugabyteDB.

## Who decides what

| | Decides | Never does |
|---|---|---|
| Postgres | Which advice applies, how much, what fell and which fact did it | |
| The adults | What is shared, in which words, and what they refuse | |
| The four specialists and the Coordinator | How a verdict is explained, each for its own part of the plan | Calculate, or choose advice |
| Claude, optional | The wording, and turning free text into cards | Calculate. A text with a number it was not given is replaced by a template |

The rules in plain words are in [docs/RULES.md](docs/RULES.md). They are short enough to check a verdict with a pencil.

## Measurements

All of these run on the stand-in, without a language model. Repeat them with `npm run measure`.

| Question | Result |
|---|---|
| Are the verdicts right? | 92 of 92 equal an independent calculation: verdict, amounts and the facts blamed, over 7 histories and 15 check-ins |
| Does the number check stop a wrong number? | 246 of 248 texts with one wrong number or month were stopped; 25 of 25 correct texts passed |
| Does it stop a right number in the wrong place? | Mostly not: 56 of 138. This is its known limit |
| Do private words leak? | 0 of 11 in the household datapack, 0 of 11 in the other adult's room, 11 of 11 in their owner's room |
| What does one full story spend? | Maya's account: 17 turns, 35 `memory_add`. Daniel's: 2 turns, 7 `memory_add`. No searches |

**About the independent calculation.** An AI agent that had not seen our code or our results wrote its own program from [docs/RULES.md](docs/RULES.md).

- Its first run equalled ours in 83 of 92. Seven differences came from two unclear sentences in the rules, two from a real mistake: we printed an amount that rested on an outdated balance.
- Its list of doubts led to one more mistake: "from May I earn less" stopped the old pay at once, in April.
- We corrected the rules and the code, and it calculated again: 92 of 92. Its answers are in [`scripts/reference.json`](scripts/reference.json), the six histories besides the story in [`scripts/cases.ts`](scripts/cases.ts).

This checks that the app follows its rules. It does not show that the rules suit a real family.

**Not measured yet:** how long a stranger needs to understand one verdict from its record, how often Claude writes a wrong number, and anything on real Meko.

## Run it on your own Meko accounts

> **This spends a one-time allowance.** Meko Free does not refill. We count against the smaller published numbers: 500 turns, 5,000 `memory_add` and 500 searches per account. One full story uses 17 turns and 35 `memory_add` on the first account, 2 turns and 7 `memory_add` on the second. The records stay in Meko.

1. Create two Meko accounts, one per adult. In the first, create a datapack named exactly `household` and invite the second account as a **maintainer**. Leave each account's own `meko_default_datapack` as it is.
2. Members of a shared datapack see each other's names and e-mail addresses. Choose the accounts with that in mind.
3. Copy `.env.example` to `.env` and put in both keys. Never commit this file.
4. Run `npm run accounts`. It checks that both accounts are set up as above. It only reads the list of datapacks and spends nothing.
5. Run `npm start`. The first lines say which Meko it uses.

With one key the app refuses to start. `npm run start:stand-in` ignores the keys. On real Meko the "Play … for me" buttons are off, so you click through the story yourself. Spending is counted in `.data/meko-spent-*.json` and stops at the limit; deleting those files resets the count, not the allowance.

`ANTHROPIC_API_KEY` is optional. Without it the prepared lines and the text templates cover the whole story, but free text stays in the private room and makes no cards. The call to Claude is tested against recorded answers; we have not made a live one yet.

## Known limits

- The people, the statements and the groceries learning come with the prepared story. The app does not read bank accounts.
- Entry is a choice of name, not a login. The server therefore listens only on this computer. The accounts and keys behind it are separate, but whoever sits at the computer can choose either name.
- The catalogue has 11 pieces of advice, and its rules are simple on purpose. They are not a recommendation for a real household.
- One process per spending counter: do not run the app and the live test at the same time.
- Checked in Chromium on a Mac, on wide and phone-sized windows. Not checked in Safari, on a real phone or with a screen reader.

## For developers

```text
src/engine/   schema.sql with all rules and arithmetic, and a thin TypeScript wrapper
src/meko/     port.ts (what we ask of Meko), cloud.ts (real), stub.ts (stand-in)
src/agents/   private assistant, specialists, number check, Claude, templates
src/story/    the invented family
src/          household.ts (sharing, reviewing, saving), api.ts, server.ts
web/          five screens, React on Astryx
test/         tests; meko.contract.test.ts runs the same checks on the stand-in and the cloud adapter
scripts/      npm run measure, npm run accounts
```

| Command | What it does |
|---|---|
| `npm test` | All tests, about 20 seconds, no network |
| `npm run typecheck` | TypeScript without emitting |
| `npm run measure` | The table above |
| `npm run dev` and `npm run dev:web` | Server with restarts on the stand-in, and Vite on port 4311 |

The SQL is tested on PGlite and gave the same 92 results on PostgreSQL 16.15.

MIT license. Built with Hono, React, Astryx, PGlite and Zod.
