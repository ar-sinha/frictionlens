// The critique prompt and output schema. Shared by every provider and by the MCP host path,
// so a Gemini run, a Claude API run and a Claude Code run all answer the same question.
import { z } from "zod";
import { CATEGORIES, CLAIM_TYPES, type Capture, type Finding, type ViewportCapture } from "./types.js";

export const PROMPT_VERSION = "critique-v1";

export const ModelFindingSchema = z.object({
  viewport: z.enum(["desktop", "mobile"]),
  category: z.enum(CATEGORIES),
  title: z.string().describe("One line, specific to this page"),
  element_ids: z.array(z.number().int()).describe("IDs of the numbered magenta boxes this finding is about"),
  quote: z.string().describe("Exact visible text from the page this finding is about, or empty string"),
  claim_type: z.enum(CLAIM_TYPES),
  evidence: z.string().describe("What on the page shows the problem"),
  why: z.string().describe("Why it likely costs conversions or comprehension"),
  fix: z.string().describe("A concrete change, specific to this page"),
  severity: z.number().int().min(1).max(4),
  confidence: z.number().min(0).max(1),
});
export const CritiqueSchema = z.object({ findings: z.array(ModelFindingSchema) });
export type ModelFinding = z.infer<typeof ModelFindingSchema>;
export type CritiqueOutput = z.infer<typeof CritiqueSchema>;

export const SYSTEM_PROMPT = `You are a senior conversion-rate and UX reviewer auditing a landing page from static screenshots.

You get, for each viewport (desktop 1440px wide, mobile 390px wide):
- screenshots split into tiles, top to bottom, with every meaningful element outlined in magenta and labelled with a number
- an element table with each number's tag, visible text, position, font size, text contrast ratio, whether it is above the fold, and whether it looks like a call-to-action button
- issues that code has already measured (contrast, alt text, tap targets, form length and so on)

Your job is the judgement code cannot make. Look for, in order of conversion impact:
- clarity: can a first-time visitor tell within five seconds what this is, who it is for and why it beats the alternative? Vague or jargon headlines, missing specifics.
- cta: is there one obvious next step above the fold? Competing CTAs of equal weight, weak or unclear CTA copy, CTA that doesn't match the promise.
- trust: is there proof proportional to the ask (logos, numbers, testimonials, pricing transparency, security) near the point of decision?
- friction: unnecessary steps, long forms, surprises, unclear pricing, distracting elements that pull away from the goal.
- hierarchy: does visual weight guide the eye to the headline, then the value, then the CTA? Walls of text, everything shouting, key info buried.
- mobile: problems that appear only on the mobile layout (CTA pushed down, cramped or overlapping content, text that becomes unreadable).

Rules. Breaking these makes a finding worthless:
1. Every finding must cite the element number(s) it is about in element_ids, using only numbers that appear in the element table for that viewport.
2. If the finding is about wording, copy the exact visible text into quote. Never paraphrase inside quote. Use an empty string if not about wording.
3. Only report what is visible. Do not guess about hover states, animations, page speed, other pages or analytics.
4. Do not repeat the measured issues. They are already in the report.
5. Be specific to this page. A finding that would apply to any landing page is useless. Bad: "Make the value proposition clearer." Good: "Headline 'Built for what's next' (#2) never says the product is invoicing software. The subhead (#4) does, so lead with it."
6. Report at most 10 findings, most important first. Fewer is fine. If the page is strong, return few or none. Never pad.
7. severity: 4 = likely loses most visitors (no clear offer or no way to act), 3 = major, 2 = moderate, 1 = polish.
8. confidence: how sure you are the issue is real, given you only see a static screenshot.
9. claim_type: set it only when the core claim is one of the measurable types (cta_below_fold, low_contrast, small_tap_target, missing_alt, too_many_fields, text_too_small). Otherwise "none".
10. Write plainly. No hype words. No em dashes.

Respond with JSON matching the schema: {"findings": [...]}.`;

const fmt = (n: number | null) => (n === null ? "" : String(n));

export function elementTable(vp: ViewportCapture): string {
  const head = "id\ttag\ttext\tx\ty\tw\th\tfont_px\tcontrast\tabove_fold\tcta_like";
  const rows = vp.elements.map((e) =>
    [e.id, e.tag + (e.role ? `[${e.role}]` : ""), e.text.slice(0, 90).replace(/\t/g, " "), e.x, e.y, e.w, e.h, Math.round(e.fontSize), fmt(e.contrast), e.aboveFold ? "y" : "n", e.ctaLike ? "y" : "n"].join("\t")
  );
  return [head, ...rows].join("\n");
}

export function measuredSummary(measured: Finding[]): string {
  if (measured.length === 0) return "(none)";
  return measured.map((f) => `- [${f.viewport}] ${f.title}${f.elementIds.length ? ` (#${f.elementIds.join(", #")})` : ""}`).join("\n");
}

/** Provider-neutral message parts: text and PNG images in order. */
export type Part = { kind: "text"; text: string } | { kind: "image"; png: Buffer; label: string };

export function buildParts(cap: Capture, measured: Finding[], opts: { mobileTiles?: number } = {}): Part[] {
  const parts: Part[] = [{ kind: "text", text: `Page: ${cap.url}\nTitle: ${cap.title}` }];
  for (const vp of cap.viewports) {
    const tiles = vp.viewport === "mobile" ? vp.tiles.slice(0, opts.mobileTiles ?? 2) : vp.tiles;
    parts.push({ kind: "text", text: `\n## ${vp.viewport.toUpperCase()} (${vp.width}px wide, fold at y=${vp.foldHeight})` });
    for (const t of tiles) {
      parts.push({ kind: "text", text: `${vp.viewport} tile ${t.index + 1} of ${tiles.length}, page y ${t.y0} to ${t.y1}:` });
      parts.push({ kind: "image", png: t.png, label: `${vp.viewport}-tile-${t.index + 1}` });
    }
    parts.push({ kind: "text", text: `${vp.viewport} element table:\n${elementTable(vp)}` });
  }
  parts.push({ kind: "text", text: `\n## Already measured by code (do not repeat)\n${measuredSummary(measured)}\n\nNow return your findings as JSON.` });
  return parts;
}
