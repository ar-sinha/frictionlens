// The pipeline: capture -> measured checks -> critique -> verify -> rank.
import { capture, type CaptureOptions } from "./capture.js";
import { measuredChecks } from "./checks.js";
import { buildParts, type ModelFinding } from "./prompt.js";
import { estimateCost, getProvider } from "./providers.js";
import type { AuditResult, Capture } from "./types.js";
import { rank, verify } from "./verify.js";

export interface AuditOptions extends CaptureOptions {
  /** Model name, e.g. gemini-3.5-flash or claude-opus-5-5. Omit to auto-pick from available keys. */
  model?: string;
  /** Skip the model and report measured checks only. */
  measuredOnly?: boolean;
  /** Skip the verifier (for ablation evals only). */
  noVerify?: boolean;
  limit?: number;
}

export async function auditCapture(cap: Capture, opts: AuditOptions = {}): Promise<AuditResult & { raw?: ModelFinding[] }> {
  const measured = measuredChecks(cap);
  const provider = opts.measuredOnly ? null : getProvider(opts.model);
  if (!provider) {
    if (!opts.measuredOnly) console.error("No GEMINI_API_KEY or ANTHROPIC_API_KEY set: running measured checks only.");
    return { url: cap.url, title: cap.title, capturedAt: cap.capturedAt, model: null, findings: rank(measured, [], cap, opts.limit), rejected: [] };
  }
  const { output, usage } = await provider.critique(buildParts(cap, measured));
  const checked = verify(output.findings, cap);
  // Ablation mode keeps everything the model said, so evals can measure what the verifier removes.
  const kept = opts.noVerify ? [...checked.kept, ...checked.rejected] : checked.kept;
  const rejected = opts.noVerify ? [] : checked.rejected;
  return {
    url: cap.url,
    title: cap.title,
    capturedAt: cap.capturedAt,
    model: provider.model,
    findings: rank(measured, kept, cap, opts.limit),
    rejected,
    raw: output.findings,
    usage: { ...usage, costUSD: estimateCost(provider.model, usage) },
  };
}

export async function audit(url: string, opts: AuditOptions = {}) {
  const cap = await capture(url, opts);
  return { cap, result: await auditCapture(cap, opts) };
}
