// The QA agent. Explores a live site the way a careful person would: one click at a time,
// read-only, on the same site. Every click is recorded as a replayable action, every browser
// signal goes through the oracles, and no bug is reported until a fresh browser reproduces it.
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { mkdirSync, readFileSync, renameSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { VIEWPORTS } from "../types.js";
import { Recorder, issueSignals, norm, slowPage, type Signal } from "./oracles.js";
import { blockReason, loadRobots, sameSite, type Robots } from "./safety.js";
import type { Action, Bug, Candidate, ProbeResult, QaRun, Step } from "./types.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const PROBE = readFileSync(path.join(here, "..", "browser", "probe.js"), "utf8").trim().replace(/;\s*$/, "");

export interface QaOptions {
  viewport?: "desktop" | "mobile";
  maxSteps?: number;
  /** Minimum pause between actions. Real sites get a human pace. */
  paceMs?: number;
  replays?: number;
  outDir: string;
  /** Same-site links per page to check for 404s with a HEAD request. 0 turns it off. */
  linkChecks?: number;
  headed?: boolean;
  log?: (line: string) => void;
  /** Called after each step with its screenshot, for live views. */
  onStep?: (step: Step) => void;
}

const UA = {
  desktop: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
  mobile: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
};

const CONSENT = /^(accept|accept all|accept all cookies|allow all|agree|i agree|got it|ok|okay|allow cookies|close|no thanks|not now|maybe later|×|x)$/i;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function newContext(browser: Browser, vp: "desktop" | "mobile", videoDir?: string) {
  const spec = VIEWPORTS[vp];
  return browser.newContext({
    viewport: { width: spec.width, height: spec.height },
    isMobile: spec.isMobile,
    hasTouch: spec.isMobile,
    deviceScaleFactor: 1,
    userAgent: UA[vp],
    acceptDownloads: false,
    locale: "en-IN",
    ...(videoDir ? { recordVideo: { dir: videoDir, size: { width: Math.min(spec.width, 1280), height: Math.round((Math.min(spec.width, 1280) / spec.width) * spec.height) } } } : {}),
  });
}

async function settle(page: Page) {
  await page.waitForLoadState("domcontentloaded", { timeout: 15000 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 6000 }).catch(() => {});
}

async function dismissOverlays(page: Page) {
  const buttons = page.locator("button, a[role=button], [role=button], [aria-label*=close i]");
  const n = Math.min(await buttons.count().catch(() => 0), 40);
  for (let i = 0; i < n; i++) {
    const b = buttons.nth(i);
    const t = ((await b.innerText({ timeout: 200 }).catch(() => "")) || (await b.getAttribute("aria-label").catch(() => "")) || "").trim();
    if (CONSENT.test(t) && (await b.isVisible().catch(() => false))) {
      await b.click({ timeout: 1000 }).catch(() => {});
      await page.waitForTimeout(300);
    }
  }
}

async function probe(page: Page): Promise<ProbeResult> {
  const viewportWidth = page.viewportSize()?.width;
  const mobile = (viewportWidth ?? 1440) < 600;
  return (await page.evaluate(`(${PROBE})(${JSON.stringify({ maxCandidates: 150, viewportWidth, mobile })})`)) as ProbeResult;
}

function locate(page: Page, a: Action) {
  return page.getByRole(a.role as Parameters<Page["getByRole"]>[0], { name: a.name, exact: true }).nth(a.nth ?? 0);
}

/** DOM mutations, URL and scroll before and after a click, to spot clicks that do nothing. */
const WATCH = `(() => { window.__flMut = 0; if (!window.__flObs) { window.__flObs = new MutationObserver(m => { window.__flMut += m.length; }); window.__flObs.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true }); } return { scroll: scrollY, url: location.href }; })()`;

interface ClickOutcome {
  navigated: boolean;
  popupUrl?: string;
  dead: boolean;
  error?: string;
}

async function performClick(page: Page, ctx: BrowserContext, a: Action, rec: Recorder): Promise<ClickOutcome> {
  const loc = locate(page, a);
  const before = (await page.evaluate(WATCH).catch(() => ({ scroll: 0, url: page.url() }))) as { scroll: number; url: string };
  const reqBefore = rec.requests;
  const popupP = ctx.waitForEvent("page", { timeout: 2500 }).catch(() => null);
  try {
    await loc.scrollIntoViewIfNeeded({ timeout: 3000 });
    await loc.click({ timeout: 5000 });
  } catch (e) {
    return { navigated: false, dead: false, error: String((e as Error).message).split("\n")[0] };
  }
  await page.waitForTimeout(1500);
  const popup = await popupP;
  let popupUrl: string | undefined;
  if (popup) {
    await popup.waitForLoadState("domcontentloaded", { timeout: 8000 }).catch(() => {});
    popupUrl = popup.url();
    await popup.close().catch(() => {});
  }
  await settle(page);
  const navigated = page.url() !== before.url;
  let dead = false;
  if (!navigated && !popupUrl) {
    const after = (await page.evaluate(`({ mut: window.__flMut || 0, scroll: scrollY })`).catch(() => ({ mut: 1, scroll: before.scroll }))) as { mut: number; scroll: number };
    dead = after.mut === 0 && Math.abs(after.scroll - before.scroll) < 2 && rec.requests === reqBefore;
  }
  return { navigated, popupUrl, dead };
}

function scoreCandidate(c: Candidate, visitedPaths: Set<string>, tried: Set<string>, page: string): number {
  if (tried.has(keyOf(page, c))) return -1;
  let s = 1;
  const pathOf = (u: string) => {
    try {
      const x = new URL(u);
      return x.pathname + x.search;
    } catch {
      return u;
    }
  };
  if (c.href && /^https?:/.test(c.href)) {
    const p = pathOf(c.href);
    if (visitedPaths.has(p)) s -= 0.8;
    else s += 1.5;
    if (c.href.split("#")[0] === page.split("#")[0]) s -= 0.6; // in-page anchor
  } else {
    s += 1.2; // JS-driven controls (tabs, accordions, menus) are where interactive bugs live
  }
  if (c.inNav) s += 0.6;
  if (c.inFooter) s += 0.2; // footers are where stale links rot
  if (c.name.length > 60) s -= 0.4;
  return s;
}

const keyOf = (pageUrl: string, c: { role?: string; name?: string; nth?: number }) => {
  let p = pageUrl;
  try {
    const u = new URL(pageUrl);
    p = u.pathname + u.search;
  } catch {}
  return `${p}|${c.role}|${c.name}|${c.nth}`;
};

export async function runQa(startUrl: string, o: QaOptions): Promise<QaRun> {
  const vp = o.viewport ?? "desktop";
  const maxSteps = o.maxSteps ?? 25;
  const replays = o.replays ?? 3;
  const log = o.log ?? (() => {});
  mkdirSync(path.join(o.outDir, "shots"), { recursive: true });

  const browser = await chromium.launch({
    headless: !o.headed,
    // Small containers (free hosting tiers) have a tiny /dev/shm and no GPU.
    args: ["--disable-dev-shm-usage", "--disable-gpu"],
    ...(process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {}),
  });
  const run: QaRun = {
    startUrl,
    viewport: vp,
    startedAt: new Date().toISOString(),
    finishedAt: "",
    steps: [],
    bugs: [],
    skipped: [],
    pagesVisited: [],
    settings: { maxSteps, replays, paceMs: o.paceMs ?? 1500, linkChecks: o.linkChecks ?? 12, viewport: vp },
  };

  try {
    const ctx = await newContext(browser, vp, path.join(o.outDir, "video"));
    const robots: Robots = await loadRobots(startUrl, async (u) => {
      const r = await ctx.request.get(u, { timeout: 8000 }).catch(() => null);
      return r && r.ok() ? r.text() : null;
    });
    const pace = Math.max(o.paceMs ?? 1500, robots.crawlDelayMs ?? 0);
    if (!robots.allowed(startUrl)) throw new Error(`robots.txt disallows ${startUrl}. Pick another page.`);

    const page = await ctx.newPage();
    const rec = new Recorder(page, startUrl);
    const bugs = new Map<string, Bug>();
    const tried = new Set<string>();
    const visitedPaths = new Set<string>();
    const checkedLinks = new Set<string>();
    const frontier: string[] = []; // pages with untried candidates, for backtracking
    let blockedHits = 0;
    const reprobed = new Set<string>();

    const addSignals = async (signals: Signal[], step: number, action: Action | undefined, pageUrl: string) => {
      const ids: string[] = [];
      for (const s of signals) {
        const existing = bugs.get(s.signature);
        if (existing) {
          ids.push(existing.id);
          continue;
        }
        const id = `B${bugs.size + 1}`;
        const shot = `shots/${id}.png`;
        if (s.box) {
          await page
            .evaluate(
              `(() => { const b = ${JSON.stringify(s.box)}; const d = document.createElement('div'); d.id='__flmark'; Object.assign(d.style, { position:'absolute', left:b.x-4+'px', top:b.y-4+'px', width:b.w+8+'px', height:b.h+8+'px', border:'3px solid #e0118a', borderRadius:'6px', zIndex:2147483647, pointerEvents:'none' }); document.body.appendChild(d); d.scrollIntoView({ block: 'center' }); })()`
            )
            .catch(() => {});
        }
        await page.screenshot({ path: path.join(o.outDir, shot) }).catch(() => {});
        await page.evaluate(`document.getElementById('__flmark')?.remove()`).catch(() => {});
        bugs.set(s.signature, { ...s, id, url: pageUrl, viewport: vp, action, stepIndex: step, screenshot: shot, status: "unverified" });
        ids.push(id);
        log(`  ${s.severity === 3 ? "!!" : s.severity === 2 ? "! " : ". "} ${id} ${s.title}: ${s.detail.split("\n")[0]}`);
      }
      return ids;
    };

    const inspectPage = async (step: number, action: Action | undefined): Promise<{ ids: string[]; probe: ProbeResult | null }> => {
      const pr = await probe(page).catch(() => null);
      const errorPage = (rec.documentStatus ?? 200) >= 400; // the 404 itself is the bug; don't audit the error page's layout
      const signals = rec.drain();
      if (pr && !errorPage) {
        signals.push(...issueSignals(pr.issues, pr.url, vp));
        const slow = slowPage(pr.loadMs, pr.url);
        if (slow && action?.kind !== "click") signals.push(slow);
      }
      return { ids: await addSignals(signals, step, action, page.url()), probe: pr };
    };

    const checkLinks = async (pr: ProbeResult, step: number) => {
      const limit = o.linkChecks ?? 12;
      if (!limit) return [] as string[];
      const links = pr.candidates
        .filter((c) => c.href && /^https?:/.test(c.href) && sameSite(c.href, startUrl) && !blockReason(c, startUrl, robots))
        .map((c) => ({ c, u: c.href.split("#")[0] }))
        .filter(({ u }) => !checkedLinks.has(u));
      const ids: string[] = [];
      for (const { c, u } of links.slice(0, limit)) {
        checkedLinks.add(u);
        let r = await ctx.request.head(u, { timeout: 10000, maxRedirects: 5 }).catch(() => null);
        // Some servers reject HEAD; confirm with GET before calling anything broken.
        if (r && (r.status() === 405 || r.status() === 403 || r.status() === 501)) r = await ctx.request.get(u, { timeout: 12000, maxRedirects: 5 }).catch(() => null);
        if (r && (r.status() === 404 || r.status() === 410 || r.status() >= 500)) {
          const action: Action = { kind: "click", url: page.url(), role: c.role, name: c.name, nth: c.nth };
          ids.push(
            ...(await addSignals(
              [
                {
                  kind: "broken_link",
                  severity: r.status() >= 500 ? 3 : 2,
                  title: `"${c.name.slice(0, 50)}" links to a ${r.status() >= 500 ? "server error" : "missing page"} (${r.status()})`,
                  detail: `${r.status()} ${u}`,
                  signature: `link|${r.status()}|${norm(u)}`,
                  thirdParty: false,
                  box: { x: c.x, y: c.y, w: c.w, h: c.h },
                },
              ],
              step,
              action,
              page.url()
            ))
          );
        }
        await sleep(250);
      }
      return ids;
    };

    const pushStep = (st: Step) => {
      run.steps.push(st);
      o.onStep?.(st);
    };
    const snap = async (i: number) => {
      const f = `shots/step-${String(i).padStart(2, "0")}.png`;
      await page.screenshot({ path: path.join(o.outDir, f) }).catch(() => {});
      return f;
    };

    // Step 0: land on the start page.
    log(`Opening ${startUrl} (${vp})`);
    const t0 = Date.now();
    await page.goto(startUrl, { waitUntil: "domcontentloaded", timeout: 60000 }).catch((e) => log(`  load error: ${String(e.message).split("\n")[0]}`));
    await settle(page);
    // Slow sites (or a far-away server) may still be drawing; wait until there is something to click.
    for (let k = 0; k < 6; k++) {
      const n = await probe(page).then((r) => r.candidates.length).catch(() => 0);
      if (n >= 5) break;
      await page.waitForTimeout(2500);
    }
    const startStatus = rec.documentStatus;
    if (startStatus === null || startStatus >= 400) {
      // A start page that won't load is the site refusing us (bot wall, geo-block) or down, not a bug we can report.
      run.stopReason = `The start page returned ${startStatus ?? "no response"}. The site is down or refusing automated browsers from this network, so nothing was tested and no bugs are reported.`;
      log(run.stopReason);
      pushStep({ index: 0, action: { kind: "goto", url: startUrl }, label: `Open ${startUrl}`, urlBefore: "", urlAfter: page.url(), title: await page.title().catch(() => ""), screenshot: await snap(0), bugIds: [], ms: Date.now() - t0 });
      await ctx.close();
      run.finishedAt = new Date().toISOString();
      return run;
    }
    await dismissOverlays(page);
    let { ids, probe: pr } = await inspectPage(0, { kind: "goto", url: startUrl });
    if (pr) ids.push(...(await checkLinks(pr, 0)));
    pushStep({ index: 0, action: { kind: "goto", url: startUrl }, label: `Open ${startUrl}`, urlBefore: "", urlAfter: page.url(), title: pr?.title ?? "", screenshot: await snap(0), bugIds: ids, ms: Date.now() - t0 });
    visitedPaths.add(new URL(page.url()).pathname + new URL(page.url()).search);
    run.pagesVisited.push(page.url());

    for (let i = 1; i <= maxSteps; i++) {
      await sleep(pace);
      if (!pr) pr = await probe(page).catch(() => null);
      const here = page.url();
      if (!sameSite(here, startUrl)) {
        await page.goto(frontier.pop() ?? startUrl, { waitUntil: "domcontentloaded" }).catch(() => {});
        await settle(page);
        rec.drain();
        pr = null;
        continue;
      }
      const options = (pr?.candidates ?? [])
        .map((c) => ({ c, reason: blockReason(c, startUrl, robots) }))
        .filter(({ c, reason }) => {
          if (reason && !tried.has(keyOf(here, c))) {
            tried.add(keyOf(here, c));
            if (run.skipped.length < 60) run.skipped.push({ label: `${c.role} "${c.name.slice(0, 60)}"`, reason });
          }
          return !reason;
        })
        .map(({ c }) => ({ c, s: scoreCandidate(c, visitedPaths, tried, here) }))
        .filter((x) => x.s > 0)
        .sort((a, b) => b.s - a.s);

      if (!options.length && !reprobed.has(here)) {
        // The page may have finished loading since the last look, or a click changed it. Look once more.
        reprobed.add(here);
        await page.waitForTimeout(2000);
        pr = await probe(page).catch(() => null);
        i--;
        continue;
      }
      if (!options.length) {
        const back = frontier.pop();
        if (!back) {
          log("Nothing left to try.");
          break;
        }
        await page.goto(back, { waitUntil: "domcontentloaded" }).catch(() => {});
        await settle(page);
        rec.drain();
        pr = await probe(page).catch(() => null);
        i--;
        continue;
      }
      if (options.length > 1 && !frontier.includes(here)) frontier.push(here);

      const { c } = options[0];
      tried.add(keyOf(here, c));
      const action: Action = { kind: "click", url: here, role: c.role, name: c.name, nth: c.nth };
      const label = `Click ${c.role} "${c.name.slice(0, 60)}"`;
      log(`${String(i).padStart(2)} ${label}`);
      const ts = Date.now();
      rec.drain();
      const box = { x: c.x, y: c.y, w: c.w, h: c.h };
      const out = await performClick(page, ctx, action, rec);
      const stepIds: string[] = [];
      let note: string | undefined;
      if (out.error) {
        note = `Could not click: ${out.error.slice(0, 160)}`;
      } else if (out.dead && c.role === "button" && !rec.pending()) {
        stepIds.push(
          ...(await addSignals(
            [{ kind: "dead_click", severity: 2, title: `Button "${c.name.slice(0, 50)}" does nothing`, detail: "No navigation, no new tab, no network request and no change on the page within 1.5s of the click.", signature: `dead|${keyOf(here, c)}`, thirdParty: false, box }],
            i,
            action,
            here
          ))
        );
      } else if (out.popupUrl) {
        note = `Opened a new tab: ${out.popupUrl}`;
      }
      if (rec.documentStatus === 403 || rec.documentStatus === 429) blockedHits++;
      if (blockedHits >= 3) {
        await addSignals([{ kind: "blocked_by_site", severity: 1, title: "Site started blocking automated browsing", detail: "Three or more 403/429 responses to page loads. The run stopped to respect the site.", signature: "blocked", thirdParty: false }], i, undefined, page.url());
        log("Site is blocking us. Stopping politely.");
        break;
      }
      if (out.navigated) await dismissOverlays(page);
      const insp = await inspectPage(i, action);
      stepIds.push(...insp.ids);
      pr = insp.probe;
      if (out.navigated && pr) {
        const p = new URL(page.url()).pathname + new URL(page.url()).search;
        if (!visitedPaths.has(p)) {
          visitedPaths.add(p);
          run.pagesVisited.push(page.url());
          stepIds.push(...(await checkLinks(pr, i)));
        }
      }
      pushStep({ index: i, action, label, urlBefore: here, urlAfter: page.url(), title: pr?.title ?? "", screenshot: await snap(i), box, bugIds: [...new Set(stepIds)], ms: Date.now() - ts, note });
    }

    const video = page.video();
    await ctx.close();
    if (video) {
      const vpath = await video.path().catch(() => null);
      if (vpath) {
        const dest = path.join(o.outDir, "session.webm");
        try {
          renameSync(vpath, dest);
          run.video = "session.webm";
        } catch {}
      }
    }

    run.bugs = mergeDuplicates([...bugs.values()], run);
    if (replays > 0) await replayAll(browser, run, startUrl, replays, pace, log);
  } finally {
    await browser.close();
  }
  run.finishedAt = new Date().toISOString();
  return run;
}

/** Re-run each bug's trigger in a fresh browser. Confirmed if it reproduces in at least 2 of 3 tries. */
async function replayAll(browser: Browser, run: QaRun, startUrl: string, n: number, pace: number, log: (l: string) => void) {
  const toReplay = run.bugs.filter((b) => b.kind !== "blocked_by_site" && b.kind !== "slow_page").slice(0, 30);
  if (toReplay.length) log(`\nReplaying ${toReplay.length} bug(s) ${n}x each in a fresh browser...`);
  for (const b of run.bugs) if (!toReplay.includes(b)) b.status = "unverified";
  for (const bug of toReplay) {
    let reproduced = 0;
    for (let k = 0; k < n; k++) {
      if (await reproduces(browser, bug, startUrl, run.viewport)) reproduced++;
      await sleep(Math.min(pace, 1500));
      // Stop early once the outcome can't change.
      if (reproduced >= 2 || k + 1 - reproduced > n - 2) {
        bug.replays = { tried: k + 1, reproduced };
        break;
      }
      bug.replays = { tried: k + 1, reproduced };
    }
    const need = Math.min(2, n);
    bug.status = (bug.replays?.reproduced ?? 0) >= need ? "confirmed" : (bug.replays?.reproduced ?? 0) > 0 ? "flaky" : "unverified";
    log(`  ${bug.id} ${bug.status} (${bug.replays?.reproduced}/${bug.replays?.tried})`);
  }
}

async function reproduces(browser: Browser, bug: Bug, startUrl: string, vp: "desktop" | "mobile"): Promise<boolean> {
  const ctx = await newContext(browser, vp);
  try {
    const page = await ctx.newPage();
    const rec = new Recorder(page, startUrl);
    if (bug.kind === "broken_link") {
      const u = bug.detail.split(" ").slice(1).join(" ");
      const r = await ctx.request.get(u, { timeout: 12000, maxRedirects: 5 }).catch(() => null);
      return !!r && String(r.status()) === bug.detail.split(" ")[0];
    }
    const a = bug.action;
    const loadUrl = a?.kind === "click" ? a.url : bug.url;
    await page.goto(loadUrl, { waitUntil: "domcontentloaded", timeout: 30000 }).catch(() => {});
    await settle(page);
    await dismissOverlays(page);
    let signals: Signal[] = [];
    if (a?.kind === "click") {
      rec.drain();
      const out = await performClick(page, ctx, a, rec);
      if (bug.kind === "dead_click") return out.dead && !out.error && !rec.pending();
      if (out.error) return false;
    }
    signals = rec.drain();
    const pr = await probe(page).catch(() => null);
    if (pr) signals.push(...issueSignals(pr.issues, pr.url, vp));
    return signals.some((s) => s.signature === bug.signature);
  } finally {
    await ctx.close();
  }
}

/** One root cause, one bug: a 404 page reached by clicking a link that the link checker also flagged,
 * or a broken image whose 404 request was also logged. Keep the more useful report and drop the echo. */
function mergeDuplicates(all: Bug[], run: QaRun): Bug[] {
  const target = (b: Bug) => {
    const u = b.kind === "broken_link" ? b.detail.split(" ").slice(1).join(" ") : b.kind === "http_error_page" ? b.url : b.kind === "broken_image" ? b.detail : b.kind === "failed_request" && /image/.test(b.title) ? b.detail.split(" ").slice(2).join(" ") : "";
    return u.replace(/^https?:\/\//, "").split(/[?#]/)[0];
  };
  const drop = new Map<string, string>();
  for (const b of all) {
    const t = target(b);
    if (!t) continue;
    if (b.kind === "http_error_page" && all.some((x) => x.kind === "broken_link" && target(x) === t)) drop.set(b.id, all.find((x) => x.kind === "broken_link" && target(x) === t)!.id);
    if (b.kind === "failed_request" && all.some((x) => x.kind === "broken_image" && target(x) === t)) drop.set(b.id, all.find((x) => x.kind === "broken_image" && target(x) === t)!.id);
  }
  for (const s of run.steps) s.bugIds = [...new Set(s.bugIds.map((id) => drop.get(id) ?? id))];
  return all.filter((b) => !drop.has(b.id));
}
