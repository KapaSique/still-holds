import type { Writer } from "../src/agents/claude.ts";
import { type Db, openDb } from "../src/engine/db.ts";
import { decide } from "../src/engine/engine.ts";
import { Household, type SessionReport } from "../src/household.ts";
import { connectCloud } from "../src/meko/cloud.ts";
import { FREE_ALLOWANCE, inMemory, type MekoPort, Meter, type Spent } from "../src/meko/port.ts";
import { StubMeko } from "../src/meko/stub.ts";
import { LINES, OPENINGS } from "../src/story/private.ts";
import { DECLINED_REFINANCE } from "../src/story/sessions.ts";
import { fakeCloud } from "./fake-cloud.ts";

export interface Stage {
  db: Db;
  meko: StubMeko;
  home: Household;
  packs: { maya: string; daniel: string; household: string };
  ports: { Maya: MekoPort; Daniel: MekoPort };
}

/** `wire` sends every call through the cloud adapter and Meko's own message format. */
export async function stage(options: { ceiling?: Spent; writer?: Writer; wire?: boolean } = {}): Promise<Stage> {
  const db = await openDb();
  const meko = new StubMeko();
  const packs = {
    maya: meko.addDatapack("meko_default_datapack", "Maya"),
    household: meko.addDatapack("household", "Maya", ["Daniel"]),
    daniel: meko.addDatapack("meko_default_datapack", "Daniel"),
  };
  const account = (name: string): MekoPort => {
    const direct = meko.account(name, options.ceiling);
    return options.wire ? connectCloud({ key: "test", meter: new Meter(inMemory(), FREE_ALLOWANCE), fetch: fakeCloud(direct) }) : direct;
  };
  const ports = { Maya: account("Maya"), Daniel: account("Daniel") };
  return { db, meko, packs, ports, home: new Household({ db, accounts: ports, writer: options.writer, script: LINES }) };
}

/** Plays one session the way two people would: open, talk in private, approve everything, review. */
export async function play({ home, db }: Stage, session: number): Promise<{ report: SessionReport; notices: string[] }> {
  const notices = [(await home.openSession(OPENINGS[session - 1]!)).notice];
  for (const line of LINES.filter((l) => l.session === session)) notices.push((await home.hear(line.person, session, line.says)).notice);
  for (const person of ["Maya", "Daniel"]) {
    for (const card of home.cardsFor(person)) if (card.status === "proposed") notices.push((await home.share(card.id, person, { text: card.text })).notice);
  }
  const report = await home.review(session);
  if (session === 1) await decide(db, DECLINED_REFINANCE);
  return { report, notices: notices.filter((n) => n !== null) };
}
