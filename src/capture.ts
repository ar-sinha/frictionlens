// Stage 1-3: load the page, extract the element table, run axe, draw set-of-marks, take screenshots.
import { chromium, type Browser, type Page } from "playwright";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { VIEWPORTS, type AxeViolation, type Capture, type ViewportCapture, type ViewportName } from "./types.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const inPage = (file: string) => readFileSync(path.join(here, "browser", file), "utf8").trim().replace(/;\s*$/, "");
const EXTRACT = inPage("extract.js");
const OVERLAY = inPage("overlay.js");
const AXE_SRC = readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");

export interface CaptureOptions {
  viewports?: ViewportName[];
  /** Max viewport-height tiles per viewport. Caps cost on very long pages. */
  maxTiles?: number;
  maxMarks?: number;
  timeoutMs?: number;
}

const CONSENT = /^(accept|accept all|accept all cookies|allow all|agree|i agree|got it|ok|okay|allow cookies)$/i;

async function dismissConsent(page: Page) {
  try {
    const buttons = page.locator("button, a[role=button], [role=button]");
    const n = Math.min(await buttons.count(), 60);
    for (let i = 0; i < n; i++) {
      const b = buttons.nth(i);
      const t = ((await b.innerText({ timeout: 300 }).catch(() => "")) || "").trim();
      if (CONSENT.test(t) && (await b.isVisible().catch(() => false))) {
        await b.click({ timeout: 1000 }).catch(() => {});
        await page.waitForTimeout(400);
        return;
      }
    }
  } catch {
    /* best effort */
  }
}

async function scrollThrough(page: Page, maxHeight: number) {
  // Trigger lazy-loaded content, then return to the top.
  for (let y = 0; y < maxHeight; y += 600) {
    await page.evaluate((yy) => window.scrollTo(0, yy), y);
    await page.waitForTimeout(120);
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(300);
}

async function runAxe(page: Page, maxHeight: number): Promise<AxeViolation[]> {
  await page.addScriptTag({ content: AXE_SRC });
  const out = await page.evaluate(`(async () => {
    const r = await window.axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa"] }, resultTypes: ["violations"] });
    return r.violations.map(v => ({
      rule: v.id, impact: v.impact || "minor", help: v.help,
      nodes: v.nodes.slice(0, 8).map(n => {
        const t = n.target.join(" ");
        let el = null; try { el = document.querySelector(t); } catch (e) {}
        const b = el ? el.getBoundingClientRect() : { left: 0, top: 0, width: 0, height: 0 };
        const d = el && el.closest("[data-defect]");
        return { target: t, html: (n.html || "").slice(0, 160), x: Math.round(b.left), y: Math.round(b.top + window.scrollY), w: Math.round(b.width), h: Math.round(b.height), defectTag: d ? d.getAttribute("data-defect") : undefined };
      }).filter(n => n.y <= ${maxHeight})
    })).filter(v => v.nodes.length > 0);
  })()`);
  return out as AxeViolation[];
}

async function captureViewport(browser: Browser, url: string, vp: ViewportName, opts: Required<CaptureOptions>): Promise<{ cap: ViewportCapture; title: string }> {
  const spec = VIEWPORTS[vp];
  const context = await browser.newContext({
    viewport: { width: spec.width, height: spec.height },
    isMobile: spec.isMobile,
    hasTouch: spec.isMobile,
    deviceScaleFactor: 1,
    userAgent: spec.isMobile
      ? "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1"
      : "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
  });
  const page = await context.newPage();
  try {
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: opts.timeoutMs });
    await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
    await dismissConsent(page);
    const maxHeight = spec.height * opts.maxTiles;
    await scrollThrough(page, maxHeight);

    const ex = (await page.evaluate(`(${EXTRACT})(${JSON.stringify({ maxHeight, foldHeight: spec.height, maxMarks: opts.maxMarks })})`)) as {
      elements: ViewportCapture["elements"];
      forms: ViewportCapture["stats"]["forms"];
      h1Count: number;
      transferKB: number;
      loadMs: number;
      pageHeight: number;
    };
    const axe = await runAxe(page, maxHeight);
    const height = Math.max(spec.height, Math.min(ex.pageHeight, maxHeight));
    const clip = { x: 0, y: 0, width: spec.width, height };
    const screenshot = await page.screenshot({ fullPage: true, clip });

    await page.evaluate(`(${OVERLAY})(${JSON.stringify(ex.elements.map(({ id, x, y, w, h }) => ({ id, x, y, w, h })))})`);
    const annotated = await page.screenshot({ fullPage: true, clip });
    const tiles: ViewportCapture["tiles"] = [];
    for (let i = 0, y0 = 0; y0 < height && i < opts.maxTiles; i++, y0 += spec.height) {
      const y1 = Math.min(height, y0 + spec.height);
      tiles.push({ index: i, y0, y1, png: await page.screenshot({ fullPage: true, clip: { x: 0, y: y0, width: spec.width, height: y1 - y0 } }) });
    }
    return {
      title: await page.title(),
      cap: {
        viewport: vp,
        width: spec.width,
        foldHeight: spec.height,
        pageHeight: height,
        screenshot,
        annotated,
        tiles,
        elements: ex.elements,
        axe,
        stats: { forms: ex.forms, h1Count: ex.h1Count, transferKB: ex.transferKB, loadMs: ex.loadMs },
      },
    };
  } finally {
    await context.close();
  }
}

export async function capture(url: string, options: CaptureOptions = {}): Promise<Capture> {
  const opts: Required<CaptureOptions> = {
    viewports: options.viewports ?? ["desktop", "mobile"],
    maxTiles: options.maxTiles ?? 3,
    maxMarks: options.maxMarks ?? 80,
    timeoutMs: options.timeoutMs ?? 30000,
  };
  const browser = await chromium.launch(process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {});
  try {
    const viewports: ViewportCapture[] = [];
    let title = "";
    for (const vp of opts.viewports) {
      const r = await captureViewport(browser, url, vp, opts);
      viewports.push(r.cap);
      title ||= r.title;
    }
    return { url, title, capturedAt: new Date().toISOString(), viewports };
  } finally {
    await browser.close();
  }
}
