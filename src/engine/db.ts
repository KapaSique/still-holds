import { readFileSync } from "node:fs";
import { PGlite, types as pgliteTypes } from "@electric-sql/pglite";
import pg from "pg";

export interface Db {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  exec(sql: string): Promise<void>;
  close(): Promise<void>;
}

const SCHEMA = readFileSync(new URL("./schema.sql", import.meta.url), "utf8");
const asText = (value: string) => value;

/**
 * Opens the planner's database and installs the schema.
 * `postgres://…` connects to a server, any other string is a folder for the embedded database,
 * and nothing at all keeps it in memory.
 */
export async function openDb(url?: string): Promise<Db> {
  const db = url && /^postgres(ql)?:\/\//.test(url) ? await connectServer(url) : await openEmbedded(url);
  await db.exec(SCHEMA);
  return db;
}

async function openEmbedded(dataDir?: string): Promise<Db> {
  const lite = await PGlite.create({
    dataDir,
    parsers: { [pgliteTypes.NUMERIC]: Number, [pgliteTypes.DATE]: asText },
  });
  return {
    query: async <T>(sql: string, params: unknown[] = []) => (await lite.query<T>(sql, params)).rows,
    exec: async (sql) => void (await lite.exec(sql)),
    close: () => lite.close(),
  };
}

async function connectServer(connectionString: string): Promise<Db> {
  const { NUMERIC, DATE } = pg.types.builtins;
  const pool = new pg.Pool({
    connectionString,
    types: {
      getTypeParser: ((oid: number, format?: "text" | "binary") =>
        oid === NUMERIC ? Number : oid === DATE ? asText : pg.types.getTypeParser(oid, format as "text")) as typeof pg.types.getTypeParser,
    },
  });
  return {
    query: async <T>(sql: string, params: unknown[] = []) => (await pool.query(sql, params)).rows as T[],
    exec: async (sql) => void (await pool.query(sql)),
    close: () => pool.end(),
  };
}
