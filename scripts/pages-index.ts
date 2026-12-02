// Builds the GitHub Pages home page: a "run a test" button and the list of past QA runs.
//   tsx scripts/pages-index.ts <site-dir> <owner/repo>
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { QaRun } from "../src/qa/types.js";

const [site, repo] = process.argv.slice(2);
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const runsDir = path.join(site, "runs");
const rows = (existsSync(runsDir) ? readdirSync(runsDir) : [])
  .filter((d) => existsSync(path.join(runsDir, d, "run.json")))
  .map((d) => ({ d, run: JSON.parse(readFileSync(path.join(runsDir, d, "run.json"), "utf8")) as QaRun }))
  .sort((a, b) => b.run.startedAt.localeCompare(a.run.startedAt));

const row = ({ d, run }: (typeof rows)[number]) => {
  const c = run.bugs.filter((b) => b.status === "confirmed" && !b.thirdParty);
  const high = c.filter((b) => b.severity === 3).length;
  return `<a class="run" href="runs/${encodeURIComponent(d)}/"><div><b>${esc(new URL(run.startUrl).host)}</b><span>${esc(run.viewport)} · ${run.steps.length - 1} clicks · ${esc(run.startedAt.slice(0, 16).replace("T", " "))} UTC</span></div><div class="n">${run.stopReason ? "stopped" : `${c.length} bug${c.length === 1 ? "" : "s"}${high ? ` · ${high} high` : ""}`}</div></a>`;
};

writeFileSync(
  path.join(site, "index.html"),
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>FrictionLens QA</title>
<style>:root{--bg:#f6f7f9;--card:#fff;--ink:#14171f;--mute:#5f6675;--line:#e3e6ec;--acc:#e0118a}
@media (prefers-color-scheme:dark){:root{--bg:#0f1115;--card:#171a21;--ink:#e8eaef;--mute:#9aa1ae;--line:#2a2f3a}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 -apple-system,Segoe UI,Roboto,Arial,sans-serif}
.wrap{max-width:860px;margin:0 auto;padding:32px 16px 64px}h1{margin:0;font-size:28px}h1 span{color:var(--acc)}p{color:var(--mute)}
.btn{display:inline-block;background:var(--acc);color:#fff;font-weight:700;padding:12px 18px;border-radius:10px;text-decoration:none;margin:6px 0 26px}
.run{display:flex;justify-content:space-between;gap:12px;align-items:center;background:var(--card);border:1px solid var(--line);border-radius:12px;padding:14px;margin-bottom:10px;color:inherit;text-decoration:none}
.run span{display:block;color:var(--mute);font-size:13px}.run .n{font-weight:700;white-space:nowrap}.run:hover{border-color:var(--acc)}</style></head>
<body><div class="wrap"><h1>Friction<span>Lens</span> QA</h1>
<p>An AI QA agent for live websites. It clicks through a site read-only, and reports only bugs that reproduce in a fresh browser, each with a screenshot, a fix and a Playwright test.</p>
<a class="btn" href="https://github.com/${repo}/actions/workflows/qa.yml">Run a new test</a>
<p style="margin-top:-14px;font-size:13px">Opens GitHub Actions: click "Run workflow", paste a URL, and the report appears here in about 3 to 5 minutes.</p>
<h2>Reports</h2>${rows.map(row).join("") || "<p>No runs yet.</p>"}</div></body></html>`
);
console.log(`Index: ${rows.length} run(s)`);
