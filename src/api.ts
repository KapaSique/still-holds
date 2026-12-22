import { randomUUID } from "node:crypto";
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { z } from "zod";
import { measure, ruleFor } from "./agents/templates.ts";
import type { Db } from "./engine/db.ts";
import type { WhyCard } from "./engine/types.ts";
import { DISCLAIMER, type Household, type SessionReport, ShareError } from "./household.ts";
import { playSession } from "./story/play.ts";
import { LINES, OPENINGS, type StoryLine } from "./story/private.ts";
import type { CardView, HomeView, Line, PlanView, RoomView, SessionView, StatusView, WhyView } from "./views.ts";

export interface World {
  db: Db;
  home: Household;
  /** `stand-in` keeps Meko in memory; `cloud` spends the one-time allowance of two real accounts. */
  mode: "stand-in" | "cloud";
  hasWriter: boolean;
}

export type Api = ReturnType<typeof createApi>;

const PEOPLE = ["Maya", "Daniel"];
const LAST = OPENINGS.length;

class Refusal extends Error {
  readonly status: ContentfulStatusCode;
  constructor(status: ContentfulStatusCode, message: string) {
    super(message);
    this.status = status;
  }
}

const text = z.string().trim().min(1).max(2000);
const money = z.number().min(0).max(1_000_000);
const day = z.iso.date();
const Approved = z.object({ text: z.string().max(2000), value: money.optional() });

const inWords = (card: WhyCard): CardView => ({
  ...card,
  measureBefore: measure(card.metric, card.value_before),
  measureAfter: measure(card.metric, card.value_after),
  premises: card.premises.map((p) => ({ ...p, rule: ruleFor(p), beforeText: measure(p.metric, p.before), afterText: measure(p.metric, p.after) })),
});

async function read<T extends z.ZodType>(c: Context, shape: T): Promise<z.infer<T>> {
  const parsed = shape.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) throw new Refusal(400, "The app could not read that request.");
  return parsed.data;
}

/**
 * Everything the screens ask for. A person is whoever signed in: no request says for whom it speaks,
 * because the name opens that person's private room.
 */
