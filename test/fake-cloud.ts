import { readFileSync } from "node:fs";
import { MekoError, type MekoPort } from "../src/meko/port.ts";

const TOOLS: Record<string, { required: string[]; accepts: string[] }> =
  JSON.parse(readFileSync(new URL("./fixtures/meko-tools.json", import.meta.url), "utf8"));

const ERROR_CODE = { access_denied: "datapack_access_denied", not_found: "not_found", limit_reached: "plan_limit", busy: "x", unreachable: "x", rejected: "x" };

/**
 * Meko Cloud's wire format in front of a stub account: argument checks from the real tool list and
 * reply shapes recorded on the live service. It lets the contract run through the cloud adapter for free.
 */
export function fakeCloud(account: MekoPort, name = "Someone Real"): typeof fetch {
  const who = { user_name: name, user_email: `${name}@example.com` };
  const seeds = new Map<string, Promise<string>>();
  const tools: Record<string, (a: any) => Promise<unknown>> = {
    conversation_create: async (a) => ({ id: (await account.startConversation(a.datapack_id, a.title, a.session_id)).conversation }),
    conversation_add_message: async (a) => {
      // seen live: the seed alone makes the id. Used again in another conversation of the datapack it returns
      // the old id, still says "accepted", and the new conversation never gets the turn
      const seed = `${a.datapack_id}/${a.seed}`;
      const id = seeds.get(seed) ?? account.addTurn(at(a), a);
      seeds.set(seed, id);
      id.catch(() => seeds.delete(seed));
      return { status: "accepted", message_id: await id, conversation_id: a.conversation_id };
    },
    memory_add: async (a) => ({ results: [{ id: await account.remember(at(a), a.text), memory: a.text, event: "ADD", actor_id: null, role: "user" }] }),
    memory_promote: async (a) => (await account.promote(at(a), a.memory_ids), { inserted_ids: a.memory_ids, updated_ids: [], not_found_ids: [] }),
    memory_get_all: async (a) => {
      const all = a.promoted ? await account.listShared(at(a)) : await account.listMemories(at(a));
      const size = Math.min(a.page_size, 2); // a small page, so that paging is exercised
      const rows = all.slice((a.page - 1) * size, a.page * size).map((m) => ({ id: m.id, data: m.text, ...who }));
      return { [a.promoted ? "promoted_memories" : "memories"]: rows, total: all.length, page: a.page, total_pages: Math.ceil(all.length / size) || 1, authors: [who] };
    },
    knowledgebase_search: async (a) => {
      const found = await account.searchKnowledge(at(a), a.query);
      return { results: found.map((chunk_text) => ({ chunk_text, metadata_filters: { source: "memory" }, match_type: "hybrid" })), count: found.length };
    },
    artifact_put: async (a) => ({
      content_hash: await account.putArtifact(at(a), { filename: a.filename, contentType: a.content_type, body: Buffer.from(a.content_base64, "base64").toString() }),
    }),
    artifact_get: async (a) => {
      const found = await account.getArtifact(at(a), a.content_hash);
      return { filename: found.filename, content_type: found.contentType, content_base64: Buffer.from(found.body).toString("base64") };
    },
  };

  return async (url, init) => {
    const { pathname } = new URL(String(url));
    if (!new Headers(init?.headers).get("user-agent")) return json(403, { error: "no user agent" });
    try {
      if (pathname.endsWith("/datapacks")) {
        const items = (await account.datapacks()).map((d) => ({ datapack_id: d.id, datapack_name: d.name, grant: d.role, datapack_owner_name: name }));
        return json(200, { data: { items, has_more: false } });
      }
      const trace = pathname.match(/datapacks\/([^/]+)\/conversations\/([^/]+)\/messages\/([^/]+)\/decision-trace$/);
      if (trace) {
        const turn = await account.readTrace({ datapack: trace[1]!, conversation: trace[2]! }, trace[3]!);
        if (!turn) return json(404, { data: null, error: { code: "NOT_FOUND", message: "message not found" } });
        const { reasoning, ...rest } = turn;
        const steps = [{ name: "llm", detail: "2 calls" }, { name: "conversation_add_message", tool_args: { reasoning, ...rest } }];
        return json(200, { data: { decision_trace: { message_id: trace[3], reasoning, plan: rest.plan, processing_steps: steps } } });
      }
      const { id, method, params } = JSON.parse(String(init?.body));
      if (method === "initialize") return stream({ jsonrpc: "2.0", id, result: { serverInfo: { name: "Meko" } } });
      if (id === undefined) return new Response(null, { status: 202 });
      const spec = TOOLS[params.name]!;
      const given = Object.keys(params.arguments);
      const bad = given.filter((k) => !spec.accepts.includes(k)).concat(spec.required.filter((k) => !given.includes(k)));
      if (bad.length) return stream({ jsonrpc: "2.0", id, result: { isError: true, content: [{ type: "text", text: `bad arguments for ${params.name}: ${bad}` }] } });
      const reply = await tools[params.name]!(params.arguments).catch((e) => {
        if (e instanceof MekoError && e.code !== "unreachable") return { error: ERROR_CODE[e.code], detail: `account of ${name} was refused` };
        throw e;
      });
      return stream({ jsonrpc: "2.0", id, result: { isError: false, content: [{ type: "text", text: JSON.stringify(reply) }] } });
    } catch (error) {
      if (error instanceof MekoError && error.code === "access_denied") return json(404, { data: null, error: { code: "NOT_FOUND", message: "datapack not found" } });
      throw error;
    }
  };
}

const at = (a: any) => ({ datapack: a.datapack_id, conversation: a.conversation_id });
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const stream = (message: unknown) => new Response(`event: message\ndata: ${JSON.stringify(message)}\n\n`,
  { status: 200, headers: { "content-type": "text/event-stream", "mcp-session-id": "s1" } });
