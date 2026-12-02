// Guardrails for running on real production sites. The agent is read-only by design:
// it never types into fields, never submits forms, stays on the start site, honours robots.txt,
// and paces itself like a person browsing.
import type { Candidate } from "./types.js";

/** Labels the agent must never click. Matched against the accessible name. */
const BLOCKED_LABEL =
  /\b(log ?out|sign ?out|delete|remove|cancel (my|your)|close (my|your)? ?account|unsubscribe|pay( now)?|make payment|transfer|send money|submit|confirm|place order|buy now|checkout|proceed to pay|book now|apply now|block card|deactivate|report (lost|fraud))\b/i;

/** Hrefs the agent skips: downloads, other apps, and script URLs that could do anything. */
const BLOCKED_HREF = /^(mailto:|tel:|sms:|whatsapp:|intent:|market:|data:)|\.(pdf|zip|apk|exe|dmg|msi|docx?|xlsx?|pptx?|csv)(\?|#|$)/i;

export function sameSite(a: string, b: string): boolean {
  try {
    const ha = new URL(a).hostname.replace(/^www\./, "");
    const hb = new URL(b).hostname.replace(/^www\./, "");
    return ha === hb || ha.endsWith("." + hb) || hb.endsWith("." + ha);
  } catch {
    return false;
  }
}

/** Rough registrable domain, enough to tell first-party from third-party requests. */
export function siteKey(url: string): string {
  try {
    const parts = new URL(url).hostname.split(".");
    const twoLevel = /^(co|com|net|org|gov|ac|edu|nic|gen|firm|ind)$/.test(parts[parts.length - 2] ?? "");
    return parts.slice(twoLevel ? -3 : -2).join(".");
  } catch {
    return "";
  }
}

export function isThirdParty(resourceUrl: string, startUrl: string) {
  return siteKey(resourceUrl) !== siteKey(startUrl);
}

export function blockReason(c: Candidate, startUrl: string, robots: Robots): string | null {
  if (BLOCKED_LABEL.test(c.name)) return "could change state (blocked label)";
  if (c.rawHref && BLOCKED_HREF.test(c.rawHref)) return "download or external app link";
  if (c.href && /^https?:/.test(c.href)) {
    if (!sameSite(c.href, startUrl)) return "leaves the site";
    if (!robots.allowed(c.href)) return "disallowed by robots.txt";
  }
  return null;
}

export interface Robots {
  allowed(url: string): boolean;
  crawlDelayMs?: number;
}

/** Minimal robots.txt reader for the `*` group: Disallow/Allow prefixes with longest-match wins, plus Crawl-delay. */
export async function loadRobots(startUrl: string, fetchText: (u: string) => Promise<string | null>): Promise<Robots> {
  const origin = new URL(startUrl).origin;
  const txt = await fetchText(origin + "/robots.txt").catch(() => null);
  if (!txt) return { allowed: () => true };
  const rules: { allow: boolean; path: string }[] = [];
  let crawlDelayMs: number | undefined;
  let inStar = false;
  let sawRuleInGroup = false;
  for (const raw of txt.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, "").trim();
    const m = line.match(/^([a-z-]+)\s*:\s*(.*)$/i);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const val = m[2].trim();
    if (key === "user-agent") {
      if (sawRuleInGroup) inStar = false;
      sawRuleInGroup = false;
      if (val === "*") inStar = true;
    } else if (inStar && (key === "disallow" || key === "allow")) {
      sawRuleInGroup = true;
      if (val) rules.push({ allow: key === "allow", path: val });
    } else if (inStar && key === "crawl-delay") {
      const s = Number(val);
      if (s > 0) crawlDelayMs = Math.min(s, 20) * 1000;
    }
  }
  const toRe = (p: string) => new RegExp("^" + p.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\\\$$/, "$"));
  const compiled = rules.map((r) => ({ ...r, re: toRe(r.path), len: r.path.length }));
  return {
    crawlDelayMs,
    allowed(url: string) {
      if (!sameSite(url, startUrl)) return true;
      const u = new URL(url);
      const p = u.pathname + u.search;
      let best: { allow: boolean; len: number } | null = null;
      for (const r of compiled) if (r.re.test(p) && (!best || r.len > best.len)) best = r;
      return best ? best.allow : true;
    },
  };
}
