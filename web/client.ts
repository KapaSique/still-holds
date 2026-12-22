import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { HomeView, StatusView } from "../src/views.ts";

/** Kept per tab, so two windows side by side can be two people. */
const KEY = "still-holds-session";
let token = read();
const listeners = new Set<() => void>();

function read(): string | null {
  try { return sessionStorage.getItem(KEY); } catch { return null; }
}

function signIn(next: string | null) {
  token = next;
  try { next ? sessionStorage.setItem(KEY, next) : sessionStorage.removeItem(KEY); } catch { /* a private window still works until reload */ }
  for (const tell of listeners) tell();
}

export const useSignedIn = () => useSyncExternalStore((tell) => { listeners.add(tell); return () => listeners.delete(tell); }, () => token !== null);

/** The message is written by the server for people, so it can go on the screen as it is. */
export class RequestError extends Error {}

export async function call<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(method === "POST" ? { "content-type": "application/json" } : {}) },
      body: method === "POST" ? JSON.stringify(body ?? {}) : undefined,
    });
  } catch {
    throw new RequestError("The app is not running. Start it again with npm start, then reload this page.");
  }
  const answer = await res.json().catch(() => ({ error: "The app gave an answer this page cannot read." }));
  if (res.status === 401 && token) signIn(null); // the server restarted, or this person left
  if (!res.ok) throw new RequestError(answer.error);
  return answer as T;
}

export const get = <T,>(path: string) => call<T>("GET", path);
export const post = <T,>(path: string, body?: unknown) => call<T>("POST", path, body);

export const enter = async (person: string) => signIn((await post<{ token: string }>("/enter", { person })).token);
export const leave = async () => { await post("/leave").catch(() => {}); goTo({ page: "plan" }); signIn(null); };
export const messageOf = (error: unknown) => (error instanceof RequestError ? error.message : "Something went wrong on this page. Reload it.");

export interface Loaded<T> { data: T | null; error: string | null; reload: () => Promise<void>; set: (data: T) => void }

/** Loads `path` and again whenever it or `version` changes. The old answer stays until the new one is there. */
export function useLoad<T>(path: string | null, version?: unknown): Loaded<T> {
  const [state, setState] = useState<{ path: string | null; data: T | null; error: string | null }>({ path: null, data: null, error: null });
  const latest = useRef(0);
  const wanted = useRef(path);
  wanted.current = path;
  const reload = useCallback(async () => {
    if (!path || path !== wanted.current) return; // kept by someone from before the path changed
    const mine = ++latest.current;
    try {
      const data = await get<T>(path);
      if (mine === latest.current) setState({ path, data, error: null });
    } catch (error) {
      if (mine === latest.current) setState({ path, data: null, error: messageOf(error) });
    }
  }, [path]);
  useEffect(() => { void reload(); }, [reload, version]);
  const set = useCallback((data: T) => { latest.current++; setState({ path, data, error: null }); }, [path]);
  const current = state.path === path;
  return { data: current ? state.data : null, error: current ? state.error : null, reload, set };
}

/** The other adult may be working in another window, so the shared part is read again now and then, and every second during a save. */
export function useHome(signedIn: boolean): Loaded<HomeView> {
  const home = useLoad<HomeView>(signedIn ? "/home" : null);
  const { reload } = home;
  const isSaving = home.data?.saving ?? false;
  useEffect(() => {
    if (!signedIn) return;
    const again = () => { if (document.visibilityState === "visible") void reload(); };
    const timer = setInterval(again, isSaving ? 1000 : 4000);
    addEventListener("focus", again);
    return () => { clearInterval(timer); removeEventListener("focus", again); };
  }, [signedIn, reload, isSaving]);
  return home;
}

export const useStatus = () => useLoad<StatusView>("/status");

// --- where we are ------------------------------------------------------------------------------------

export type Place =
  | { page: "plan"; session?: number; why?: string }
  | { page: "room" | "sessions" | "what-if" };

export function parsePlace(hash: string): Place {
  const [page, session, why] = hash.replace(/^#\/?/, "").split("/");
  if (page === "room" || page === "sessions" || page === "what-if") return { page };
  return { page: "plan", session: Number(session) || undefined, why: why || undefined };
}

export const linkTo = (place: Place) =>
  (place.page === "plan" ? `#/plan${place.session ? `/${place.session}${place.why ? `/${place.why}` : ""}` : ""}` : `#/${place.page}`);
export const goTo = (place: Place) => { location.hash = linkTo(place); };

export function usePlace(): Place {
  const hash = useSyncExternalStore((tell) => { addEventListener("hashchange", tell); return () => removeEventListener("hashchange", tell); }, () => location.hash);
  return parsePlace(hash);
}
