# Still Holds

**When life changes, which of your earlier advice still holds?**

> Synthetic data. Demonstration only. Not financial advice.

A family gets financial advice once and follows it for months. Then a baby is on the way, or a contract ends. Some of that advice is now wrong, some is still right, and nobody tells them which is which.

Still Holds remembers what every piece of advice stood on. When a fact gives way, it shows which advice fell with it, which did not, and whose sentence changed it.

![October: 3 of 5 earlier pieces of advice no longer hold](docs/images/plan.jpg)

**[Watch the 4-minute demo](https://youtu.be/fmeZt1nIGl4)**, filmed on two real Meko accounts, with English subtitles.

Built on [Meko](https://mekodata.ai/) for ContextCon, topic 5: a planner for two adults who share a budget, but not every secret.

## Why it matters

- **Plans rest on facts that change.** In 2025, 30% of US adults could not cover three months of expenses by any means if they lost their main income ([Federal Reserve](https://www.federalreserve.gov/publications/2026-economic-well-being-of-us-households-in-2025-savings-investments.htm)). For them, following advice that has stopped being true is expensive.
- **Couples plan together without telling each other everything.** 45% of US couples say they do not know everything about each other's finances ([YouGov for Bankrate, December 2025](https://www.bankrate.com/press-releases/43-believe-financial-infidelity-is-at-least-as-bad-as-physical-cheating/)). A shared planner that needs full disclosure does not fit them.

**What is different here.** The planner does not write fresh advice each time you ask. It keeps the reasons under every earlier piece of advice, judges all of them again when a fact changes, and names the fact that did it. "Still right" is an answer too. So is "you said no to this, and your reason is gone."

## Run it in two minutes

**In the browser, nothing to install:** [open it in StackBlitz](https://stackblitz.com/~/github.com/KapaSique/still-holds?startScript=start:stand-in&view=preview), give it about a minute to start, and use the pane on the right. It runs inside your own browser, on the Meko stand-in.

**On your computer** you need Node 22.18 or newer. No keys and no accounts; after `npm install`, no network.

```bash
npm install
```

```bash
npm start
```

Open <http://localhost:4310>, choose **I am Maya**, then **Play all three check-ins for me**. Without keys, Meko is played by an in-memory stand-in, and everything is forgotten when you stop the server.

If your shell has an `ANTHROPIC_API_KEY`, `npm start` uses it, and what you type goes to Anthropic; the first lines and the bottom of every screen say so. `npm run start:stand-in` ignores every key.

What to look at, in this order:

1. **What still holds.** Switch between January, April and October. A broken red bar is a reason that gave way.
2. **Why?** on "Start childcare when leave ends". You see the fact that changed it, the SQL behind it and the specialist's record, which on real accounts comes back from Meko.
3. **Private room.** Ask "What is the $200 a month for?". Then open a second window, choose **I am Daniel** and ask the same.
4. **What if.** Press "Daniel's contract does not end": the October advice turns around. Then press "extended by six months": the savings last longer, but every piece of advice stays, because the gap only moves.

Prefer to click through it yourself? Choose **Open the first check-in** instead. In the private room, **Use this line** fills in what Maya or Daniel says in the story.

## The story

Maya and Daniel are invented. So is every number.

| Check-in | What the family learns | What happens to the advice |
|---|---|---|
| January | First plan, $1,310 free a month | Six pieces of advice. They refuse one: refinancing the car, "We don't want a longer debt." |
| April | A baby is due in September | The trip, the house fund and the 3-month buffer fall. The card payment shrinks from $780 to $70. The spending limit still holds. |
| October | Daniel's contract ends | 3 of 5 no longer hold, 1 does, 1 is done, 2 are new. The refinancing they refused is **open again**, because the reason for the "no" fell away. |

October in one line: without changes, later months fall $1,431 short and the savings run out within 6 months. Postponing childcare and halving flexible spending leaves $169 a month; with the refinancing they once refused, $274.

## Two adults, two rooms

Maya sends $200 a month to her brother and is not ready to say so. Daniel knows that his contract may not be renewed. Both tell their own assistant. The family plan gets only the sentences they approve, word for word: "$200 a month of mine is already spoken for."

| Maya asks | Daniel asks the same |
|---|---|
| ![Maya's assistant finds what she said about her brother](docs/images/maya-room.jpg) | ![Daniel's assistant: You have not told me anything about that](docs/images/daniel-room.jpg) |

A card also shows what the plan would **record** besides the sentence. If the record says more than the sentence does (a date, an amount, the word "baby"), the card cannot be shared.

## One verdict, explained

![Why childcare no longer holds: a parent is at home, because Daniel's contract ends](docs/images/why.jpg)

**Why?** answers in four layers, each one deeper: the reason that broke, the sentence that broke it and who shared it, the SQL with its answer, and the specialist's own reasoning read back from its decision trace in Meko.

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
  MA -- "approved sentence only" --> SQL[("Postgres in the app<br/>facts, amounts, verdicts")]
  DA -- "approved sentence only" --> SQL
  SQL -- "the same sentence" --> F
  F -. "its memory id" .-> SQL
  SQL --> S["Budget, Debt, Savings, Goals<br/>and a Coordinator"]
  S --> T
  S --> P
  T -- "read back in Why?" --> UI["The five screens"]
  P -- "read back in Check-ins" --> UI
```

**Between the two accounts, the wall is Meko's.** Each adult is a separate Meko account with a private datapack, and neither account's key opens the other room. The household datapack gets a new sentence, never a pointer to the private one, because its maintainer can read memories there before they are promoted.

**Inside our server, the wall is ours.** One process holds both keys, and until it stops, both adults' talk and the cards they have not approved. Our own code keeps those apart, and tests check it. A version for real families would run one assistant per person.

| Part of Meko | What it does here | Code | Seen working on real Meko |
|---|---|---|---|
| Datapacks and members | One private room per adult, one shared household | [`household.ts`](src/household.ts) | Yes: the second account reads `household` and is refused the first one's private datapack |
| Conversations | What an adult tells their assistant, and every agent's review, is a turn with `reasoning` and `plan`. Questions to one's own assistant only read, so they are not saved | [`cloud.ts`](src/meko/cloud.ts) | Yes: 4 turns from the adults, 15 from the agents with `reasoning` and `plan` |
| Memory | Private notes stay unpromoted in the private datapack. An approved sentence is written to `household` and promoted | [`household.ts`](src/household.ts) | Yes: all 38 shared sentences are there once, and both accounts read them |
| Learnings | "Groceries really run $871 a month, 12% over plan" waits as a card. Either adult decides for both: a yes makes it shared knowledge, a no keeps it out. Nobody can reword it, because the family reads it as measured | [`household.ts`](src/household.ts) | Yes: Maya approved this card, and the sentence is in `household` |
| Decision traces | **Why?** reads the specialist's reasoning back from Meko through the reader's own account | [`Why.tsx`](web/Why.tsx) | Yes: both accounts read all 15 |
| Artifacts | Each plan version is a JSON file that names the hash of the version before it. The screen reads it back and checks the hash | [`Sessions.tsx`](web/Sessions.tsx) | Yes: all 3 files came back with the same hash, for both accounts |
| Knowledge search | Implemented and covered by the contract test. The app itself lists shared facts instead: a budget needs all of them, not the most similar ones | [`port.ts`](src/meko/port.ts) | Yes, in a separate access check: it found the promoted fact |

"Yes" means a run of the whole story on two real Free accounts on 22 December 2026, without Claude. A script sent the same requests the screens send; then we read the results on the screens as both adults. Later that day we clicked through the story once more to film it. See [what both runs showed](#two-runs-on-real-meko).

**How the context gets better together.** Each approved sentence can replace an earlier one, and the old one is kept. A private message never changes the plan, an approved one can overturn advice from two check-ins ago, and the family's own "no" is remembered with its reason.

**The shared plan does not wait for Meko.** Opening a check-in, sharing a sentence and building the plan are done once the app's own database has them; saving to Meko follows by itself. Both adults see "Saving to Meko" until it is finished, and a plan is called filed only after its file is there. If Meko is down, the plan still comes out, and the screen says what is not saved and why. The next save, or the next start of the server, writes only what is missing.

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
| Are the verdicts right? | 56 of 56 equal an independent calculation: verdict, amounts and, after January, the facts blamed. 7 histories, 9 different check-ins |
| Does the number check stop a wrong number? | 246 of 248 texts with one wrong number or month were stopped; 25 of 25 correct texts passed |
| Does it stop a right number in the wrong place? | Mostly not: 56 of 138. This is its known limit |
| Do private words leak? | 0 of 11 in the household datapack, 0 of 11 in the other adult's room, 11 of 11 in their owner's room |
| What does one full story spend? | Maya's account: 17 turns, 35 `memory_add`. Daniel's: 2 turns, 7 `memory_add`. No searches |

**About the independent calculation.** An AI agent that had not seen our code or our results wrote its own program from [docs/RULES.md](docs/RULES.md).

- Its first run equalled ours in 47 of 56. Seven differences came from two unclear sentences in the rules, two from a real mistake: we printed an amount that rested on an outdated balance.
- Its list of doubts led to one more mistake: "from May I earn less" stopped the old pay at once, in April.
- We corrected the rules and the code, and it calculated again: 56 of 56. Its answers are in [`scripts/reference.json`](scripts/reference.json), the six histories besides the story in [`scripts/cases.ts`](scripts/cases.ts).

**What that did not catch.** Another agent, new to the project, then tried to break the app. It found cases these histories never touch: an amount nobody had stated, or an outdated one, was sometimes counted as $0. We fixed each one and added a test; in those cases the tests are our own, not independent.

This checks that the app follows its rules. It does not show that the rules suit a real family.

**Not measured yet:** how long a stranger needs to understand one verdict from its record, and how often Claude writes a wrong number.

### Two runs on real Meko

| Question | First run, 22 December 2026 |
|---|---|
| Same plan as on the stand-in? | Yes, in all three check-ins: every verdict, amount and sentence |
| Same spending? | Yes: 17 turns and 35 `memory_add` for Maya, 2 and 7 for Daniel, no searches. This is our own count of calls; Meko does not show its count to an API key |
| Private words in `household`? | 0 of 11, in the memories, the 15 traces and the 3 files |
| After a restart? | Everything was there, and nothing was written twice |
| How long does saving take? | One approved sentence: usually 3 seconds, at worst 13. A finished review: 3 to 6 seconds in the background. Its traces can be read 4 to 7 seconds later |
| What was slow? | Opening the first check-in took 34 seconds, because the screen waited until 16 facts were saved. It no longer waits, see below |

**It found two mistakes that our stand-in had hidden.** Both are fixed, and the stand-in and the tests now behave like the real service.

- Both adults opened the joint conversation under one session id. On Meko it belongs to the account that opened it, so Daniel's facts were refused. The run stopped at the first check-in and went on after the fix, without writing anything twice.
- Two of the 15 traces came back without the step we read the `plan` from. Meko also keeps the plan at the top of the trace, and the app now reads it there. The question is missing in those two, so the panel leaves it out.

**The wait is gone.** Saving moved to the background. On the stand-in, with every call slowed down to one second, the same story took this long before and after the change:

| | Before | After |
|---|---|---|
| Open the January, April, October check-in | 19.1, 5.0, 5.0 seconds | under 0.03 seconds each |
| Share a sentence | 6.0 seconds | 1.0 second, one read of the private room |
| Spending for the whole story | 17 and 35, 2 and 7 | the same |

Tests also let people act before the last step is saved, make Meko fail halfway, and stop the server in the middle of a save. Every sentence still ends up in `household` once.

**Then we ran it on real Meko again**, on the same two accounts, by clicking through the screens in two windows. This run is the one in [our video](https://youtu.be/fmeZt1nIGl4).

| Question | Second run, 22 December 2026 |
|---|---|
| Do people still wait for Meko? | No. January opened in 0.03 seconds instead of 34, April in 0.06, October in 0.02. Sharing a sentence took 0.6 to 0.7 seconds, the first one 2.5 |
| How long does the background save take? | After opening a check-in: 16, 10 and 5 seconds. After sharing: 4 to 11 seconds. After a review: 4 to 9 seconds |
| Did Meko refuse anything or ask us to slow down? | No. Sentences were shared while a save was running, and once an adult talked to their assistant during one |
| Same plan? | Yes: all three files have the same hash as in the first run |
| Spending? | 17 turns for Maya and 2 for Daniel, as before, and no `memory_add`. All 38 sentences were already in `household`, so the app linked them and wrote none twice |

These save times therefore do not include writing new sentences. A first story on new accounts will take longer in the background; we have not measured by how much.

**The second run found a third mistake, and it went in two parts because of it.** Meko makes a message's id from the seed the app sends. Our seeds named only the check-in and the specialist, so a second story in the same accounts got the ids of the first. Meko answered "accepted" to the five January records, but they never appeared. We stopped after January, put the conversation into the seed, taught the stand-in to behave the same way, and continued an hour later with April and October. Both accounts can read all 10 of their records. The five from January stay missing in that plan: its **Why?** panel says that Meko is still writing them, which is not true. The video does not open them.

Meko also writes notes of its own from every turn. Those in `household` hold nothing private. Those in the private rooms can carry a wrong year: the story happens in 2027, and one note says 2026. The plan never uses these notes.

## Run it on your own Meko accounts

> **This spends a one-time allowance.** Meko Free does not refill. We count against the smaller published numbers: 500 turns, 5,000 `memory_add` and 500 searches per account. One full story uses 17 turns and 35 `memory_add` on the first account, 2 turns and 7 `memory_add` on the second. The records stay in Meko.

1. Create two Meko accounts, one per adult. In the first, create a datapack named exactly `household` and invite the second account as a **maintainer**. Leave each account's own `meko_default_datapack` as it is.
2. Members of a shared datapack see each other's names and e-mail addresses. Choose the accounts with that in mind.
3. Copy `.env.example` to `.env` and put in both keys. Never commit this file.
4. Run `npm run accounts`. It checks that both accounts are set up as above. It only reads the list of datapacks and spends nothing.
5. Run `npm start`. The first lines say which Meko it uses.

With one key the app refuses to start. On real Meko the "Play … for me" buttons are off, so you click through the story yourself. Spending is counted in `.data/meko-spent-*.json` and stops at the limit; deleting those files resets the count, not the allowance.

`ANTHROPIC_API_KEY` is optional. Without it the prepared lines and the text templates cover the whole story, but free text stays in the private room and makes no cards. The call to Claude is tested against recorded answers; we have not made a live one yet.

## Known limits

- The people, the statements and the groceries learning come with the prepared story. The app does not read bank accounts.
- Entry is a choice of name, not a login. The server therefore listens only on this computer. The accounts and keys behind it are separate, but whoever sits at the computer can choose either name.
- The catalogue has 11 pieces of advice, and its rules are simple on purpose. They are not a recommendation for a real household.
- The plan looks at two moments: next month, and later months once every known change has happened. What lies between them counts only for a cost with a deadline and for how long the savings last.
- A change that ends brings nothing back. "From May to July I earn less" needs a second sentence for August; the card says so before anybody approves it.
- Of the 11 pieces of advice, only the car loan can come back after a "no". The others stay silent, and the money they would take is named as free.
- With `DATABASE_URL` and no Meko keys, the plan survives a restart but the rooms and traces do not.
- One process per spending counter: do not run the app and the live contract test (`MEKO_LIVE=1 npx vitest run test/meko.contract`, which spends real allowance) at the same time.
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
| `npm test` | All tests, about 30 seconds, no network |
| `npm run typecheck` | TypeScript without emitting |
| `npm run measure` | The table above |
| `npm run dev` and `npm run dev:web` | Server with restarts on the stand-in, and Vite on port 4311 |

The SQL is tested on PGlite and gave the same 56 results on PostgreSQL 16.15.

MIT license. Built with Hono, React, Astryx, PGlite and Zod.
