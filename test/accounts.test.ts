import { expect, it } from "vitest";
import { problems } from "../scripts/accounts.ts";
import { connectCloud } from "../src/meko/cloud.ts";
import { Meter } from "../src/meko/port.ts";
import { StubMeko } from "../src/meko/stub.ts";
import { fakeCloud } from "./fake-cloud.ts";

const PRIVATE = "meko_default_datapack";
function accounts(set: (meko: StubMeko) => void) {
  const meko = new StubMeko();
  set(meko);
  const meters = [new Meter(), new Meter()];
  const over = (name: string, meter: Meter) => connectCloud({ key: "test", meter, fetch: fakeCloud(meko.account(name)) });
  return { ports: { Maya: over("Maya", meters[0]!), Daniel: over("Daniel", meters[1]!) }, meters };
}

it("accepts the setup the app needs, and spends nothing on finding out", async () => {
  const { ports, meters } = accounts((m) => { m.addDatapack(PRIVATE, "Maya"); m.addDatapack(PRIVATE, "Daniel"); m.addDatapack("household", "Maya", ["Daniel"]); });
  expect(await problems(ports)).toEqual([]);
  for (const meter of meters) expect(Object.values(meter.usage()).map((u) => u.used)).toEqual([0, 0, 0]);
});

it.each([
  ["nobody was invited", (m: StubMeko) => { m.addDatapack(PRIVATE, "Maya"); m.addDatapack(PRIVATE, "Daniel"); m.addDatapack("household", "Maya"); }, /Daniel's account needs exactly one datapack named "household", and has 0/],
  ["each has a household of their own", (m: StubMeko) => { m.addDatapack(PRIVATE, "Maya"); m.addDatapack(PRIVATE, "Daniel"); m.addDatapack("household", "Maya"); m.addDatapack("household", "Daniel"); }, /should be maintainer|different datapacks/],
  ["a private room is open to the other adult", (m: StubMeko) => { m.addDatapack(PRIVATE, "Maya", ["Daniel"]); m.addDatapack(PRIVATE, "Daniel"); m.addDatapack("household", "Maya", ["Daniel"]); }, /Daniel's account can open Maya's private datapack/],
] as const)("says so when %s", async (_, set, message) => {
  expect((await problems(accounts(set).ports)).join("\n")).toMatch(message);
});
