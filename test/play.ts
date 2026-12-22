import type { Writer } from "../src/agents/claude.ts";
import { type Db, openDb } from "../src/engine/db.ts";
import { Household, type SessionReport } from "../src/household.ts";
import { connectCloud } from "../src/meko/cloud.ts";
import { FREE_ALLOWANCE, inMemory, type MekoPort, Meter, type Spent } from "../src/meko/port.ts";
import { StubMeko } from "../src/meko/stub.ts";
import { playSession } from "../src/story/play.ts";
import { LINES } from "../src/story/private.ts";
import { fakeCloud } from "./fake-cloud.ts";

export interface Stage {
  db: Db;
  meko: StubMeko;
  home: Household;
  packs: { maya: string; daniel: string; household: string };
  ports: { Maya: MekoPort; Daniel: MekoPort };
}

/** Stands between the app and Meko: may delay a call, drop it, or lose its answer. */
export type Around = (call: { who: string; method: string; args: any[]; packs: Stage["packs"] }, run: () => Promise<unknown>) => Promise<unknown>;

/** `wire` sends every call through the cloud adapter and Meko's own message format. */
export async function stage(options: { ceiling?: Spent; writer?: Writer; wire?: boolean; around?: Around } = {}): Promise<Stage> {
  const db = await openDb();
  const meko = new StubMeko();
  const packs = {
    maya: meko.addDatapack("meko_default_datapack", "Maya"),
    household: meko.addDatapack("household", "Maya", ["Daniel"]),
    daniel: meko.addDatapack("meko_default_datapack", "Daniel"),
  };
  const account = (name: string): MekoPort => {
    const direct = meko.account(name, options.ceiling);
    const port = options.wire ? connectCloud({ key: "test", meter: new Meter(inMemory(), FREE_ALLOWANCE), fetch: fakeCloud(direct) }) : direct;
    const { around } = options;
    return around ? new Proxy(port, {
      get: (on, method: keyof MekoPort) => (method === "usage" ? on.usage
        : (...args: unknown[]) => around({ who: name, method, args, packs }, () => (on[method] as (...a: unknown[]) => Promise<unknown>)(...args))),
    }) : port;
  };
  const ports = { Maya: account("Maya"), Daniel: account("Daniel") };
  return { db, meko, packs, ports, home: new Household({ db, accounts: ports, writer: options.writer, script: LINES }) };
}

/** Plays one session of the prepared story; see `playSession`. */
export function play(on: Stage, session: number): Promise<{ report: SessionReport; notices: string[] }> {
  return playSession(on, session, ["Maya", "Daniel"]);
}

/** Whether a call reads or writes the joint datapack. */
export const inHousehold: (call: Parameters<Around>[0]) => boolean = ({ args: [at], packs }) => at === packs.household || at?.datapack === packs.household;

/** What a datapack says, for leak checks: lower case, "3,300" as "3300", and no random ids, which now and then contain "3300". */
export const wordsIn = (dump: string): string => dump.replace(/\b(?:[0-9a-f]{32,}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\b/g, "").toLowerCase().replaceAll(",", "");
