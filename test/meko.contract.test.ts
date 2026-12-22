import { createHash, randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { connectCloud, spentFile } from "../src/meko/cloud.ts";
import { type At, type MekoPort, Meter } from "../src/meko/port.ts";
import { StubMeko } from "../src/meko/stub.ts";
import { fakeCloud } from "./fake-cloud.ts";

interface World { maya: MekoPort; daniel: MekoPort; waitMs: number }

function stubWorld(): { world: StubMeko; maya: MekoPort; daniel: MekoPort } {
  const world = new StubMeko();
  world.addDatapack("meko_default_datapack", "Maya");
  world.addDatapack("household", "Maya", ["Daniel"]);
  world.addDatapack("meko_default_datapack", "Daniel");
  return { world, maya: world.account("Maya"), daniel: world.account("Daniel") };
}

const WORLDS: [string, () => World][] = [
  ["stub", () => ({ ...stubWorld(), waitMs: 0 })],
  ["cloud adapter over a recorded wire format", () => {
    const { maya, daniel } = stubWorld();
    const over = (port: MekoPort) => connectCloud({ key: "test-key", meter: new Meter(), fetch: fakeCloud(port) });
    return { maya: over(maya), daniel: over(daniel), waitMs: 0 };
  }],
];
// Spends real allowance: 4 turns, 3 memories and 1 search on Maya's account. The records stay in Meko.
if (process.env.MEKO_LIVE === "1") {
  WORLDS.push(["live Meko Cloud", () => {
    const account = (name: string) => {
      const key = process.env[`MEKO_KEY_${name.toUpperCase()}`];
      if (!key) throw new Error(`MEKO_LIVE=1 needs MEKO_KEY_${name.toUpperCase()}`);
      return connectCloud({ key, meter: new Meter(spentFile(new URL(`../.data/meko-spent-${name.toLowerCase()}.json`, import.meta.url).pathname)) });
    };
    return { maya: account("Maya"), daniel: account("Daniel"), waitMs: 60_000 };
  }]);
}

describe.each(WORLDS)("Meko contract: %s", (_, open) => {
  let world: World;
  let home: At;
  let danielHome: At;
  let room: At;
  const word = `code${randomUUID().slice(0, 8)}`;

  /** The cloud writes turns and indexes knowledge in the background. */
  async function eventually<T>(read: () => Promise<T>, ready: (value: T) => boolean): Promise<T> {
    const until = Date.now() + world.waitMs;
    for (;;) {
      const value = await read();
      if (ready(value) || Date.now() >= until) return value;
      await new Promise((done) => setTimeout(done, 3000));
    }
  }
  const texts = (memories: { text: string }[]) => memories.map((m) => m.text);

  beforeAll(async () => {
    world = open();
    const mine = await world.maya.datapacks();
    const household = mine.find((d) => d.name === "household" && d.role === "owner")!;
    const own = mine.find((d) => d.name !== "household" && d.role === "owner")!;
    home = await world.maya.startConversation(household.id, "Contract check", "still-holds-contract");
    room = await world.maya.startConversation(own.id, "Contract check", "still-holds-contract-private");
    danielHome = await world.daniel.startConversation(household.id, "Contract check", "still-holds-contract-daniel");
  }, 90_000);

  it("the same session id returns the same conversation", async () => {
    expect(await world.maya.startConversation(home.datapack, "Contract check", "still-holds-contract")).toEqual(home);
  });

  it("keeps a conversation to the account that started it, even in the joint datapack", async () => {
    await expect(world.daniel.startConversation(home.datapack, "Contract check", "still-holds-contract")).rejects.toMatchObject({ code: "not_found", tool: "conversation_create" });
  });

  it("each adult sees the household datapack, and only their own private one", async () => {
    const roles = async (port: MekoPort) => Object.fromEntries((await port.datapacks()).map((d) => [d.id, d.role]));
    expect((await roles(world.maya))[home.datapack]).toBe("owner");
    expect(await roles(world.daniel)).toMatchObject({ [home.datapack]: "maintainer" });
    expect(await roles(world.daniel)).not.toHaveProperty(room.datapack);
  });

  it("a turn keeps its reasoning and plan, both adults can read them back, and a repeat is the same turn", async () => {
    const turn = {
      input: `Review the plan ${word}.`, output: "One piece of advice no longer holds.", seed: `turn-${word}`,
      reasoning: "Synthetic record for a contract check.", plan: ["Recompute the measures.", "Compare them with the premises."],
    };
    const id = await world.maya.addTurn(home, turn);
    expect(await world.maya.addTurn(home, turn)).toBe(id);
    const { seed, ...kept } = turn;
    expect(await eventually(() => world.maya.readTrace(home, id), (t) => t !== null)).toEqual(kept);
    expect(await world.daniel.readTrace(home, id)).toEqual(kept);
  }, 90_000);

  it("the same seed in another conversation is another turn", async () => {
    const other = await world.maya.startConversation(home.datapack, "Contract check", "still-holds-contract-second-plan");
    const turn = { input: `A second plan ${word}.`, output: "Nothing changed.", seed: `twice-${word}`, reasoning: "Synthetic record for a contract check.", plan: ["Compare."] };
    const [first, second] = [await world.maya.addTurn(home, turn), await world.maya.addTurn(other, turn)];
    expect(second).not.toBe(first);
    expect((await eventually(() => world.maya.readTrace(other, second), (t) => t !== null))?.input).toBe(turn.input);
  }, 90_000);

  it("an unknown turn has no trace", async () => {
    expect(await world.maya.readTrace(home, "0".repeat(32))).toBeNull();
  });

  it("a private memory stays behind the wall", async () => {
    const secret = `The private word is ${word}.`;
    await world.maya.remember(room, secret);
    expect(texts(await eventually(() => world.maya.listMemories(room), (all) => texts(all).includes(secret)))).toContain(secret);
    const through = { datapack: room.datapack, conversation: danielHome.conversation };
    await expect(world.daniel.listMemories(through)).rejects.toMatchObject({ code: "access_denied" });
    await expect(world.daniel.listShared(through)).rejects.toMatchObject({ code: "access_denied" });
    await expect(world.daniel.startConversation(room.datapack, "x", "x")).rejects.toMatchObject({ code: "access_denied" });
    expect(await world.daniel.readTrace(room, "0".repeat(32)).catch((e) => e.code)).toBeOneOf([null, "access_denied"]);
  }, 90_000);

  it("in the household a memory is readable before it is shared, and moves when it is promoted", async () => {
    const [draft, shared] = [`Unshared ${word} rent note.`, `Shared ${word} rent is $1,950 a month.`];
    await world.maya.remember(home, draft);
    const id = await world.maya.remember(home, shared);
    const before = await eventually(() => world.daniel.listMemories(danielHome), (all) => texts(all).includes(shared));
    expect(texts(before)).toEqual(expect.arrayContaining([draft, shared]));

    await world.maya.promote(home, [id]);
    expect(await eventually(() => world.daniel.listShared(danielHome), (all) => texts(all).includes(shared))).toContainEqual({ id, text: shared });
    const after = texts(await eventually(() => world.daniel.listMemories(danielHome), (all) => !texts(all).includes(shared)));
    expect(after).toContain(draft);
    expect(after).not.toContain(shared);
    // searches are metered, so this one is asked once
    expect(await world.maya.searchKnowledge(home, `${word} rent`)).toContain(shared);
  }, 180_000);

  it("promoting an unknown memory is an error, not a silent success", async () => {
    await expect(world.maya.promote(home, [randomUUID()])).rejects.toMatchObject({ code: "not_found" });
  });

  it("an artifact comes back byte for byte under its SHA-256", async () => {
    const artifact = { filename: "plan-check.json", contentType: "application/json", body: `{"note":"café ${word}"}` };
    const hash = await world.maya.putArtifact(home, artifact);
    expect(hash).toBe(createHash("sha256").update(artifact.body).digest("hex"));
    expect(await world.maya.putArtifact(home, artifact)).toBe(hash);
    expect(await world.daniel.getArtifact(danielHome, hash)).toEqual(artifact);
  }, 90_000);
});
