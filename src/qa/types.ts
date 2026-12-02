// Types for the QA agent: an explorer that clicks through a live site, oracles that turn
// browser signals into bug candidates, and a replay step that confirms each one before it is reported.

export interface Candidate {
  role: string;
  name: string;
  nth: number;
  href: string;
  rawHref: string;
  target: string;
  inNav: boolean;
  inFooter: boolean;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PageIssue {
  kind: string;
  detail: string;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
}

export interface ProbeResult {
  title: string;
  url: string;
  loadMs: number;
  pageHeight: number;
  candidates: Candidate[];
  issues: PageIssue[];
}

/** What the agent did. Replayable: go to `url`, find the element by role + name + index, click it. */
export interface Action {
  kind: "goto" | "click";
  url: string;
  role?: string;
  name?: string;
  nth?: number;
}

export type BugKind =
  | "js_exception"
  | "console_error"
  | "http_error_page"
  | "broken_link"
  | "failed_request"
  | "dead_click"
  | "broken_image"
  | "horizontal_overflow"
  | "text_leak"
  | "insecure_form"
  | "mixed_content"
  | "unlabeled_inputs"
  | "no_viewport_meta"
  | "slow_page"
  | "blocked_by_site";

export interface Bug {
  id: string;
  kind: BugKind;
  severity: 1 | 2 | 3;
  title: string;
  detail: string;
  /** Page where it shows up. */
  url: string;
  viewport: "desktop" | "mobile";
  /** The action that triggered it, when it needs one. Page-level bugs only need a load. */
  action?: Action;
  /** Dedupe key: same signature = same bug. */
  signature: string;
  thirdParty: boolean;
  screenshot?: string;
  box?: { x: number; y: number; w: number; h: number };
  stepIndex: number;
  /** Replay result: how many of the replays reproduced it. */
  replays?: { tried: number; reproduced: number };
  status: "confirmed" | "flaky" | "unverified";
}

export interface Step {
  index: number;
  action: Action;
  /** Human sentence for the timeline. */
  label: string;
  urlBefore: string;
  urlAfter: string;
  title: string;
  screenshot: string;
  box?: { x: number; y: number; w: number; h: number };
  bugIds: string[];
  ms: number;
  note?: string;
}

export interface QaRun {
  startUrl: string;
  viewport: "desktop" | "mobile";
  startedAt: string;
  finishedAt: string;
  steps: Step[];
  bugs: Bug[];
  skipped: { label: string; reason: string }[];
  pagesVisited: string[];
  video?: string;
  /** Set when the run could not test the site at all. */
  stopReason?: string;
  settings: Record<string, unknown>;
}