export function createApi(first: World, restart?: () => Promise<World>) {
  let world = first;
  /** The talk itself lives here; what matters from it is in each person's private datapack. */
  let talks = new Map<string, Line[]>();
  const signedIn = new Map<string, string>();
  const canRestart = first.mode === "stand-in" && restart !== undefined;
  let playing: Promise<unknown> = Promise.resolve();

  const talk = (person: string) => {
    const lines = talks.get(person) ?? [];
    talks.set(person, lines);
    return lines;
  };

  async function say(person: string, session: number, said: string) {
    const lines = talk(person);
    const heard = await world.home.hear(person, session, said);
    lines.push({ from: person, text: said }, { from: "assistant", text: heard.reply });
    return heard;
  }

  async function sessions(): Promise<SessionView[]> {
    const opened = await world.home.timeline();
    const next = opened.every((s) => s.reviewed) ? opened.length + 1 : null;
    return OPENINGS.map(({ session, date, title }, i) => {
      const found = opened[i];
      if (found) return { ...found, status: found.reviewed ? "reviewed" : "open" };
      return { session, date, title, status: session === next ? "next" : "later", reviewed: false, hash: null, previous: null, saved: false, shared: [], verdicts: [] };
    });
  }

  async function overview(person: string): Promise<HomeView> {
    const { saving, missing } = await world.home.unsaved();
    return {
      person, saving, unsaved: missing,
      // read after the line above, so "saved" is never older than "nothing is missing"
      sessions: await sessions(),
      /** Their own cards only: how many the other adult has is private too. */
      waiting: world.home.cardsFor(person).filter((c) => c.status === "proposed").length,
    };
  }

  async function room(person: string, notice: string | null = null): Promise<RoomView> {
    const lines = talk(person);
    const open = (await sessions()).findLast((s) => s.status === "open");
    const wasSaid = (l: StoryLine) => lines.some((said) => said.from === person && said.text === l.says);
    const own = LINES.filter((l) => l.person === person);
    const prepared = own.find((l) => l.session === open?.session && !wasSaid(l));
    const notes = await world.home.privateNotes(person);
    return { person, session: open?.session ?? null, lines, cards: world.home.cardsFor(person), kept: notes.kept, suggestion: prepared?.says ?? null, example: own.findLast(wasSaid)?.asks ?? null, notice: notice ?? notes.notice };
  }

  const plan = async (report: SessionReport): Promise<PlanView> => ({
    ...report, advice: report.advice.map((a) => ({ ...a, card: inWords(a.card) })), decisions: await world.home.decisions(report.session),
  });

  /** The number in the address, if that check-in exists and is in the wanted state. */
  async function numbered(c: Context, wanted: "reviewed" | "open" | "any") {
    const n = Number(c.req.param("n"));
    const found = (await sessions()).find((s) => s.session === n);
    if (!found) throw new Refusal(404, `There are only ${LAST} check-ins.`);
    if (wanted === "reviewed" && found.status !== "reviewed") throw new Refusal(409, "This check-in was not reviewed yet.");
    if (wanted === "open" && (found.status === "next" || found.status === "later")) throw new Refusal(409, "Open this check-in first.");
    return found;
  }

  const api = new Hono<{ Variables: { person: string; token: string } }>().basePath("/api");
  api.use(bodyLimit({ maxSize: 64 * 1024 }));

  api.onError((error, c) => {
    if (error instanceof Refusal) return c.json({ error: error.message }, error.status);
    if (error instanceof ShareError) return c.json({ error: error.message }, 409);
    console.error(`${c.req.method} ${c.req.path}:`, error);
    return c.json({ error: "That did not work on our side. Try again." }, 500);
  });
  api.notFound((c) => c.json({ error: "There is nothing at this address." }, 404));

  api.get("/status", (c) => c.json({ disclaimer: DISCLAIMER, people: PEOPLE, mode: world.mode, hasWriter: world.hasWriter, canRestart } satisfies StatusView));

  api.post("/enter", async (c) => {
    const { person } = await read(c, z.object({ person: z.enum(PEOPLE as [string, ...string[]]) }));
    const token = randomUUID();
    signedIn.set(token, person);
    return c.json({ token, person });
  });

  api.use(async (c, next) => {
    const token = c.req.header("authorization")?.replace(/^Bearer /, "") ?? "";
    const person = signedIn.get(token);
    if (!person) throw new Refusal(401, "Choose who you are first.");
    c.set("person", person);
    c.set("token", token);
    await next();
  });

  api.post("/leave", (c) => {
    signedIn.delete(c.get("token"));
    return c.json({});
  });

  api.get("/home", async (c) => c.json(await overview(c.get("person"))));

  // --- check-ins and the plan ----------------------------------------------------------------------

  api.post("/sessions/:n/open", async (c) => {
    const { session, status } = await numbered(c, "any");
    if (status === "later") throw new Refusal(409, "Finish the earlier check-in first.");
    if (status === "next") {
      await world.home.openSession(OPENINGS[session - 1]!, { save: false });
      world.home.saveLater();
    }
    return c.json(await overview(c.get("person")));
  });

  api.post("/sessions/:n/review", async (c) => {
    const report = await world.home.review((await numbered(c, "open")).session, { save: false });
    world.home.saveLater();
    return c.json(await plan(report));
  });

  api.get("/sessions/:n/plan", async (c) => c.json(await plan(await world.home.review((await numbered(c, "reviewed")).session, { save: false }))));

  // Opening, sharing and reviewing save by themselves, after the answer. This waits for all of it, or tries again.
  api.post("/save", async (c) => c.json({ notice: await world.home.save() }));

  api.post("/sessions/:n/decide", async (c) => {
    const { session } = await numbered(c, "reviewed");
    const decision = await read(c, z.object({ kind: z.string().max(40), choice: z.enum(["accepted", "declined"]), reason: text.max(200) }));
    await world.home.decide(session, c.get("person"), decision);
    return c.json({ decisions: await world.home.decisions(session) });
  });

  api.get("/sessions/:n/why/:kind", async (c) => {
    const { session } = await numbered(c, "reviewed");
    const found = await world.home.explain(session, c.req.param("kind"));
    if (!found) throw new Refusal(404, "This check-in says nothing about that advice.");
    const { card, proof } = found;
    return c.json({ ...inWords(card), proof, trace: await world.home.trace(session, card.kind, c.get("person")) } satisfies WhyView);
  });

  api.get("/sessions/:n/file", async (c) => c.json(await world.home.planFile((await numbered(c, "reviewed")).session, c.get("person"))));

  // --- the private room ----------------------------------------------------------------------------

  api.get("/room", async (c) => c.json(await room(c.get("person"))));

  api.post("/room/say", async (c) => {
    const said = await read(c, z.object({ text }));
    const last = (await world.home.timeline()).at(-1);
    if (!last) throw new Refusal(409, "Open the first check-in, then talk to your assistant.");
    const person = c.get("person");
    const { notice } = await say(person, last.session, said.text);
    return c.json(await room(person, notice));
  });

  api.post("/room/ask", async (c) => {
    const { question } = await read(c, z.object({ question: text }));
    const person = c.get("person");
    const { answer, found } = await world.home.ask(person, question);
    talk(person).push({ from: person, text: question }, { from: "assistant", text: answer, found });
    return c.json(await room(person));
  });

  api.post("/room/cards/:id/check", async (c) => c.json(await world.home.check(c.req.param("id"), c.get("person"), await read(c, Approved))));

  api.post("/room/cards/:id/share", async (c) => {
    await world.home.share(c.req.param("id"), c.get("person"), await read(c, Approved), { save: false });
    world.home.saveLater();
    return c.json(await room(c.get("person")));
  });

  api.post("/room/cards/:id/decline", async (c) => {
    await world.home.decline(c.req.param("id"), c.get("person"));
    return c.json(await room(c.get("person")));
  });

  // --- what if -------------------------------------------------------------------------------------

  api.get("/what-if", async (c) => c.json(await world.home.whatIfStart()));

  api.post("/what-if", async (c) => {
    const { changes, follow } = await read(c, z.object({
      changes: z.array(z.object({ id: z.string().max(80), value: money.optional(), startsOn: day.optional(), endsOn: day.nullable().optional() })).max(30),
      follow: z.array(z.string().max(40)).max(11),
    }));
    try {
      return c.json(await world.home.whatIf(changes, follow));
    } catch (error) {
      if (error instanceof RangeError) throw new Refusal(400, "One of these facts cannot be changed here.");
      throw error;
    }
  });

  // --- the prepared story --------------------------------------------------------------------------

  api.post("/story", async (c) => {
    if (world.mode !== "stand-in") throw new Refusal(409, "The prepared story plays only without real Meko accounts.");
    const { through } = await read(c, z.object({ through: z.number().int().min(1).max(LAST) }));
    const turn = playing.then(async () => {
      for (const { session, status } of await sessions()) {
        if (session > through || status === "reviewed") continue;
        // what somebody already said stays as it is, declined cards included
        await playSession(world, session, PEOPLE, async (person, n, words) =>
          (talk(person).some((l) => l.from === person && l.text === words) ? { notice: null } : say(person, n, words)));
      }
    });
    playing = turn.catch(() => {});
    await turn;
    return c.json(await overview(c.get("person")));
  });

  api.post("/restart", async (c) => {
    if (!canRestart) throw new Refusal(409, "Only the stand-in can start over: real Meko accounts keep their records.");
    const old = world;
    world = await restart!();
    talks = new Map();
    await old.db.close();
    return c.json(await overview(c.get("person")));
  });

  return api;
}
