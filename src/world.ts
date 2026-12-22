import { fileURLToPath } from "node:url";
import { writerFromEnv } from "./agents/claude.ts";
import type { World } from "./api.ts";
import { openDb } from "./engine/db.ts";
import { HOUSEHOLD, Household, PRIVATE } from "./household.ts";
import { connectCloud, spentFile } from "./meko/cloud.ts";
import { type MekoPort, Meter } from "./meko/port.ts";
import { StubMeko } from "./meko/stub.ts";
import { LINES } from "./story/private.ts";

const DATA = new URL("../.data/", import.meta.url);
const inData = (name: string) => fileURLToPath(new URL(name, DATA));

/** Which Meko to use. Half a pair of keys is an error: guessing would start the wrong one. */
export function modeFrom(env: NodeJS.ProcessEnv, forceStandIn = false): World["mode"] {
  if (forceStandIn) return "stand-in";
  const keys = [env.MEKO_KEY_MAYA, env.MEKO_KEY_DANIEL].filter(Boolean).length;
  if (keys === 1) throw new Error("Set both MEKO_KEY_MAYA and MEKO_KEY_DANIEL in .env, or neither to run on the stand-in.");
  return keys === 2 ? "cloud" : "stand-in";
}

/** `offline` leaves out Claude too, whatever keys are around. */
export async function openWorld(env: NodeJS.ProcessEnv, mode: World["mode"], { offline = false } = {}): Promise<World> {
  const writer = offline ? null : writerFromEnv(env);
  // The stand-in forgets everything on exit, so its plan must not outlive it either.
  const db = await openDb(env.DATABASE_URL || (mode === "cloud" ? inData("household") : undefined));
  const accounts = mode === "cloud" ? realAccounts(env) : standInAccounts();
  return { db, mode, hasWriter: writer !== null, home: new Household({ db, accounts, writer, script: LINES }) };
}

function realAccounts(env: NodeJS.ProcessEnv): Record<string, MekoPort> {
  const account = (key: string, name: string) => connectCloud({ key, meter: new Meter(spentFile(inData(`meko-spent-${name}.json`))) });
  return { Maya: account(env.MEKO_KEY_MAYA!, "maya"), Daniel: account(env.MEKO_KEY_DANIEL!, "daniel") };
}

function standInAccounts(): Record<string, MekoPort> {
  const meko = new StubMeko();
  meko.addDatapack(PRIVATE, "Maya");
  meko.addDatapack(PRIVATE, "Daniel");
  meko.addDatapack(HOUSEHOLD, "Maya", ["Daniel"]);
  return { Maya: meko.account("Maya"), Daniel: meko.account("Daniel") };
}
