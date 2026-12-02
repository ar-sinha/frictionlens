// Web app: paste a URL, watch the agent work live, get the report.
// Plain node:http, no framework. One run at a time; others wait in a queue.
//   PORT=7860 ACCESS_CODE=optional-secret tsx src/web/server.ts
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createReadStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import path from "node:path";
import { runQa } from "../qa/agent.js";
import { renderQaMarkdown, renderQaReport } from "../qa/report.js";
import type { QaRun, Step } from "../qa/types.js";
import { PAGE } from "./page.js";

const PORT = Number(process.env.PORT ?? 7860);
const ACCESS_CODE = process.env.ACCESS_CODE ?? "";
const ROOT = path.resolve(process.env.FRICTIONLENS_RUNS ?? "runs");
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 30);
mkdirSync(ROOT, { recursive: true });

type Event = { type: "log"; line: string } | { type: "step"; step: Step } | { type: "status"; status: string; position?: number } | { type: "done"; summary: Pick<QaRun, "stopReason"> & { confirmed: number; high: number; report: string } } | { type: "error"; message: string };

interface Job {
  id: string;
  url: string;
  viewport: "desktop" | "mobile";
  steps: number;
  status: "queued" | "running" | "done" | "error";
  events: Event[];
  listeners: Set<ServerResponse>;
  createdAt: number;
}

const jobs = new Map<string, Job>();
const queue: Job[] = [];
let running = false;

function emit(job: Job, e: Event) {
  job.events.push(e);
  const data = `data: ${JSON.stringify(e)}\n\n`;
  for (const res of job.listeners) res.write(data);
}

async function pump() {
  if (running) return;
  const job = queue.shift();
  if (!job) return;
  running = true;
  queue.forEach((j, i) => emit(j, { type: "status", status: "queued", position: i + 1 }));
  job.status = "running";
  emit(job, { type: "status", status: "running" });
  const outDir = path.join(ROOT, job.id);
  try {
    const run = await runQa(job.url, {
      viewport: job.viewport,
      maxSteps: job.steps,
      replays: 3,
      outDir,
      log: (line) => emit(job, { type: "log", line }),
      onStep: (step) => emit(job, { type: "step", step }),
    });
    writeFileSync(path.join(outDir, "index.html"), renderQaReport(run));
    writeFileSync(path.join(outDir, "run.json"), JSON.stringify(run, null, 2));
    writeFileSync(path.join(outDir, "summary.md"), renderQaMarkdown(run));
    const confirmed = run.bugs.filter((b) => b.status === "confirmed" && !b.thirdParty);
    job.status = "done";
    emit(job, { type: "done", summary: { confirmed: confirmed.length, high: confirmed.filter((b) => b.severity === 3).length, report: `/runs/${job.id}/index.html`, stopReason: run.stopReason } });
  } catch (e) {
    job.status = "error";
    emit(job, { type: "error", message: String((e as Error).message ?? e).split("\n")[0] });
  } finally {
    for (const res of job.listeners) res.end();
    job.listeners.clear();
    running = false;
    pump();
  }
}

