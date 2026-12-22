import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { type At, type MekoPort, MekoError, type MekoErrorCode, type Memory, type Meter, type Spent, type SpentStore } from "./port.ts";

export interface CloudOptions {
  key: string;
  /** Required on purpose: a live connection without a spending count must not be possible. */
  meter: Meter;
  fetch?: typeof fetch;
  timeoutMs?: number;
  mcpUrl?: string;
  apiUrl?: string;
}

const AGENT = "still_holds";
const PAGE = 100;

type Json = Record<string, any>;

function codeFor(status: number, code = "", detail = ""): MekoErrorCode {
  const said = `${code} ${detail}`.toLowerCase();
  // "limit" alone is not enough: rate limits, page limits and "access limited" say it too
  if (status === 402 || /limit[_ ](exceeded|reached)|(plan|usage|storage)[_ ]limit|quota/.test(said) && status < 500) return "limit_reached";
  if (status === 429) return "busy";
  if (status === 401 || status === 403 || /access_denied|forbidden|datapack not found/.test(said)) return "access_denied";
  if (status === 404 || /not_found|not found/.test(said)) return "not_found";
  return status >= 500 ? "unreachable" : "rejected";
}

/** One Meko Cloud account: MCP for the tools, REST for the two things its tools do not offer. */
export function connectCloud(options: CloudOptions): MekoPort {
  const { key, meter } = options;
  const send = options.fetch ?? fetch;
  const mcpUrl = options.mcpUrl ?? "https://mcp.mekodata.ai/mcp";
  const apiUrl = options.apiUrl ?? "https://api.mekodata.ai/api/v1";
  const headers = { Authorization: `Bearer ${key}`, "User-Agent": "still-holds/0.1", "Content-Type": "application/json" };
  let session: Promise<string | null> | undefined;
  let lastId = 0;

  async function http(tool: string, url: string, init: RequestInit): Promise<{ status: number; headers: Headers; text: string }> {
    try {
      const res = await send(url, { ...init, signal: AbortSignal.timeout(options.timeoutMs ?? 30_000) });
      return { status: res.status, headers: res.headers, text: await res.text() };
    } catch {
      throw new MekoError("unreachable", tool);
    }
  }

  const post = (tool: string, sessionId: string | null, message: Json) => http(tool, mcpUrl, {
    method: "POST",
    headers: { ...headers, Accept: "application/json, text/event-stream", ...(sessionId ? { "Mcp-Session-Id": sessionId } : {}) },
    body: JSON.stringify({ jsonrpc: "2.0", ...message }),
  });

  function parse(tool: string, text: string): Json {
    try {
      return JSON.parse(text);
    } catch {
      throw new MekoError("rejected", tool);
    }
  }

  /** The reply comes as plain JSON or as server-sent `data:` lines. */
  function resultOf(tool: string, id: number, reply: { status: number; headers: Headers; text: string }): Json {
    if (reply.status >= 300) throw new MekoError(codeFor(reply.status, "", reply.text), tool);
    const streamed = (reply.headers.get("content-type") ?? "").includes("event-stream");
    const messages = streamed
      ? reply.text.split(/\r?\n/).filter((line) => line.startsWith("data:")).map((line) => parse(tool, line.slice(5)))
      : [parse(tool, reply.text)];
    const message = messages.find((m) => m.id === id);
    if (!message?.result) throw new MekoError(codeFor(200, "", message?.error?.message), tool);
    return message.result;
  }

  async function initialize(): Promise<string | null> {
    const id = ++lastId;
    const reply = await post("initialize", null, {
      id, method: "initialize",
      params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "still-holds", version: "0.1" } },
    });
    resultOf("initialize", id, reply);
    const sessionId = reply.headers.get("mcp-session-id");
    await post("initialize", sessionId, { method: "notifications/initialized", params: {} });
    return sessionId;
  }

  function connected(): Promise<string | null> {
    const opening = session ??= initialize();
    opening.catch(() => { if (session === opening) session = undefined; });
    return opening;
  }

  async function call(tool: string, args: Json, retry = true): Promise<Json> {
    const opened = connected();
    const sessionId = await opened;
    const id = ++lastId;
    const reply = await post(tool, sessionId, { id, method: "tools/call", params: { name: tool, arguments: { agent_id: AGENT, ...args } } });
    if (reply.status === 404 && sessionId && retry) {
      // the MCP session expired; the call was not run
      if (session === opened) session = undefined;
      return call(tool, args, false);
    }
    const result = resultOf(tool, id, reply);
    const text = (result.content ?? []).map((c: Json) => c.text ?? "").join("");
    if (result.isError) throw new MekoError(codeFor(200, "", text), tool);
    // Meko reports its own errors inside a successful reply
    const data = parse(tool, text);
    if (data.error) throw new MekoError(codeFor(200, String(data.error), String(data.detail ?? "")), tool);
    return data;
  }

  async function get(tool: string, path: string): Promise<Json> {
    const reply = await http(tool, `${apiUrl}${path}`, { headers });
    if (reply.status >= 300) throw new MekoError(codeFor(reply.status, "", reply.text), tool);
    return parse(tool, reply.text).data;
  }

  const place = (at: At) => ({ datapack_id: at.datapack, conversation_id: at.conversation });

  async function listAll(at: At, promoted: boolean): Promise<Memory[]> {
    const all: Memory[] = [];
    for (let page = 1, pages = 1; page <= pages; page++) {
      const data = await call("memory_get_all", { ...place(at), promoted, page, page_size: PAGE });
      // the rows also carry members' names and addresses; they stop here
      for (const row of data[promoted ? "promoted_memories" : "memories"] ?? []) all.push({ id: row.id, text: row.data });
      pages = data.total_pages ?? 1;
    }
    return all;
  }

  function required(value: unknown, tool: string): string {
    if (typeof value !== "string" || !value) throw new MekoError("rejected", tool);
    return value;
  }

  return {
    // the cloud's datapack_list wants a conversation, so the list comes from REST
    datapacks: async () => (await get("datapacks", "/datapacks?limit=100")).items
      .map((d: Json) => ({ id: d.datapack_id, name: d.datapack_name, role: d.grant })),
    startConversation: async (datapack, title, sessionId) => {
      const { id } = await call("conversation_create", { datapack_id: datapack, title, session_id: sessionId });
      return { datapack, conversation: required(id, "conversation_create") };
    },
    addTurn: async (at, turn) => {
      meter.spend("turns", "conversation_add_message");
      // Meko makes the message id from the seed alone: without the conversation in it, a second plan
      // in the same accounts gets the ids of the first, and its traces never appear
      const seed = `${at.conversation}/${turn.seed}`;
      return required((await call("conversation_add_message", { ...place(at), ...turn, seed })).message_id, "conversation_add_message");
    },
    remember: async (at, text) => {
      meter.spend("memoryAdds", "memory_add");
      return required((await call("memory_add", { ...place(at), text })).results?.[0]?.id, "memory_add");
    },
    promote: async (at, memoryIds) => {
      const { inserted_ids = [], updated_ids = [] } = await call("memory_promote", { ...place(at), memory_ids: memoryIds });
      const done = new Set([...inserted_ids, ...updated_ids]);
      if (memoryIds.some((id) => !done.has(id))) throw new MekoError("not_found", "memory_promote");
    },
    listMemories: (at) => listAll(at, false),
    listShared: (at) => listAll(at, true),
    searchKnowledge: async (at, query) => {
      meter.spend("searches", "knowledgebase_search");
      return (await call("knowledgebase_search", { ...place(at), query })).results.map((r: Json) => r.chunk_text);
    },
    putArtifact: async (at, { filename, contentType, body }) => {
      const data = await call("artifact_put", {
        ...place(at), filename, content_type: contentType, content_base64: Buffer.from(body, "utf8").toString("base64"),
      });
      return required(data.content_hash, "artifact_put");
    },
    getArtifact: async (at, hash) => {
      const data = await call("artifact_get", { ...place(at), content_hash: hash });
      const body = Buffer.from(required(data.content_base64, "artifact_get"), "base64").toString("utf8");
      return { filename: data.filename, contentType: data.content_type, body };
    },
    readTrace: async (at, messageId) => {
      try {
        const { decision_trace: trace } = await get("decision-trace",
          `/datapacks/${at.datapack}/conversations/${at.conversation}/messages/${messageId}/decision-trace`);
        // the question and the answer are only among the steps, and Meko does not always list ours
        const saved = trace.processing_steps?.find((s: Json) => s.tool_args?.output !== undefined)?.tool_args ?? {};
        return { reasoning: trace.reasoning ?? "", input: saved.input ?? "", output: saved.output ?? "", plan: trace.plan ?? saved.plan ?? [] };
      } catch (error) {
        if (error instanceof MekoError && error.code === "not_found") return null;
        throw error;
      }
    },
    usage: () => meter.usage(),
  };
}

/**
 * Remembers what an account has spent. Meko gives no way to read it with an API key, and the allowance
 * never refills, so a damaged file is an error, never a fresh start from zero.
 */
export function spentFile(path: string): SpentStore {
  return {
    load(): Spent {
      let text: string;
      try {
        text = readFileSync(path, "utf8");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return { turns: 0, memoryAdds: 0, searches: 0 };
        throw error;
      }
      const { turns, memoryAdds, searches } = JSON.parse(text) as Spent;
      if (![turns, memoryAdds, searches].every((n) => Number.isInteger(n) && n >= 0)) throw new Error(`${path} does not hold a usage count`);
      return { turns, memoryAdds, searches };
    },
    save(spent) {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(`${path}.tmp`, `${JSON.stringify(spent, null, 2)}\n`);
      renameSync(`${path}.tmp`, path);
    },
  };
}
