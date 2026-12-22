import { createHash, randomUUID } from "node:crypto";
import {
  type Artifact, type At, FREE_ALLOWANCE, inMemory, MekoError, type MekoErrorCode, type MekoPort, type Memory, Meter, type Spent, type Trace,
} from "./port.ts";

interface Pack {
  id: string;
  name: string;
  roles: Map<string, "owner" | "maintainer">;
  conversations: Map<string, { sessionId: string; title: string; startedBy: string; turns: Map<string, Trace> }>;
  memories: (Memory & { by: string })[];
  shared: Memory[];
  artifacts: Map<string, Artifact>;
}

const hex = (text: string) => createHash("sha256").update(text).digest("hex");
const words = (text: string) => new Set(text.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []);

/**
 * Meko in memory, for running without keys or network. It keeps the rules seen on the real service:
 * a private datapack is closed to other accounts, a maintainer reads unshared memories in a joint one,
 * a saved turn turns into a memory by itself, and the Free allowance runs out.
 */
export class StubMeko {
  readonly #packs = new Map<string, Pack>();
  /** Set to make every call fail, as if Meko were down. */
  down = false;

  addDatapack(name: string, owner: string, maintainers: string[] = []): string {
    const id = randomUUID();
    this.#packs.set(id, {
      id, name, roles: new Map([[owner, "owner"], ...maintainers.map((m) => [m, "maintainer"] as const)]),
      conversations: new Map(), memories: [], shared: [], artifacts: new Map(),
    });
    return id;
  }

  /** Everything stored in a datapack, as text. Leak tests read this instead of trusting the API. */
  dump(datapack: string): string {
    return JSON.stringify(this.#packs.get(datapack), (_, value) => (value instanceof Map ? [...value] : value));
  }

  account(name: string, ceiling: Spent = FREE_ALLOWANCE): MekoPort {
    const meter = new Meter(inMemory(), ceiling);
    const fail = (code: MekoErrorCode, tool: string): never => { throw new MekoError(code, tool); };
    const reach = (tool: string) => { if (this.down) fail("unreachable", tool); };
    const open = (tool: string, datapack: string): Pack => {
      reach(tool);
      const pack = this.#packs.get(datapack);
      return pack?.roles.has(name) ? pack : fail("access_denied", tool);
    };
    const inside = (tool: string, at: At) => {
      const pack = open(tool, at.datapack);
      const conversation = pack.conversations.get(at.conversation) ?? fail("not_found", tool);
      return { pack, conversation };
    };
    const plain = ({ id, text }: Memory): Memory => ({ id, text });

    return {
      datapacks: async () => {
        reach("datapacks");
        return [...this.#packs.values()].filter((p) => p.roles.has(name)).map((p) => ({ id: p.id, name: p.name, role: p.roles.get(name)! }));
      },
      startConversation: async (datapack, title, sessionId) => {
        const pack = open("conversation_create", datapack);
        const id = hex(`${datapack}/${sessionId}`).slice(0, 32);
        const taken = pack.conversations.get(id);
        // seen live: the id does not depend on who asks, and somebody else's conversation is "not found"
        if (taken && taken.startedBy !== name) fail("not_found", "conversation_create");
        if (!taken) pack.conversations.set(id, { sessionId, title, startedBy: name, turns: new Map() });
        return { datapack, conversation: id };
      },
      addTurn: async (at, { seed, ...turn }) => {
        meter.spend("turns", "conversation_add_message");
        const { pack, conversation } = inside("conversation_add_message", at);
        const id = hex(`${at.conversation}/${seed}`).slice(0, 32);
        if (!conversation.turns.has(id)) {
          conversation.turns.set(id, turn);
          pack.memories.push({ id: randomUUID(), text: turn.input, by: name });
        }
        return id;
      },
      remember: async (at, text) => {
        meter.spend("memoryAdds", "memory_add");
        const { pack } = inside("memory_add", at);
        const id = randomUUID();
        pack.memories.push({ id, text, by: name });
        return id;
      },
      promote: async (at, ids) => {
        const { pack } = inside("memory_promote", at);
        const chosen = pack.memories.filter((m) => ids.includes(m.id));
        pack.memories = pack.memories.filter((m) => !ids.includes(m.id));
        pack.shared.push(...chosen.map(plain));
        if (chosen.length < new Set(ids).size) fail("not_found", "memory_promote");
      },
      listMemories: async (at) => inside("memory_get_all", at).pack.memories.map(plain),
      listShared: async (at) => inside("memory_get_all", at).pack.shared.map(plain),
      searchKnowledge: async (at, query) => {
        meter.spend("searches", "knowledgebase_search");
        const wanted = words(query);
        return inside("knowledgebase_search", at).pack.shared
          .map((m) => ({ text: m.text, hits: [...words(m.text)].filter((w) => wanted.has(w)).length }))
          .filter((m) => m.hits > 0).sort((a, b) => b.hits - a.hits).slice(0, 10).map((m) => m.text);
      },
      putArtifact: async (at, artifact) => {
        const hash = hex(artifact.body);
        const { artifacts } = inside("artifact_put", at).pack;
        if (!artifacts.has(hash)) artifacts.set(hash, { ...artifact });
        return hash;
      },
      getArtifact: async (at, hash) => {
        const found = inside("artifact_get", at).pack.artifacts.get(hash) ?? fail("not_found", "artifact_get");
        return { ...found };
      },
      readTrace: async (at, messageId) => {
        const turn = open("decision-trace", at.datapack).conversations.get(at.conversation)?.turns.get(messageId);
        return turn ? { ...turn } : null;
      },
      usage: () => meter.usage(),
    };
  }
}
