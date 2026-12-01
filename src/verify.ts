// Stage 5: verify model findings against the captured page, then merge, dedupe, rank and cap.
// The verifier is the product. A model finding that can't be tied to the page never reaches the report.
import type { ModelFinding } from "./prompt.js";
import type { Capture, Finding, PageElement } from "./types.js";

const norm = (s: string) =>
  s.toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[^\p{L}\p{N}'"$%.,!? ]+/gu, " ").replace(/\s+/g, " ").trim();

function claimHolds(claim: Finding["claimType"], els: PageElement[], cap: Capture, viewport: string): { ok: boolean; note: string } {
  const vp = cap.viewports.find((v) => v.viewport === viewport)!;
  switch (claim) {
    case "none":
      return { ok: true, note: "" };
    case "cta_below_fold":
      return els.every((e) => !e.aboveFold) ? { ok: true, note: "CTA position confirmed below the fold" } : { ok: false, note: "cited element is above the fold" };
    case "low_contrast":
      return els.some((e) => e.contrast !== null && e.contrast < 4.5) ? { ok: true, note: "contrast below 4.5:1 confirmed" } : { ok: false, note: "measured contrast passes 4.5:1" };
    case "small_tap_target":
      return els.some((e) => e.w < 24 || e.h < 24) ? { ok: true, note: "size under 24px confirmed" } : { ok: false, note: "cited targets are at least 24px" };
    case "missing_alt":
      return els.some((e) => e.text.startsWith("[image, no alt") || e.text.includes("(empty alt)")) ? { ok: true, note: "missing alt confirmed" } : { ok: false, note: "cited images have alt text" };
    case "too_many_fields":
      return vp.stats.forms.some((f) => f.fields > 5) ? { ok: true, note: "long form confirmed" } : { ok: false, note: "no form with more than 5 fields" };
    case "text_too_small":
      return els.some((e) => e.fontSize < 14) ? { ok: true, note: "font size under 14px confirmed" } : { ok: false, note: "cited text is 14px or larger" };
  }
}

let seq = 0;

/** Turn raw model output into checked findings. Returns kept and rejected lists. */
export function verify(raw: ModelFinding[], cap: Capture): { kept: Finding[]; rejected: Finding[] } {
  const kept: Finding[] = [];
  const rejected: Finding[] = [];
  for (const r of raw) {
    const vp = cap.viewports.find((v) => v.viewport === r.viewport) ?? cap.viewports[0];
    const notes: string[] = [];
    const f: Finding = {
      id: `a${++seq}`,
      source: "model",
      viewport: vp.viewport,
      category: r.category,
      title: r.title,
      elementIds: [...new Set(r.element_ids)],
      evidence: r.evidence,
      quote: r.quote?.trim() || undefined,
      claimType: r.claim_type,
      why: r.why,
      fix: r.fix,
      severity: Math.min(4, Math.max(1, Math.round(r.severity))) as Finding["severity"],
      confidence: Math.min(1, Math.max(0, r.confidence)),
    };
    let status: "verified" | "downgraded" | "rejected" = "verified";

    // Check 1: cited elements exist in this viewport.
    const known = f.elementIds.filter((id) => vp.elements.some((e) => e.id === id));
    const unknown = f.elementIds.filter((id) => !known.includes(id));
    if (f.elementIds.length === 0) {
      status = "rejected";
      notes.push("cites no element");
    } else if (known.length === 0) {
      status = "rejected";
      notes.push(`cited element(s) #${unknown.join(", #")} don't exist on ${vp.viewport}`);
    } else if (unknown.length > 0) {
      notes.push(`dropped unknown element(s) #${unknown.join(", #")}`);
      f.elementIds = known;
    }
    const els = vp.elements.filter((e) => f.elementIds.includes(e.id));

    // Check 2: quoted text actually appears, ideally in the cited element.
    if (status !== "rejected" && f.quote) {
      const q = norm(f.quote);
      const inCited = els.some((e) => norm(e.text).includes(q) || (q.length > 12 && q.includes(norm(e.text)) && norm(e.text).length > 8));
      const anywhere = vp.elements.some((e) => norm(e.text).includes(q));
      if (inCited) notes.push("quote found in cited element");
      else if (anywhere) {
        const where = vp.elements.find((e) => norm(e.text).includes(q))!;
        status = "downgraded";
        f.confidence = Math.min(f.confidence, 0.6);
        notes.push(`quote found in #${where.id}, not in the cited element`);
      } else {
        status = "rejected";
        notes.push(`quoted text "${f.quote.slice(0, 60)}" not found on the page`);
      }
    }

    // Check 3: claims with a code answer must agree with the measurement.
    if (status !== "rejected") {
      const c = claimHolds(f.claimType, els, cap, vp.viewport);
      if (!c.ok) {
        status = "rejected";
        notes.push(`claim contradicted by measurement: ${c.note}`);
      } else if (c.note) notes.push(c.note);
    }

    f.verify = { status, notes };
    f.defectTags = [...new Set(els.map((e) => e.defectTag).filter((t): t is string => !!t))];
    (status === "rejected" ? rejected : kept).push(f);
  }
  return { kept, rejected };
}

/** Merge measured and model findings, drop duplicates, score and cap. */
export function rank(measured: Finding[], model: Finding[], cap: Capture, limit = 10): Finding[] {
  const all = [...measured.map((f) => ({ ...f, verify: f.verify ?? { status: "verified" as const, notes: ["measured by code"] } })), ...model];
  const elOf = (f: Finding) => cap.viewports.find((v) => v.viewport === f.viewport)!.elements.filter((e) => f.elementIds.includes(e.id));
  for (const f of all) {
    const els = elOf(f);
    const prominent = els.some((e) => e.aboveFold) ? 1.3 : 1;
    f.score = Math.round(f.severity * f.confidence * prominent * 100) / 100;
  }
  all.sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
  // Dedupe: same category on an element with the same text, across viewports or sources.
  const seen = new Set<string>();
  const out: Finding[] = [];
  for (const f of all) {
    const keyEls = elOf(f).map((e) => norm(e.text).slice(0, 40)).sort().join("|");
    const key = `${f.category}:${keyEls || f.title}`;
    const claimKey = f.claimType !== "none" ? `${f.claimType}:${keyEls}` : "";
    if (seen.has(key) || (claimKey && seen.has(claimKey))) continue;
    seen.add(key);
    if (claimKey) seen.add(claimKey);
    out.push(f);
  }
  return out.slice(0, limit);
}
