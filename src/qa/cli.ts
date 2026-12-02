// frictionlens qa <url> [--mobile] [--steps 25] [--replays 3] [--pace 1500] [--links 12] [--out reports] [--headed]
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { runQa } from "./agent.js";
import { renderQaMarkdown, renderQaReport } from "./report.js";

const argv = process.argv.slice(2);
const arg = (n: string) => {
  const i = argv.indexOf(`--${n}`);
  return i > -1 ? argv[i + 1] : undefined;
};
const flag = (n: string) => argv.includes(`--${n}`);
const url = argv.find((a) => /^(https?|file):/.test(a));

if (!url) {
  console.error(`Usage: frictionlens qa <url> [--mobile] [--steps 25] [--replays 3] [--pace 1500] [--links 12] [--headed]

Explores the site read-only (no typing, no form submits, same site, robots.txt respected),
records every click, and reports only bugs that reproduce in a fresh browser.`);
  process.exit(1);
}

const viewport = flag("mobile") ? "mobile" : "desktop";
const slug = (() => {
  const u = new URL(url);
  return (u.hostname || path.basename(u.pathname, ".html")).replace(/^www\./, "").replace(/\W+/g, "-");
})();
const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 16);
const outDir = path.resolve(arg("out") ?? "reports", `qa-${slug}-${viewport}-${stamp}`);
mkdirSync(outDir, { recursive: true });

const run = await runQa(url, {
  viewport,
  maxSteps: Number(arg("steps") ?? 25),
  replays: Number(arg("replays") ?? 3),
  paceMs: Number(arg("pace") ?? 1500),
  linkChecks: Number(arg("links") ?? 12),
  headed: flag("headed"),
  outDir,
  log: (l) => console.log(l),
});

writeFileSync(path.join(outDir, "index.html"), renderQaReport(run));
writeFileSync(path.join(outDir, "run.json"), JSON.stringify(run, null, 2));
writeFileSync(path.join(outDir, "summary.md"), renderQaMarkdown(run));
console.log(`\n${renderQaMarkdown(run)}\n\nReport: ${path.join(outDir, "index.html")}`);
