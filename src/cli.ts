// CLI: frictionlens <url> [--model gemini-3.5-flash] [--measured-only] [--out reports/] [--mobile-only|--desktop-only]
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { audit } from "./audit.js";
import { renderMarkdown, renderReport } from "./report.js";
import type { ViewportName } from "./types.js";

function arg(name: string) {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : undefined;
}
const flag = (name: string) => process.argv.includes(`--${name}`);

async function main() {
  const url = process.argv.slice(2).find((a) => !a.startsWith("--") && !process.argv[process.argv.indexOf(a) - 1]?.startsWith("--"));
  if (!url) {
    console.log(`Usage: frictionlens <url> [--model gemini-3.5-flash|claude-opus-5-5] [--measured-only] [--out reports]
Keys: GEMINI_API_KEY (free tier) or ANTHROPIC_API_KEY. Without a key, only measured checks run.`);
    process.exit(1);
  }
  const viewports: ViewportName[] = flag("desktop-only") ? ["desktop"] : flag("mobile-only") ? ["mobile"] : ["desktop", "mobile"];
  const t0 = Date.now();
  const { cap, result } = await audit(url, { model: arg("model"), measuredOnly: flag("measured-only"), viewports });
  const outDir = arg("out") ?? "reports";
  mkdirSync(outDir, { recursive: true });
  const u = new URL(url);
  const slug = (u.hostname || path.basename(u.pathname, ".html")).replace(/\W+/g, "-") + "-" + Date.now();
  const html = path.join(outDir, `${slug}.html`);
  writeFileSync(html, renderReport(result, cap));
  writeFileSync(path.join(outDir, `${slug}.json`), JSON.stringify(result, null, 2));
  console.log(renderMarkdown(result));
  console.log(`\nReport: ${html}  (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
}

main().catch((e) => {
  const msg = String(e?.message ?? e);
  if (/429|RESOURCE_EXHAUSTED|rate/i.test(msg)) console.error("Free-tier rate limit reached. Nothing was charged. Wait a minute and try again.");
  else console.error(msg);
  process.exit(1);
});
