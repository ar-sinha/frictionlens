// Oracles: turn raw browser signals into bug candidates. Code decides what is a bug, not a model.
// Each signal gets a signature so the same bug found on five pages is reported once.
import type { Page, Request, Response } from "playwright";
import { isThirdParty } from "./safety.js";
import type { BugKind, PageIssue } from "./types.js";

export interface Signal {
  kind: BugKind;
  severity: 1 | 2 | 3;
  title: string;
  detail: string;
  signature: string;
  thirdParty: boolean;
  box?: { x: number; y: number; w: number; h: number };
}

/** Strip volatile parts (query strings, ids, hashes, numbers) so signatures stay stable across runs. */
export function norm(s: string): string {
  return s
    .replace(/\?[^\s"')]*/g, "")
    .replace(/#[^\s"')]*/g, "")
    .replace(/[0-9a-f]{8,}/gi, "<id>")
    .replace(/\d+/g, "<n>")
    .slice(0, 200);
}

const shortUrl = (u: string) => {
  try {
    const x = new URL(u);
    return x.host + x.pathname.slice(0, 80);
  } catch {
    return u.slice(0, 100);
  }
};

/** Collects console errors, uncaught exceptions and failed requests while an action runs. */
export class Recorder {
  private signals: Signal[] = [];
  requests = 0;
  documentStatus: number | null = null;

  constructor(private page: Page, private startUrl: string) {
    page.on("console", (m) => {
      if (m.type() !== "error") return;
      const text = m.text();
      // Failed resource loads also print a console line; the response handler reports those with more detail.
      if (/Failed to load resource/i.test(text)) return;
      const loc = m.location()?.url ?? "";
      const csp = /Content Security Policy/i.test(text);
      const third = !csp && loc ? isThirdParty(loc, this.startUrl) : false;
      if (csp) {
        const blocked = text.match(/(?:Connecting to|Loading the (?:script|image|stylesheet|font)|Refused to \w+ (?:the )?[a-z ]*?)\s*'([^']+)'/i)?.[1] ?? "";
        this.signals.push({
          kind: "console_error",
          severity: 1,
          title: "Site's own Content Security Policy blocks something it loads",
          detail: text.slice(0, 400),
          signature: `csp|${norm(blocked || text)}`,
          thirdParty: false,
        });
        return;
      }
      this.signals.push({
        kind: "console_error",
        severity: third ? 1 : 2,
        title: third ? "Third-party script logs an error" : "Console error",
        detail: text.slice(0, 400) + (loc ? `\n  at ${shortUrl(loc)}` : ""),
        signature: `console|${norm(text)}`,
        thirdParty: third,
      });
    });
    page.on("pageerror", (e) => {
      const stack = e.stack ?? "";
      const src = stack.match(/https?:\/\/[^\s)]+/)?.[0] ?? "";
      const third = src ? isThirdParty(src, this.startUrl) : false;
      this.signals.push({
        kind: "js_exception",
        severity: third ? 1 : 3,
        title: third ? "Uncaught exception in a third-party script" : "Uncaught JavaScript exception",
        detail: `${e.name}: ${e.message}`.slice(0, 400) + (src ? `\n  at ${shortUrl(src)}` : ""),
        signature: `pageerror|${norm(e.message)}`,
        thirdParty: third,
      });
    });
    page.on("request", () => this.requests++);
    page.on("response", (r) => this.onResponse(r));
    page.on("requestfailed", (r) => this.onFailed(r));
  }

  private onResponse(r: Response) {
    const req = r.request();
    const status = r.status();
    if (req.isNavigationRequest() && req.frame() === this.page.mainFrame()) this.documentStatus = status;
    if (status < 400) return;
    const type = req.resourceType();
    const url = r.url();
    const third = isThirdParty(url, this.startUrl);
    if (req.isNavigationRequest() && req.frame() === this.page.mainFrame()) {
      this.signals.push({
        kind: "http_error_page",
        severity: 3,
        title: status === 404 ? "Link leads to a 404 page" : `Page returns HTTP ${status}`,
        detail: `${status} ${shortUrl(url)}`,
        signature: `doc|${status}|${norm(url)}`,
        thirdParty: third,
      });
      return;
    }
    if (!["script", "stylesheet", "xhr", "fetch", "image", "font", "document"].includes(type)) return;
    // Bot walls (403/429 on everything) are reported once as a run note, not as bugs.
    if ((status === 403 || status === 429) && !third) return;
    this.signals.push({
      kind: "failed_request",
      severity: third ? 1 : type === "script" || type === "xhr" || type === "fetch" ? 2 : 1,
      title: `${third ? "Third-party " : ""}${type} request fails with ${status}`,
      detail: `${status} ${req.method()} ${shortUrl(url)}`,
      signature: `req|${status}|${type}|${norm(url)}`,
      thirdParty: third,
    });
  }

  private onFailed(r: Request) {
    const err = r.failure()?.errorText ?? "failed";
    // Aborts are usually navigation cancelling in-flight requests, not bugs.
    if (/ERR_ABORTED|NS_BINDING_ABORTED|cancelled/i.test(err)) return;
    const url = r.url();
    const third = isThirdParty(url, this.startUrl);
    // Blocked trackers and DNS failures for ad domains are noise unless first-party.
    if (third && /ERR_BLOCKED|ERR_NAME_NOT_RESOLVED/.test(err)) return;
    this.signals.push({
      kind: "failed_request",
      severity: third ? 1 : 2,
      title: `${third ? "Third-party " : ""}${r.resourceType()} request never completes`,
      detail: `${err} ${r.method()} ${shortUrl(url)}`,
      signature: `reqfail|${err}|${norm(url)}`,
      thirdParty: third,
    });
  }

  /** True if anything was recorded since the last drain. */
  pending(): boolean {
    return this.signals.length > 0;
  }

  /** Signals since the last drain. */
  drain(): Signal[] {
    const s = this.signals;
    this.signals = [];
    this.documentStatus = null;
    return s;
  }
}

const ISSUE: Record<string, { kind: BugKind; severity: 1 | 2 | 3; title: string }> = {
  broken_image: { kind: "broken_image", severity: 2, title: "Image fails to load" },
  horizontal_overflow: { kind: "horizontal_overflow", severity: 2, title: "Page scrolls sideways" },
  text_leak: { kind: "text_leak", severity: 2, title: "Raw code or placeholder text shown to users" },
  insecure_form: { kind: "insecure_form", severity: 3, title: "Form sends data over plain HTTP" },
  mixed_content: { kind: "mixed_content", severity: 2, title: "Secure page loads insecure (HTTP) content" },
  no_viewport_meta: { kind: "no_viewport_meta", severity: 2, title: "Page isn't set up for phones" },
  unlabeled_inputs: { kind: "unlabeled_inputs", severity: 1, title: "Form fields without labels" },
};

export function issueSignals(issues: PageIssue[], pageUrl: string, viewport: string): Signal[] {
  const path = (() => {
    try {
      return new URL(pageUrl).pathname;
    } catch {
      return pageUrl;
    }
  })();
  return issues
    .filter((i) => ISSUE[i.kind])
    .map((i) => {
      const spec = ISSUE[i.kind];
      // Overflow is a property of the page layout at one width; images and leaks are keyed by their content.
      const key = i.kind === "horizontal_overflow" || i.kind === "unlabeled_inputs" || i.kind === "no_viewport_meta" ? `${norm(path)}|${viewport}` : norm(i.detail);
      return {
        kind: spec.kind,
        severity: i.kind === "horizontal_overflow" && viewport === "desktop" ? 1 : spec.severity,
        title: spec.title + (i.kind === "horizontal_overflow" ? ` at ${viewport} width` : ""),
        detail: i.detail,
        signature: `${i.kind}|${key}`,
        thirdParty: false,
        box: i.w ? { x: i.x ?? 0, y: i.y ?? 0, w: i.w, h: i.h ?? 0 } : undefined,
      };
    });
}

export function slowPage(loadMs: number, url: string): Signal | null {
  if (loadMs < 8000) return null;
  return {
    kind: "slow_page",
    severity: loadMs > 15000 ? 2 : 1,
    title: `Page takes ${(loadMs / 1000).toFixed(1)}s to load`,
    detail: `Load event at ${loadMs} ms for ${shortUrl(url)}`,
    signature: `slow|${norm(new URL(url).pathname)}`,
    thirdParty: false,
  };
}
