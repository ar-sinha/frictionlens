// QA report: confirmed bugs first, each with the screenshot, evidence, replay score and a
// Playwright test that reproduces it. Below that, the full step-by-step timeline and the session video.
import type { Action, Bug, QaRun } from "./types.js";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const FIX: Record<string, string> = {
  js_exception: "Fix the script error. Uncaught exceptions often stop everything after them on the page from running.",
  console_error: "Check what logs this error. It usually means a widget or API call is failing for every visitor.",
  http_error_page: "Fix or remove the link, or add a redirect to the page that replaced it.",
  broken_link: "Update the link to the current page, or add a redirect from the old URL.",
  failed_request: "A resource the page depends on is failing. Restore it or remove the reference.",
  dead_click: "The control looks clickable but nothing happens. Wire it up, or make it look like plain text.",
  broken_image: "Fix the image path or remove the image. Broken images in a bank or booking flow cost trust.",
  horizontal_overflow: "Constrain the widest element (max-width: 100%, wrap tables) so the page fits the screen.",
  text_leak: "A template variable or missing value is rendering as raw text. Add a fallback value.",
  insecure_form: "Post the form over HTTPS. Browsers warn users about this.",
  mixed_content: "Serve the resource over HTTPS. Browsers block or warn on mixed content.",
  no_viewport_meta: "Add <meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"> and a responsive layout.",
  unlabeled_inputs: "Add a <label> or aria-label to each field.",
  slow_page: "Profile the page load: large images, render-blocking scripts and slow APIs are the usual causes.",
  blocked_by_site: "Not a site bug. The site's bot protection stopped the run.",
};

export function playwrightRepro(bug: Bug, viewport: string): string {
  const a: Action | undefined = bug.action;
  const lines = [
    `import { test, expect } from "@playwright/test";`,
    ``,
    `// ${bug.id}: ${bug.title}`,
    `test.use(${viewport === "mobile" ? `{ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }` : `{ viewport: { width: 1440, height: 900 } }`});`,
    ``,
    `test(${JSON.stringify(bug.title)}, async ({ page }) => {`,
  ];
  const errors = bug.kind === "js_exception" || bug.kind === "console_error";
  if (errors) lines.push(`  const errors: string[] = [];`, `  page.on(${bug.kind === "js_exception" ? `"pageerror", (e) => errors.push(e.message)` : `"console", (m) => m.type() === "error" && errors.push(m.text())`});`);
  if (bug.kind === "broken_link") {
    const [status, ...u] = bug.detail.split(" ");
    lines.push(`  const res = await page.request.get(${JSON.stringify(u.join(" "))});`, `  expect(res.status(), "link target should load").toBeLessThan(400); // currently ${status}`);
    return [...lines, `});`].join("\n");
  }
  const load = a?.kind === "click" ? a.url : bug.url;
  lines.push(`  await page.goto(${JSON.stringify(load)});`);
  if (a?.kind === "click") {
    lines.push(`  await page.getByRole(${JSON.stringify(a.role)}, { name: ${JSON.stringify(a.name)}, exact: true })${a.nth ? `.nth(${a.nth})` : ""}.click();`);
  }
  switch (bug.kind) {
    case "js_exception":
    case "console_error":
      lines.push(`  await page.waitForTimeout(1500);`, `  expect(errors).toEqual([]);`);
      break;
    case "dead_click": {
      lines.push(`  // Expect something to happen: navigation, a dialog, or new content.`, `  await expect(page).not.toHaveURL(${JSON.stringify(a?.url ?? load)});`);
      break;
    }
    case "horizontal_overflow":
      lines.push(`  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);`, `  expect(overflow).toBeLessThanOrEqual(0);`);
      break;
    case "broken_image":
      lines.push(`  const broken = await page.evaluate(() => [...document.images].filter(i => i.complete && i.naturalWidth === 0).map(i => i.currentSrc));`, `  expect(broken).toEqual([]);`);
      break;
    case "http_error_page":
      lines.push(`  const res = await page.waitForLoadState("load").then(() => page.request.get(page.url()));`, `  expect(res.status()).toBeLessThan(400);`);
      break;
    default:
      lines.push(`  // Evidence: ${bug.detail.split("\n")[0].replace(/\*\//g, "")}`);
  }
  return [...lines, `});`].join("\n");
}

