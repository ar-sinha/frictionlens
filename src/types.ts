// Shared types for the FrictionLens pipeline.

export type ViewportName = "desktop" | "mobile";

export const VIEWPORTS: Record<ViewportName, { width: number; height: number; isMobile: boolean }> = {
  desktop: { width: 1440, height: 900, isMobile: false },
  mobile: { width: 390, height: 844, isMobile: true },
};

/** One marked element on the page. Coordinates are CSS pixels relative to the top of the page. */
export interface PageElement {
  id: number;
  tag: string;
  role: string;
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
  fontSize: number;
  fontWeight: number;
  color: string;
  background: string;
  /** WCAG contrast ratio of text against the effective background, null if not text. */
  contrast: number | null;
  aboveFold: boolean;
  interactive: boolean;
  /** Looks like a primary call to action (filled button or button-styled link). */
  ctaLike: boolean;
  /** Eval-only: value of the nearest data-defect attribute. Never sent to the model. */
  defectTag?: string;
}

export interface AxeViolation {
  rule: string;
  impact: string;
  help: string;
  nodes: { target: string; x: number; y: number; w: number; h: number; defectTag?: string; html: string }[];
}

export interface ViewportCapture {
  viewport: ViewportName;
  width: number;
  foldHeight: number;
  pageHeight: number;
  /** Clean screenshot of the captured region (PNG). */
  screenshot: Buffer;
  /** Same region with numbered set-of-marks overlays (PNG). */
  annotated: Buffer;
  /** Annotated screenshot split into viewport-height tiles for the model. */
  tiles: { index: number; y0: number; y1: number; png: Buffer }[];
  elements: PageElement[];
  axe: AxeViolation[];
  stats: { forms: { fields: number; elementIds: number[] }[]; h1Count: number; transferKB: number; loadMs: number };
}

export interface Capture {
  url: string;
  title: string;
  capturedAt: string;
  viewports: ViewportCapture[];
}

export const CATEGORIES = [
  "clarity",
  "cta",
  "trust",
  "friction",
  "hierarchy",
  "accessibility",
  "mobile",
  "performance",
] as const;
export type Category = (typeof CATEGORIES)[number];

/** Claims that have a code answer, so the verifier can check them. */
export const CLAIM_TYPES = [
  "none",
  "cta_below_fold",
  "low_contrast",
  "small_tap_target",
  "missing_alt",
  "too_many_fields",
  "text_too_small",
] as const;
export type ClaimType = (typeof CLAIM_TYPES)[number];

export interface Finding {
  id: string;
  source: "measured" | "model";
  viewport: ViewportName;
  category: Category;
  title: string;
  elementIds: number[];
  /** Optional raw box for findings with no marked element (some axe nodes). */
  box?: { x: number; y: number; w: number; h: number };
  evidence: string;
  quote?: string;
  claimType: ClaimType;
  why: string;
  fix: string;
  severity: 1 | 2 | 3 | 4;
  confidence: number;
  verify?: { status: "verified" | "downgraded" | "rejected"; notes: string[] };
  score?: number;
  /** Eval-only: defect tags of the elements this finding points at. */
  defectTags?: string[];
}

export interface AuditResult {
  url: string;
  title: string;
  capturedAt: string;
  model: string | null;
  findings: Finding[];
  rejected: Finding[];
  usage?: { inputTokens: number; outputTokens: number; cacheReadTokens: number; costUSD: number; latencyMs: number };
}
