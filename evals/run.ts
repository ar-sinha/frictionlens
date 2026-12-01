// Eval runner for the planted-defect set.
//   tsx evals/run.ts --measured-only                 baseline: what code alone catches
//   tsx evals/run.ts --models gemini-3.5-flash,gemini-3.1-flash-lite [--no-verify] [--delay 8]
// Each page is captured once and reused across models, so every model sees identical input.
// On a rate-limit error the run stops and saves partial results. It never retries, so the free tier can't run up a bill.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { auditCapture } from "../src/audit.js";
import { capture } from "../src/capture.js";
import type { AuditResult, Capture, Finding } from "../src/types.js";
import { DEFECTS, type DefectId } from "./defects.js";

const arg = (n: string) => {
  const i = process.argv.indexOf(`--${n}`);
  return i > -1 ? process.argv[i + 1] : undefined;
};
const flag = (n: string) => process.argv.includes(`--${n}`);

type Manifest = { page: string; brand: string; variant: string; defects: DefectId[] }[];
const manifest: Manifest = JSON.parse(readFileSync("evals/pages/manifest.json", "utf8"));
const pages = arg("pages") ? manifest.filter((m) => arg("pages")!.split(",").some((p) => m.page.includes(p))) : manifest;
const models = flag("measured-only") ? ["measured-only"] : (arg("models") ?? "gemini-3.5-flash").split(",");
const delayMs = Number(arg("delay") ?? 6) * 1000;

function hit(defect: DefectId, findings: Finding[]): Finding | undefined {
  const d = DEFECTS[defect];
  const allowed: readonly string[] = d.match;
  return findings.find((f) => allowed.includes(f.category) && (d.absence ? true : (f.defectTags ?? []).includes(defect)));
}

interface PageScore {
  page: string;
  model: string;
  planted: number;
  found: number;
  foundJudgement: number;
  plantedJudgement: number;
  missed: DefectId[];
  shown: number;
  modelKept: number;
  modelRejected: number;
  severeOnClean: number;
  costUSD: number;
  latencyMs: number;
  inputTokens: number;
  outputTokens: number;
}

function score(m: Manifest[number], model: string, r: AuditResult): PageScore {
  const found = m.defects.filter((d) => hit(d, r.findings));
  const judgement = m.defects.filter((d) => DEFECTS[d].judgement);
  return {
    page: m.page,
    model,
    planted: m.defects.length,
    found: found.length,
    plantedJudgement: judgement.length,
    foundJudgement: judgement.filter((d) => found.includes(d)).length,
    missed: m.defects.filter((d) => !found.includes(d)),
    shown: r.findings.length,
    modelKept: r.findings.filter((f) => f.source === "model").length,
    modelRejected: r.rejected.length,
    severeOnClean: m.variant === "clean" ? r.findings.filter((f) => f.severity >= 3).length : 0,
    costUSD: r.usage?.costUSD ?? 0,
    latencyMs: r.usage?.latencyMs ?? 0,
    inputTokens: r.usage?.inputTokens ?? 0,
    outputTokens: r.usage?.outputTokens ?? 0,
  };
}

const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "n/a");

function summarise(scores: PageScore[]) {
  const rows = [...new Set(scores.map((s) => s.model))].map((model) => {
    const s = scores.filter((x) => x.model === model);
    const sum = (k: keyof PageScore) => s.reduce((a, x) => a + (x[k] as number), 0);
    const clean = s.filter((x) => x.page.includes("-clean"));
    return {
      model,
      pages: s.length,
      recall: pct(sum("found"), sum("planted")),
      judgementRecall: pct(sum("foundJudgement"), sum("plantedJudgement")),
      grounding: pct(sum("modelKept"), sum("modelKept") + sum("modelRejected")),
      rejected: sum("modelRejected"),
      severePerCleanPage: clean.length ? (clean.reduce((a, x) => a + x.severeOnClean, 0) / clean.length).toFixed(1) : "n/a",
      costPerPage: s.length ? `$${(sum("costUSD") / s.length).toFixed(4)}` : "n/a",
      p50LatencyS: (s.map((x) => x.latencyMs).sort((a, b) => a - b)[Math.floor(s.length / 2)] / 1000).toFixed(1),
    };
  });
  const md = [
    "| Model | Pages | Planted-defect recall | Judgement-defect recall | Grounding (AI findings kept) | Rejected | Severe findings per clean page | Cost per page at paid price | p50 latency (s) |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ...rows.map((r) => `| ${r.model} | ${r.pages} | ${r.recall} | ${r.judgementRecall} | ${r.grounding} | ${r.rejected} | ${r.severePerCleanPage} | ${r.costPerPage} | ${r.p50LatencyS} |`),
  ].join("\n");
  return { rows, md };
}

async function main() {
  const scores: PageScore[] = [];
  const caps = new Map<string, Capture>();
  let stopped = "";
  outer: for (const m of pages) {
    const url = "file://" + path.resolve("evals/pages", m.page);
    if (!caps.has(m.page)) caps.set(m.page, await capture(url));
    const cap = caps.get(m.page)!;
    for (const model of models) {
      try {
        const r = await auditCapture(cap, model === "measured-only" ? { measuredOnly: true } : { model, noVerify: flag("no-verify") });
        const s = score(m, model + (flag("no-verify") ? " (no verifier)" : ""), r);
        scores.push(s);
        console.log(`${m.page.padEnd(20)} ${s.model.padEnd(28)} found ${s.found}/${s.planted}  shown ${s.shown}  rejected ${s.modelRejected}${s.missed.length ? `  missed: ${s.missed.join(", ")}` : ""}`);
        if (model !== "measured-only") await new Promise((res) => setTimeout(res, delayMs));
      } catch (e) {
        const msg = String((e as Error).message ?? e);
        if (/429|RESOURCE_EXHAUSTED|quota|rate/i.test(msg)) {
          stopped = `Stopped at ${m.page} / ${model}: free-tier rate limit. Nothing was charged.`;
          break outer;
        }
        console.error(`${m.page} ${model}: ${msg}`);
      }
    }
  }
  const { rows, md } = summarise(scores);
  mkdirSync("evals/results", { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  writeFileSync(`evals/results/${stamp}.json`, JSON.stringify({ models, scores, rows, stopped }, null, 2));
  writeFileSync(`evals/results/latest.md`, `# Planted-defect eval, ${stamp}\n\n${md}\n${stopped ? `\n${stopped}\n` : ""}`);
  console.log("\n" + md + (stopped ? `\n\n${stopped}` : ""));
}

main();