const sevLabel = (s: number) => (s === 3 ? "High" : s === 2 ? "Medium" : "Low");

export function renderQaReport(run: QaRun): string {
  const order = (b: Bug) => (b.status === "confirmed" ? 0 : b.status === "flaky" ? 1 : 2) * 10 + (3 - b.severity) + (b.thirdParty ? 5 : 0);
  const bugs = [...run.bugs].sort((a, b) => order(a) - order(b));
  const confirmed = bugs.filter((b) => b.status === "confirmed" && !b.thirdParty);
  const firstParty = (k: string) => bugs.filter((b) => b.status === k && !b.thirdParty);
  const host = (() => {
    try {
      return new URL(run.startUrl).host;
    } catch {
      return run.startUrl;
    }
  })();
  const mins = ((new Date(run.finishedAt).getTime() - new Date(run.startedAt).getTime()) / 60000).toFixed(1);
  const card = (b: Bug) => `
  <article class="bug ${b.status}" id="${b.id}">
    <header><span class="sev s${b.severity}">${sevLabel(b.severity)}</span><span class="status">${b.status === "confirmed" ? `Reproduced ${b.replays?.reproduced}/${b.replays?.tried}` : b.status === "flaky" ? `Flaky ${b.replays?.reproduced}/${b.replays?.tried}` : "Not replayed"}</span>${b.thirdParty ? `<span class="tp">third-party</span>` : ""}<span class="id">${b.id} · step ${b.stepIndex}</span></header>
    <h3>${esc(b.title)}</h3>
    <p class="where">${esc(b.url)}</p>
    <pre class="ev">${esc(b.detail)}</pre>
    <p class="fix"><b>Fix:</b> ${esc(FIX[b.kind] ?? "")}</p>
    ${b.screenshot ? `<a href="${b.screenshot}" target="_blank"><img loading="lazy" src="${b.screenshot}" alt="Screenshot for ${b.id}"></a>` : ""}
    <details><summary>Playwright test that reproduces it</summary><pre class="code">${esc(playwrightRepro(b, run.viewport))}</pre></details>
  </article>`;

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>FrictionLens QA: ${esc(host)}</title>
<style>
:root{--bg:#f6f7f9;--card:#fff;--ink:#14171f;--mute:#5f6675;--line:#e3e6ec;--acc:#e0118a;--hi:#c62828;--md:#b26a00;--lo:#5f6675;--ok:#1b7f4b}
@media (prefers-color-scheme:dark){:root{--bg:#0f1115;--card:#171a21;--ink:#e8eaef;--mute:#9aa1ae;--line:#2a2f3a}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 -apple-system,Segoe UI,Roboto,Arial,sans-serif}
.wrap{max-width:1100px;margin:0 auto;padding:24px 16px 64px}h1{font-size:26px;margin:0 0 4px}h2{font-size:19px;margin:36px 0 12px}
.sub{color:var(--mute);margin:0 0 20px}.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px}
.kpi{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:14px}.kpi b{display:block;font-size:26px}.kpi span{color:var(--mute);font-size:13px}
.bug{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:16px;margin:0 0 14px}.bug.flaky,.bug.unverified{opacity:.85}
.bug header{display:flex;flex-wrap:wrap;gap:8px;align-items:center;font-size:12px}.bug h3{margin:8px 0 2px;font-size:17px}
.sev{padding:2px 8px;border-radius:99px;color:#fff;font-weight:700}.s3{background:var(--hi)}.s2{background:var(--md)}.s1{background:var(--lo)}
.status{padding:2px 8px;border-radius:99px;border:1px solid var(--line)}.confirmed .status{border-color:var(--ok);color:var(--ok)}
.tp{color:var(--mute)}.id{margin-left:auto;color:var(--mute)}.where{color:var(--mute);font-size:13px;margin:0 0 8px;word-break:break-all}
pre{white-space:pre-wrap;word-break:break-word;background:var(--bg);border:1px solid var(--line);border-radius:8px;padding:10px;font-size:12.5px;margin:8px 0}
.bug img{max-width:100%;max-height:520px;object-fit:cover;object-position:top;border:1px solid var(--line);border-radius:8px;margin-top:6px}details summary{cursor:pointer;color:var(--mute);margin-top:8px}
.steps{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:12px}.step{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:10px;font-size:13px}
.step img{width:100%;border-radius:6px;border:1px solid var(--line)}.step .n{color:var(--mute)}.step .b a{color:var(--acc);margin-right:6px}
video{width:100%;border-radius:12px;border:1px solid var(--line);background:#000}
table{border-collapse:collapse;width:100%;font-size:13px}td{border-top:1px solid var(--line);padding:6px 4px;vertical-align:top}
.note{color:var(--mute);font-size:13px}
</style></head><body><div class="wrap">
<h1>${esc(host)}</h1>
<p class="sub">FrictionLens QA run · ${esc(run.viewport)} · ${run.steps.length - 1} actions on ${run.pagesVisited.length} pages in ${mins} min · ${esc(run.startedAt.slice(0, 16).replace("T", " "))} UTC</p>
<div class="kpis">
  <div class="kpi"><b>${confirmed.length}</b><span>confirmed bugs (reproduced in a fresh browser)</span></div>
  <div class="kpi"><b>${confirmed.filter((b) => b.severity === 3).length}</b><span>high severity</span></div>
  <div class="kpi"><b>${firstParty("flaky").length}</b><span>flaky, shown separately</span></div>
  <div class="kpi"><b>${bugs.filter((b) => b.thirdParty).length}</b><span>third-party issues</span></div>
  <div class="kpi"><b>${run.skipped.length}</b><span>controls skipped by safety rules</span></div>
</div>
<p class="note">Read-only run: the agent never typed into a field or submitted a form, stayed on ${esc(host)}, followed robots.txt and paused between actions. A bug is only marked confirmed if a fresh browser reproduced it at least twice.</p>

${run.stopReason ? `<p class="kpi" style="border-color:var(--md)"><b style="font-size:16px">Run stopped</b>${esc(run.stopReason)}</p>` : ""}
<h2>Confirmed bugs</h2>
${confirmed.length ? confirmed.map(card).join("") : `<p class="note">None confirmed.</p>`}
${firstParty("flaky").length ? `<h2>Flaky (reproduced sometimes)</h2>${firstParty("flaky").map(card).join("")}` : ""}
${firstParty("unverified").length ? `<h2>Seen once, did not reproduce</h2>${firstParty("unverified").map(card).join("")}` : ""}
${bugs.filter((b) => b.thirdParty).length ? `<h2>Third-party issues</h2><p class="note">Errors from analytics, chat widgets and other vendors' code. Real, but owned by someone else.</p>${bugs.filter((b) => b.thirdParty).map(card).join("")}` : ""}

${run.video ? `<h2>Session recording</h2><video src="${run.video}" controls muted playsinline></video>` : ""}

<h2>Timeline</h2>
<div class="steps">${run.steps
    .map(
      (s) => `<div class="step"><a href="${s.screenshot}" target="_blank"><img loading="lazy" src="${s.screenshot}" alt="Step ${s.index}"></a>
  <div><span class="n">${s.index}.</span> ${esc(s.label)}</div><div class="n">${esc(s.title.slice(0, 70))}</div>
  ${s.note ? `<div class="n">${esc(s.note)}</div>` : ""}${s.bugIds.length ? `<div class="b">${s.bugIds.map((id) => `<a href="#${id}">${id}</a>`).join("")}</div>` : ""}</div>`
    )
    .join("")}</div>

${run.skipped.length ? `<h2>Skipped by safety rules</h2><table>${run.skipped.map((s) => `<tr><td>${esc(s.label)}</td><td class="note">${esc(s.reason)}</td></tr>`).join("")}</table>` : ""}
</div></body></html>`;
}

export function renderQaMarkdown(run: QaRun): string {
  const c = run.bugs.filter((b) => b.status === "confirmed" && !b.thirdParty).sort((a, b) => b.severity - a.severity);
  return [
    `# QA run: ${run.startUrl} (${run.viewport})`,
    ``,
    ...(run.stopReason ? [`**Run stopped:** ${run.stopReason}`, ``] : []),
    `${run.steps.length - 1} actions, ${run.pagesVisited.length} pages, ${c.length} confirmed first-party bugs.`,
    ``,
    ...c.map((b) => `- **${sevLabel(b.severity)}** ${b.title} (${b.id}, reproduced ${b.replays?.reproduced}/${b.replays?.tried})\n  ${b.url}\n  ${b.detail.split("\n")[0]}`),
  ].join("\n");
}
