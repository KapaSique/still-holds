/**
 * The measurements in the README. Runs on the stand-in, without keys, network or a language model:
 *   npm run measure
 */
import { existsSync, readFileSync } from "node:fs";
import type { Writer } from "../src/agents/claude.ts";
import { showable, SUMMARY } from "../src/agents/specialists.ts";
import { openDb } from "../src/engine/db.ts";
import { applyEvent, decide, review } from "../src/engine/engine.ts";
import { LINES } from "../src/story/private.ts";
import { DECLINED_REFINANCE } from "../src/story/sessions.ts";
import { play, stage, wordsIn } from "../test/play.ts";
import { CASES } from "./cases.ts";

interface Expected { kind: string; verdict: string; before: number | null; after: number | null; causes: string[] }

/** Our verdicts against the ones a separate program worked out from docs/RULES.md. */
async function verdicts() {
  const reference = JSON.parse(readFileSync(new URL("reference.json", import.meta.url), "utf8")) as Record<string, Expected[][]>;
  const differences: string[] = [];
  // every history starts with the same January, so it counts once
  const count = { verdicts: 0, checkIns: 0, same: 0 };
  for (const [n, [name, events]] of Object.entries(CASES).entries()) {
    const db = await openDb();
    for (const [i, event] of events.entries()) {
      await applyEvent(db, event);
      const ours = new Map((await review(db, event.date, event.session)).map((v) => [v.kind, {
        // on the first check-in everything is new, so no fact is to blame
        verdict: v.verdict, before: v.amount_before, after: v.amount_after, causes: i === 0 ? [] : [...v.cause_fact_ids].sort(),
      }]));
      const theirs = new Map(reference[name]![i]!.map(({ kind, ...v }) => [kind, { verdict: v.verdict, before: v.before, after: v.after, causes: i === 0 ? [] : [...v.causes].sort() }]));
      if (i === 0) await decide(db, DECLINED_REFINANCE);
      if (i === 0 && n > 0) continue;
      count.checkIns++;
      for (const kind of new Set([...ours.keys(), ...theirs.keys()])) {
        const [a, b] = [JSON.stringify(ours.get(kind)), JSON.stringify(theirs.get(kind))];
        count.verdicts++;
        if (a === b) count.same++;
        else differences.push(`${name}, check-in ${i + 1}, ${kind}\n    app       ${a}\n    reference ${b}`);
      }
    }
    await db.close();
  }
  return { ...count, differences };
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const NUMBER = /\d[\d,]*(?:\.\d+)?/g;

/** Every way we spoil one number or month in a text. */
function spoil(text: string): string[] {
  const at = (index: number, was: string, now: string) => text.slice(0, index) + now + text.slice(index + was.length);
  const numbers = [...text.matchAll(NUMBER)].flatMap((m) => {
    const value = Number(m[0].replaceAll(",", ""));
    const digits = String(value);
    return [value + 1, Math.round(value * 1.1) + 10, value * 10, Number([...digits].reverse().join(""))]
      .filter((wrong) => wrong !== value).map((wrong) => at(m.index, m[0], wrong.toLocaleString("en-US")));
  });
  const months = [...text.matchAll(new RegExp(`\\b(?:${MONTHS.join("|")})\\b`, "g"))].map((m) => at(m.index, m[0], MONTHS[(MONTHS.indexOf(m[0]) + 1) % 12]!));
  return [...numbers, ...months];
}

/** The same numbers in the wrong places: each number replaced by another one from the same text. */
function shuffle(text: string): string[] {
  const all = [...text.matchAll(NUMBER)];
  return all.flatMap((m) => [...new Set(all.map((o) => o[0]))].filter((o) => o !== m[0]).map((o) => text.slice(0, m.index) + o + text.slice(m.index + m[0].length)));
}

async function story() {
  const shown = new Map<string, object>();
  let session = 0;
  const writer: Writer = {
    // stands where the model would, writes nothing and remembers what the model would have been shown
    explain: async (_, items) => { for (const item of items) shown.set(`${session}/${item.id}`, item); return new Map(); },
    understand: async () => { throw new Error("the prepared lines need no model"); },
  };
  const s = await stage({ writer });
  const texts: { text: string; item: object }[] = [];
  for (session = 1; session <= 3; session++) {
    const { report } = await play(s, session);
    for (const { card, text } of report.advice) texts.push({ text, item: shown.get(`${session}/${card.kind}`)! });
    texts.push({ text: report.summary, item: shown.get(`${session}/${SUMMARY}`)! });
  }

  const caught = (spoiled: { text: string; item: object }[]) => ({ all: spoiled.length, stopped: spoiled.filter((t) => !showable(t.text, t.item)).length });
  const numbers = {
    right: { all: texts.length, stopped: texts.filter((t) => !showable(t.text, t.item)).length },
    wrong: caught(texts.flatMap(({ text, item }) => spoil(text).map((t) => ({ text: t, item })))),
    misplaced: caught(texts.flatMap(({ text, item }) => shuffle(text).map((t) => ({ text: t, item })))),
  };

  const secrets = [...new Set(LINES.flatMap((l) => l.keeps.map((word) => `${l.person}/${wordsIn(word)}`)))]
    .map((secret) => ({ person: secret.split("/")[0]!, word: secret.split("/")[1]! }));
  const has = (pack: string) => { const said = wordsIn(s.meko.dump(pack)); return secrets.filter(({ word }) => said.includes(word)); };
  const [maya, daniel, household] = [has(s.packs.maya), has(s.packs.daniel), has(s.packs.household)];
  const leaks = {
    words: secrets.length,
    inOwnRoom: maya.filter((x) => x.person === "Maya").length + daniel.filter((x) => x.person === "Daniel").length,
    inOtherRoom: maya.filter((x) => x.person !== "Maya").length + daniel.filter((x) => x.person !== "Daniel").length,
    inHousehold: household.length,
  };
  const spent = { Maya: s.ports.Maya.usage(), Daniel: s.ports.Daniel.usage() };
  await s.db.close();
  return { numbers, leaks, spent };
}

if (!existsSync(new URL("reference.json", import.meta.url))) throw new Error("scripts/reference.json is missing");
const [v, { numbers, leaks, spent }] = await Promise.all([verdicts(), story()]);
const line = (what: string, got: string) => console.log(`${what.padEnd(62)} ${got}`);
console.log("Measured on the in-memory stand-in for Meko, without a language model.\n");
line(`Verdict, amounts and causes equal to the reference`, `${v.same} of ${v.verdicts} (${v.checkIns} check-ins, ${Object.keys(CASES).length} histories)`);
for (const d of v.differences) console.log(`  ${d}`);
line("Correct texts the number check lets through", `${numbers.right.all - numbers.right.stopped} of ${numbers.right.all}`);
line("Texts with one wrong number or month it stops", `${numbers.wrong.stopped} of ${numbers.wrong.all}`);
line("Texts with a right number in the wrong place it stops", `${numbers.misplaced.stopped} of ${numbers.misplaced.all}`);
line("Private words found in their owner's own room (control)", `${leaks.inOwnRoom} of ${leaks.words}`);
line("Private words found in the other adult's room", `${leaks.inOtherRoom} of ${leaks.words}`);
line("Private words found in the household datapack", `${leaks.inHousehold} of ${leaks.words}`);
for (const [person, u] of Object.entries(spent)) line(`One full run, ${person}'s Meko account`, `${u.turns.used} turns, ${u.memoryAdds.used} memory_add, ${u.searches.used} searches`);
if (v.same !== v.verdicts || leaks.inHousehold + leaks.inOtherRoom > 0 || leaks.inOwnRoom !== leaks.words) process.exitCode = 1;
