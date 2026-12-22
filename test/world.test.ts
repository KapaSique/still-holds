import { describe, expect, it } from "vitest";
import { modeFrom, openWorld } from "../src/world.ts";

describe("choosing the Meko", () => {
  const both = { MEKO_KEY_MAYA: "a", MEKO_KEY_DANIEL: "b" };

  it("needs both keys for the real one", () => {
    expect(modeFrom({})).toBe("stand-in");
    expect(modeFrom({ MEKO_KEY_MAYA: "", MEKO_KEY_DANIEL: "" })).toBe("stand-in");
    expect(modeFrom(both)).toBe("cloud");
    expect(() => modeFrom({ MEKO_KEY_MAYA: "a" })).toThrow(/both/);
    expect(modeFrom(both, true)).toBe("stand-in");
  });

  it("starts the stand-in with an empty house and no model", async () => {
    const world = await openWorld({}, "stand-in");
    expect(world).toMatchObject({ mode: "stand-in", hasWriter: false });
    expect(await world.home.timeline()).toEqual([]);
    await world.db.close();
  });

  it("offline means without Claude too, even with a key around", async () => {
    const env = { ANTHROPIC_API_KEY: "made-up" };
    for (const [offline, hasWriter] of [[true, false], [false, true]] as const) {
      const world = await openWorld(env, "stand-in", { offline });
      expect(world.hasWriter).toBe(hasWriter);
      await world.db.close();
    }
  });
});
