import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { connectCloud, spentFile } from "../src/meko/cloud.ts";
import { inMemory, MekoError, Meter } from "../src/meko/port.ts";
import { StubMeko } from "../src/meko/stub.ts";
import { fakeCloud } from "./fake-cloud.ts";

const turn = { input: "a", output: "b", reasoning: "c", plan: ["d", "e"], seed: "1" };
const file = () => join(mkdtempSync(join(tmpdir(), "still-holds-")), "spent.json");

describe("the spending ceiling", () => {
  it("stops the call that would go over, in the stub and before anything reaches the network", async () => {
    const stub = new StubMeko();
    const pack = stub.addDatapack("household", "Maya");
    const ceiling = { turns: 1, memoryAdds: 1, searches: 0 };
    const wire = vi.fn(fakeCloud(stub.account("Maya")));
    for (const port of [stub.account("Maya", ceiling), connectCloud({ key: "k", meter: new Meter(inMemory(), ceiling), fetch: wire })]) {
      const at = await port.startConversation(pack, "t", "s");
      await port.addTurn(at, turn);
      const sent = wire.mock.calls.length;
      await expect(port.addTurn(at, { ...turn, seed: "2" })).rejects.toMatchObject({ code: "limit_reached" });
      await expect(port.searchKnowledge(at, "x")).rejects.toMatchObject({ code: "limit_reached" });
      expect(wire.mock.calls.length).toBe(sent);
      expect(port.usage()).toMatchObject({ turns: { used: 1, limit: 1 }, searches: { used: 0, limit: 0 } });
    }
  });

  it("counts calls that failed, because Meko may have counted them", async () => {
    const port = connectCloud({ key: "k", meter: new Meter(), fetch: async () => { throw new TypeError("offline"); } });
    await expect(port.addTurn({ datapack: "d", conversation: "c" }, turn)).rejects.toMatchObject({ code: "unreachable" });
    expect(port.usage().turns.used).toBe(1);
  });

  it("survives a restart", () => {
    const path = file();
    new Meter(spentFile(path)).spend("turns", "t");
    new Meter(spentFile(path)).spend("turns", "t");
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({ turns: 2, memoryAdds: 0, searches: 0 });
  });

  it("refuses to start from zero when the count is damaged", () => {
    const path = file();
    for (const broken of ["", "{}", '{"turns":-1,"memoryAdds":0,"searches":0}']) {
      writeFileSync(path, broken);
      expect(() => new Meter(spentFile(path)).spend("turns", "t"), broken).toThrow();
    }
  });
});

describe("what goes wrong on the wire", () => {
  const at = { datapack: "d", conversation: "c" };
  const reply = (status: number, body: string, type = "application/json") =>
    connectCloud({ key: "secret-key", meter: new Meter(), fetch: async () => new Response(body, { status, headers: { "content-type": type } }) });

  it.each([
    [401, "{}", "access_denied"], [402, "{}", "limit_reached"], [429, "retry in 1s, rate limit", "busy"], [403, "access limited to members", "access_denied"],
    [500, "oops", "unreachable"], [503, "Worker exceeded resource limits", "unreachable"], [429, "monthly quota used", "limit_reached"], [502, "<html>", "unreachable"], [200, "<html>", "rejected"], [400, "{}", "rejected"],
  ])("HTTP %i %s is %s", async (status, body, code) => {
    await expect(reply(status, body).listShared(at)).rejects.toMatchObject({ code });
  });

  it("never repeats Meko's own words, which can carry names, addresses and ids", async () => {
    const stub = new StubMeko();
    const closed = stub.addDatapack("private", "Maya");
    const port = connectCloud({ key: "secret-key", meter: new Meter(), fetch: fakeCloud(stub.account("Daniel"), "Real Name") });
    const error = await port.startConversation(closed, "t", "s").catch((e) => e);
    expect(error).toBeInstanceOf(MekoError);
    expect(`${error.stack}${JSON.stringify(error)}`).not.toMatch(/Real Name|secret-key|@example/);
    expect(error.message).toBe("this account has no access to that datapack");
  });

  it("opens a new MCP session once when the old one expired", async () => {
    const stub = new StubMeko();
    const pack = stub.addDatapack("household", "Maya");
    const wire = fakeCloud(stub.account("Maya"));
    let expired = true;
    const port = connectCloud({
      key: "k", meter: new Meter(),
      fetch: async (url, init) => {
        if (expired && String(init?.body).includes("tools/call")) { expired = false; return new Response("gone", { status: 404 }); }
        return wire(url, init);
      },
    });
    expect(await port.startConversation(pack, "t", "s")).toMatchObject({ datapack: pack });
  });

  it("tries to connect again after Meko was down", async () => {
    const stub = new StubMeko();
    const pack = stub.addDatapack("household", "Maya");
    const port = connectCloud({ key: "k", meter: new Meter(), fetch: fakeCloud(stub.account("Maya")) });
    stub.down = true;
    await expect(port.startConversation(pack, "t", "s")).rejects.toMatchObject({ code: "unreachable" });
    stub.down = false;
    expect(await port.startConversation(pack, "t", "s")).toMatchObject({ datapack: pack });
  });

  it("reads the plan of a trace whose steps do not include our own call, as two live ones did", async () => {
    const decision_trace = { reasoning: "c", plan: ["d", "e"], processing_steps: [{ detail: "8 calls" }, { tool_args: { text_len: 31 } }] };
    const port = connectCloud({ key: "k", meter: new Meter(), fetch: async () => Response.json({ data: { decision_trace } }) });
    expect(await port.readTrace({ datapack: "p", conversation: "c" }, "m")).toEqual({ reasoning: "c", plan: ["d", "e"], input: "", output: "" });
  });
});
