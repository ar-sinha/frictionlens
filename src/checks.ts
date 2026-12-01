// Stage 2b: measured checks. These are facts code can prove, so they become findings with confidence 1.
import type { Capture, Finding, ViewportCapture } from "./types.js";

let seq = 0;
const nextId = () => `m${++seq}`;

const AXE_SKIP = new Set(["color-contrast"]); // We compute contrast ourselves per marked element, with clearer evidence.

function checksFor(vp: ViewportCapture): Finding[] {
  const out: Finding[] = [];
  const v = vp.viewport;
  const els = vp.elements;
  const defectTags = (ids: number[]) => els.filter((e) => ids.includes(e.id) && e.defectTag).map((e) => e.defectTag!);

  // 1. Primary CTA above the fold.
  const ctas = els.filter((e) => e.ctaLike);
  if (ctas.length > 0 && !ctas.some((e) => e.aboveFold)) {
    const first = ctas[0];
    out.push({
      id: nextId(), source: "measured", viewport: v, category: "cta", claimType: "cta_below_fold",
      title: `No call-to-action button above the fold on ${v}`,
      elementIds: [first.id], defectTags: defectTags([first.id]),
      evidence: `The first button-styled CTA ("${first.text}", #${first.id}) starts at y=${first.y}px. The fold is at ${vp.foldHeight}px.`,
      why: "Visitors who don't scroll never see a way to act.",
      fix: `Move "${first.text}" or a duplicate of it into the first screen, next to the headline.`,
      severity: 3, confidence: 1,
    });
  } else if (ctas.length === 0) {
    out.push({
      id: nextId(), source: "measured", viewport: v, category: "cta", claimType: "none",
      title: `No button-styled call to action found on ${v}`, elementIds: [],
      evidence: "No filled or outlined button or link was found in the captured area.",
      why: "Without a visually distinct next step, the page relies on visitors hunting for a text link.",
      fix: "Add one high-contrast primary button with a specific action label.",
      severity: 3, confidence: 0.8,
    });
  }

  // 2. Low text contrast (WCAG AA: 4.5, or 3 for large text).
  const lowContrast = els.filter((e) => {
    if (e.contrast === null || e.text.length < 2) return false;
    const large = e.fontSize >= 24 || (e.fontSize >= 18.66 && e.fontWeight >= 700);
    return e.contrast < (large ? 3 : 4.5);
  });
  for (const e of lowContrast.slice(0, 6)) {
    const important = e.ctaLike || e.tag === "h1" || e.tag === "h2" || e.tag === "button";
    out.push({
      id: nextId(), source: "measured", viewport: v, category: "accessibility", claimType: "low_contrast",
      title: `Low contrast on "${e.text.slice(0, 50)}"`, elementIds: [e.id], defectTags: defectTags([e.id]),
      evidence: `Contrast ratio ${e.contrast}:1 (${e.color} on ${e.background}). WCAG AA needs ${e.fontSize >= 24 ? "3" : "4.5"}:1.`,
      quote: e.text.slice(0, 80),
      why: important ? "This is a key element and part of the audience will struggle to read it." : "Harder to read, especially on phones outdoors.",
      fix: "Darken the text or lighten the background until the ratio passes.",
      severity: important ? 3 : 2, confidence: 1,
    });
  }

  // 3. Small tap targets on mobile (WCAG 2.2 target size minimum: 24x24).
  if (v === "mobile") {
    const small = els.filter((e) => e.interactive && (e.w < 24 || e.h < 24) && e.text.length > 0);
    if (small.length > 0) {
      const ids = small.slice(0, 8).map((e) => e.id);
      out.push({
        id: nextId(), source: "measured", viewport: v, category: "mobile", claimType: "small_tap_target",
        title: `${small.length} tap target${small.length > 1 ? "s" : ""} smaller than 24px on mobile`, elementIds: ids, defectTags: defectTags(ids),
        evidence: small.slice(0, 4).map((e) => `#${e.id} "${e.text.slice(0, 30)}" is ${e.w}x${e.h}px`).join("; "),
        why: "Small targets cause mis-taps and frustration on touch screens.",
        fix: "Give links and buttons at least 24x24px of tappable area, ideally 44x44px.",
        severity: small.some((e) => e.ctaLike) ? 3 : 2, confidence: 1,
      });
    }
  }

  // 4. Long forms.
  for (const f of vp.stats.forms) {
    if (f.fields > 6) {
      out.push({
        id: nextId(), source: "measured", viewport: v, category: "friction", claimType: "too_many_fields",
        title: `Form asks for ${f.fields} fields`, elementIds: f.elementIds.slice(0, 10), defectTags: defectTags(f.elementIds),
        evidence: `${f.fields} visible input fields in one form.`,
        why: "Every extra field before the value is delivered lowers completion.",
        fix: "Cut to the fields you need to start (often just email), and ask the rest later.",
        severity: f.fields > 8 ? 3 : 2, confidence: 1,
      });
    }
  }

  // 5. Small body text on mobile.
  if (v === "mobile") {
    const tiny = els.filter((e) => (e.tag === "p" || e.tag === "li") && e.fontSize < 12 && e.text.length > 20);
    if (tiny.length >= 2) {
      const ids = tiny.slice(0, 6).map((e) => e.id);
      out.push({
        id: nextId(), source: "measured", viewport: v, category: "mobile", claimType: "text_too_small",
        title: `Body text under 12px on mobile`, elementIds: ids, defectTags: defectTags(ids),
        evidence: tiny.slice(0, 3).map((e) => `#${e.id} at ${e.fontSize}px`).join("; "),
        why: "Text this small forces pinch-zooming.",
        fix: "Use at least 16px for body copy on mobile.",
        severity: 2, confidence: 1,
      });
    }
  }

  // 6. axe-core violations (serious and critical only, desktop only to avoid duplicates).
  if (v === "desktop") {
    for (const a of vp.axe) {
      if (AXE_SKIP.has(a.rule) || !["serious", "critical"].includes(a.impact)) continue;
      const n = a.nodes[0];
      const match = els.filter((e) => a.nodes.some((nd) => Math.abs(nd.x - e.x) < 3 && Math.abs(nd.y - e.y) < 3 && Math.abs(nd.w - e.w) < 3));
      out.push({
        id: nextId(), source: "measured", viewport: v, category: "accessibility",
        claimType: a.rule === "image-alt" ? "missing_alt" : "none",
        title: `${a.help} (${a.nodes.length} element${a.nodes.length > 1 ? "s" : ""})`,
        elementIds: match.map((e) => e.id), box: match.length ? undefined : { x: n.x, y: n.y, w: n.w, h: n.h },
        defectTags: [...new Set(a.nodes.map((nd) => nd.defectTag).filter((t): t is string => !!t))],
        evidence: `axe-core rule "${a.rule}" (${a.impact}): ${n.html}`,
        why: "Fails WCAG 2 A/AA, which excludes some visitors and can be a legal risk in some markets.",
        fix: `See https://dequeuniversity.com/rules/axe/4.10/${a.rule}`,
        severity: a.impact === "critical" ? 3 : 2, confidence: 1,
      });
    }
  }

  // 7. Heavy page.
  if (vp.viewport === "desktop" && vp.stats.transferKB > 5000) {
    out.push({
      id: nextId(), source: "measured", viewport: v, category: "performance", claimType: "none",
      title: `Page transfers ${(vp.stats.transferKB / 1024).toFixed(1)} MB`, elementIds: [],
      evidence: `${vp.stats.transferKB} KB transferred during load.`,
      why: "Heavy pages load slowly on mobile networks, and slow pages lose visitors before they see the offer.",
      fix: "Compress images, lazy-load below-the-fold media, and drop unused scripts.",
      severity: 2, confidence: 1,
    });
  }
  return out;
}

export function measuredChecks(cap: Capture): Finding[] {
  return cap.viewports.flatMap(checksFor);
}
