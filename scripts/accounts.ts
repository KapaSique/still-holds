/**
 * Before the first run on real Meko: are both accounts set up the way the app needs them?
 *   npm run accounts
 * Reads the list of datapacks and nothing else, so it spends none of the allowance. It never prints
 * keys, account names, addresses or the names of other datapacks.
 */
import { existsSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { HOUSEHOLD, PRIVATE } from "../src/household.ts";
import { connectCloud } from "../src/meko/cloud.ts";
import { type Datapack, explainFailure, type MekoPort, Meter } from "../src/meko/port.ts";

/** What is wrong with the two accounts, in the words of somebody who has to fix it. Empty when nothing is. */
export async function problems(accounts: Record<"Maya" | "Daniel", MekoPort>): Promise<string[]> {
  const [maya, daniel] = [await accounts.Maya.datapacks(), await accounts.Daniel.datapacks()];
  const found: string[] = [];
  const only = (whose: string, packs: Datapack[], name: string, role: string) => {
    const named = packs.filter((p) => p.name === name && (name === HOUSEHOLD || p.role === "owner"));
    if (named.length !== 1) found.push(`${whose}'s account needs exactly one datapack named "${name}", and has ${named.length}.`);
    else if (named[0]!.role !== role) found.push(`${whose}'s account should be ${role} of "${name}", not ${named[0]!.role}.`);
    return named.length === 1 ? named[0]! : null;
  };
  const shared = only("Maya", maya, HOUSEHOLD, "owner");
  const joined = only("Daniel", daniel, HOUSEHOLD, "maintainer");
  const room = only("Maya", maya, PRIVATE, "owner");
  const other = only("Daniel", daniel, PRIVATE, "owner");
  if (shared && joined && shared.id !== joined.id) found.push(`The two accounts see different datapacks named "${HOUSEHOLD}". Daniel's account has to join Maya's.`);
  if (room && daniel.some((p) => p.id === room.id)) found.push("Daniel's account can open Maya's private datapack. Take it out of that datapack.");
  if (other && maya.some((p) => p.id === other.id)) found.push("Maya's account can open Daniel's private datapack. Take it out of that datapack.");
  return found;
}

async function check(): Promise<string[]> {
  const env = new URL("../.env", import.meta.url);
  if (existsSync(env)) process.loadEnvFile(env);
  const { MEKO_KEY_MAYA, MEKO_KEY_DANIEL } = process.env;
  if (!MEKO_KEY_MAYA || !MEKO_KEY_DANIEL) return ["Put MEKO_KEY_MAYA and MEKO_KEY_DANIEL in .env first."];
  if (MEKO_KEY_MAYA === MEKO_KEY_DANIEL) return ["Both keys are the same. The app needs two accounts."];
  const account = (key: string) => connectCloud({ key, meter: new Meter() });
  return problems({ Maya: account(MEKO_KEY_MAYA), Daniel: account(MEKO_KEY_DANIEL) });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const found = await check().catch((error: unknown) => [`The accounts could not be read: ${explainFailure(error)}.`]);
  console.log(found.length === 0 ? "Both accounts are ready. Nothing was spent." : found.join("\n"));
  if (found.length > 0) process.exitCode = 1;
}
