import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { secureHeaders } from "hono/secure-headers";
import { createApi } from "./api.ts";
import { DISCLAIMER } from "./household.ts";
import { modeFrom, openWorld } from "./world.ts";

const at = (path: string) => fileURLToPath(new URL(path, import.meta.url));
if (existsSync(at("../.env"))) process.loadEnvFile(at("../.env"));

const mode = modeFrom(process.env, process.argv.includes("--stand-in"));
const api = createApi(await openWorld(process.env, mode), () => openWorld(process.env, mode));

const site = new Hono();
site.use(secureHeaders({
  contentSecurityPolicy: {
    defaultSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'"], imgSrc: ["'self'", "data:"], fontSrc: ["'self'", "data:"], frameAncestors: ["'none'"],
  },
}));
site.route("/", api);
// Screens live behind the #, so "/" is the only page: a missing file must answer 404, not the page.
site.use(serveStatic({ root: at("../dist") }));

const port = Number(process.env.PORT || 4310);
// Anyone who reaches this port can enter as either adult, so by default only this computer can.
const hostname = process.env.HOST || "127.0.0.1";
serve({ fetch: site.fetch, port, hostname }, () => {
  console.log(`\nStill Holds is ready: http://localhost:${port}`);
  console.log(mode === "cloud" ? "Meko: two real accounts. Every check-in uses up their one-time allowance." : "Meko: in-memory stand-in. No keys, no network; everything is forgotten on exit.");
  console.log(`${DISCLAIMER}\n`);
});
