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

const offline = process.argv.includes("--stand-in");
const mode = modeFrom(process.env, offline);
const open = () => openWorld(process.env, mode, { offline });
const world = await open();
const api = createApi(world, open);
// a plan on disk may have been stopped in the middle of a save
world.home.saveLater();

// StackBlitz runs this server inside the visitor's own browser and shows the page in a frame.
const inStackBlitz = "webcontainer" in process.versions;
const site = new Hono();
site.use(secureHeaders({
  ...(inStackBlitz && { xFrameOptions: false, crossOriginResourcePolicy: false, crossOriginOpenerPolicy: false }),
  contentSecurityPolicy: {
    defaultSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'"], imgSrc: ["'self'", "data:"], fontSrc: ["'self'", "data:"], frameAncestors: [inStackBlitz ? "https:" : "'none'"],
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
  console.log(mode === "cloud" ? "Meko: two real accounts. Every check-in uses up their one-time allowance." : "Meko: in-memory stand-in. Everything is forgotten on exit.");
  console.log(world.hasWriter
    ? "Claude: on, because ANTHROPIC_API_KEY is set. What you type in a private room and what the family shares goes to Anthropic. To stay offline: npm run start:stand-in"
    : "Claude: off. Texts come from templates, and nothing is sent to Anthropic.");
  console.log(`${DISCLAIMER}\n`);
});
