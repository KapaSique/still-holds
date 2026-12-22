/** Where a call goes: a datapack, and the conversation Meko traces the call under. */
export interface At {
  datapack: string;
  conversation: string;
}

export interface Datapack {
  id: string;
  name: string;
  role: string;
}

export interface Turn {
  input: string;
  output: string;
  /** Why the reply says what it says. Everyone in the datapack can read it. */
  reasoning: string;
  /** Two to four short steps. */
  plan: string[];
  /** The same seed in the same conversation is the same turn, so a retry never doubles it. */
  seed: string;
}

export interface Trace {
  reasoning: string;
  input: string;
  output: string;
  plan: string[];
}

export interface Memory {
  id: string;
  text: string;
}

export interface Artifact {
  filename: string;
  contentType: string;
  body: string;
}

/**
 * Everything the app asks of Meko, through one account. Two adults are two ports: what one of them
 * may not see is refused by Meko, not hidden by this code.
 */
export interface MekoPort {
  datapacks(): Promise<Datapack[]>;
  /** The same `sessionId` always returns the same conversation. It belongs to one account: the other gets `not_found`. */
  startConversation(datapack: string, title: string, sessionId: string): Promise<At>;
  /** Returns the message id that `readTrace` takes. */
  addTurn(at: At, turn: Turn): Promise<string>;
  /** Stores one sentence, unshared. In a joint datapack a maintainer can already read it. */
  remember(at: At, text: string): Promise<string>;
  /** Makes memories part of the datapack's shared knowledge. One-way. */
  promote(at: At, memoryIds: string[]): Promise<void>;
  /** Memories that are not promoted yet, from every member this account may read. */
  listMemories(at: At): Promise<Memory[]>;
  listShared(at: At): Promise<Memory[]>;
  searchKnowledge(at: At, query: string): Promise<string[]>;
  /** Returns the SHA-256 of the body. The same bytes are stored once. */
  putArtifact(at: At, artifact: Artifact): Promise<string>;
  getArtifact(at: At, hash: string): Promise<Artifact>;
  /** Null while Meko is still writing the turn, or when there is no such turn. */
  readTrace(at: At, messageId: string): Promise<Trace | null>;
  usage(): Usage;
}

export type MekoErrorCode = "access_denied" | "not_found" | "limit_reached" | "busy" | "unreachable" | "rejected";

const EXPLAIN: Record<MekoErrorCode, string> = {
  access_denied: "this account has no access to that datapack",
  not_found: "Meko has no such record",
  limit_reached: "the Meko allowance is used up",
  busy: "Meko asked us to slow down",
  unreachable: "Meko did not answer",
  rejected: "Meko refused the request",
};

/** The message is safe to show: it never carries ids, names or e-mail addresses from Meko's reply. */
export class MekoError extends Error {
  readonly code: MekoErrorCode;
  readonly tool: string;
  constructor(code: MekoErrorCode, tool: string) {
    super(EXPLAIN[code]);
    this.name = "MekoError";
    this.code = code;
    this.tool = tool;
  }
}

/** Why a record is missing from Meko, in words fit for the screen. */
export function explainFailure(error: unknown): string {
  if (error instanceof MekoError) return error.message;
  console.error("Unexpected error while saving to Meko:", error);
  return "something went wrong on our side";
}

/** What Meko's Free plan counts. The allowance is one-time, not monthly. */
export type Metered = "turns" | "memoryAdds" | "searches";
export type Spent = Record<Metered, number>;
export type Usage = Record<Metered, { used: number; limit: number }>;

/** The smaller of the two numbers Meko publishes for each. */
export const FREE_ALLOWANCE: Spent = { turns: 500, memoryAdds: 5000, searches: 500 };

export interface SpentStore {
  load(): Spent;
  save(spent: Spent): void;
}

export function inMemory(spent: Spent = { turns: 0, memoryAdds: 0, searches: 0 }): SpentStore {
  return { load: () => spent, save: (next) => { spent = next; } };
}

/** Counts metered calls before they are sent, failed ones too, and stops at the ceiling. */
export class Meter {
  readonly #store: SpentStore;
  readonly #ceiling: Spent;
  constructor(store: SpentStore = inMemory(), ceiling: Spent = FREE_ALLOWANCE) {
    this.#store = store;
    this.#ceiling = ceiling;
  }

  spend(what: Metered, tool: string): void {
    const spent = this.#store.load();
    if (spent[what] >= this.#ceiling[what]) throw new MekoError("limit_reached", tool);
    this.#store.save({ ...spent, [what]: spent[what] + 1 });
  }

  usage(): Usage {
    const spent = this.#store.load();
    const row = (what: Metered) => ({ used: spent[what], limit: this.#ceiling[what] });
    return { turns: row("turns"), memoryAdds: row("memoryAdds"), searches: row("searches") };
  }
}
