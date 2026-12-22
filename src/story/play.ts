import { decide } from "../engine/engine.ts";
import type { Db } from "../engine/db.ts";
import type { Household, SessionReport } from "../household.ts";
import { LINES, OPENINGS } from "./private.ts";
import { DECLINED_REFINANCE } from "./sessions.ts";

export interface Stage { home: Household; db: Db }

type Say = (person: string, session: number, text: string) => Promise<{ notice: string | null }>;

/**
 * Plays one check-in of the prepared story the way two people would: open, talk in private, approve
 * every offered sentence, review. `say` lets the caller keep the conversation.
 */
export async function playSession({ home, db }: Stage, session: number, people: string[], say: Say = (...line) => home.hear(...line)): Promise<{ report: SessionReport; notices: string[] }> {
  const notices = [(await home.openSession(OPENINGS[session - 1]!)).notice];
  for (const line of LINES.filter((l) => l.session === session)) notices.push((await say(line.person, session, line.says)).notice);
  for (const person of people) {
    for (const card of home.cardsFor(person)) if (card.status === "proposed") notices.push((await home.share(card.id, person, { text: card.text })).notice);
  }
  const report = await home.review(session);
  if (session === DECLINED_REFINANCE.session && (await home.decisions(session)).length === 0) await decide(db, DECLINED_REFINANCE);
  return { report, notices: notices.filter((n) => n !== null) };
}