/** Refuse private, loopback and link-local targets so a public deployment can't be used to probe its own network. */
async function publicTarget(raw: string): Promise<string | null> {
  let u: URL;
  const allowPrivate = process.env.ALLOW_PRIVATE_TARGETS === "1"; // local development only
  try {
    u = new URL(raw.trim());
  } catch {
    return "That isn't a valid URL.";
  }
  if (!/^https?:$/.test(u.protocol)) return "Only http and https URLs.";
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (allowPrivate) return null;
  if (/^(localhost|.*\.local|.*\.internal)$/i.test(host)) return "Local addresses aren't allowed here. Use the CLI for localhost.";
  const addrs = isIP(host) ? [host] : await lookup(host, { all: true }).then((r) => r.map((a) => a.address)).catch(() => []);
  if (!addrs.length) return `Couldn't find ${host}. Check the address.`;
  for (const a of addrs) {
    if (/^(127\.|10\.|192\.168\.|169\.254\.|0\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(a) || /^172\.(1[6-9]|2\d|3[01])\./.test(a) || /^(::1|fc|fd|fe80)/i.test(a)) return "Private network addresses aren't allowed.";
  }
  return null;
}

const MIME: Record<string, string> = { ".html": "text/html; charset=utf-8", ".png": "image/png", ".webm": "video/webm", ".json": "application/json", ".md": "text/markdown; charset=utf-8" };

function serveFile(res: ServerResponse, file: string) {
  if (!file.startsWith(ROOT + path.sep) || !existsSync(file) || !statSync(file).isFile()) {
    res.writeHead(404).end("Not found");
    return;
  }
  res.writeHead(200, { "content-type": MIME[path.extname(file)] ?? "application/octet-stream", "cache-control": "no-cache" });
  createReadStream(file).pipe(res);
}

async function body(req: IncomingMessage): Promise<Record<string, unknown>> {
  let s = "";
  for await (const c of req) {
    s += c;
    if (s.length > 10_000) break;
  }
  try {
    return JSON.parse(s);
  } catch {
    return {};
  }
}

const json = (res: ServerResponse, code: number, obj: unknown) => res.writeHead(code, { "content-type": "application/json" }).end(JSON.stringify(obj));

createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://x");
  const p = url.pathname;
  try {
    if (req.method === "GET" && (p === "/" || p.startsWith("/r/"))) {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(PAGE.replace("__NEEDS_CODE__", ACCESS_CODE ? "true" : "false").replace("__MAX_STEPS__", String(MAX_STEPS)));
      return;
    }
    if (req.method === "GET" && p === "/healthz") return json(res, 200, { ok: true, running, queued: queue.length });
    if (req.method === "POST" && p === "/api/run") {
      const b = await body(req);
      if (ACCESS_CODE && b.code !== ACCESS_CODE) return json(res, 403, { error: "Wrong access code." });
      const target = String(b.url ?? "");
      const bad = await publicTarget(target);
      if (bad) return json(res, 400, { error: bad });
      if (queue.length >= 5) return json(res, 429, { error: "Too many runs waiting. Try again in a few minutes." });
      const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
      const job: Job = {
        id,
        url: new URL(target.trim()).toString(),
        viewport: b.viewport === "mobile" ? "mobile" : "desktop",
        steps: Math.max(3, Math.min(MAX_STEPS, Number(b.steps) || 15)),
        status: "queued",
        events: [],
        listeners: new Set(),
        createdAt: Date.now(),
      };
      jobs.set(id, job);
      queue.push(job);
      emit(job, { type: "status", status: "queued", position: queue.length - (running ? 0 : 1) });
      pump();
      return json(res, 200, { id });
    }
    const ev = p.match(/^\/api\/run\/([a-z0-9]+)\/events$/);
    if (req.method === "GET" && ev) {
      const job = jobs.get(ev[1]);
      if (!job) {
        // Finished run from before a restart: point straight at the report if it exists.
        const report = path.join(ROOT, ev[1], "index.html");
        if (existsSync(report)) {
          res.writeHead(200, { "content-type": "text/event-stream" });
          const run = JSON.parse(readFileSync(path.join(ROOT, ev[1], "run.json"), "utf8")) as QaRun;
          const c = run.bugs.filter((b) => b.status === "confirmed" && !b.thirdParty);
          res.end(`data: ${JSON.stringify({ type: "done", summary: { confirmed: c.length, high: c.filter((b) => b.severity === 3).length, report: `/runs/${ev[1]}/index.html`, stopReason: run.stopReason } })}\n\n`);
          return;
        }
        return json(res, 404, { error: "Unknown run" });
      }
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
      for (const e of job.events) res.write(`data: ${JSON.stringify(e)}\n\n`);
      if (job.status === "done" || job.status === "error") return res.end();
      job.listeners.add(res);
      req.on("close", () => job.listeners.delete(res));
      return;
    }
    if (req.method === "GET" && p.startsWith("/runs/")) return serveFile(res, path.resolve(ROOT, decodeURIComponent(p.slice("/runs/".length))));
    res.writeHead(404).end("Not found");
  } catch (e) {
    json(res, 500, { error: String((e as Error).message) });
  }
}).listen(PORT, () => console.log(`FrictionLens web on http://localhost:${PORT}`));
