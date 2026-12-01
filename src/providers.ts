// Critic providers. Each one turns the shared prompt into findings plus token usage.
// gemini: free tier via GEMINI_API_KEY (default). claude: ANTHROPIC_API_KEY.
// The third path, "host", has no provider here: the MCP server hands the prompt to Claude Code/Desktop.
import { z } from "zod";
import { CritiqueSchema, SYSTEM_PROMPT, type CritiqueOutput, type Part } from "./prompt.js";

export interface CritiqueUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  latencyMs: number;
}
export interface Provider {
  name: string;
  model: string;
  critique(parts: Part[]): Promise<{ output: CritiqueOutput; usage: CritiqueUsage }>;
}

/** List prices in USD per 1M tokens (input, output), used to estimate what a run would cost on a paid tier.
 * Gemini: ai.google.dev/gemini-api/docs/pricing, read 2026-12-01. Claude: Anthropic model table, cached 2026-11-03. */
export const PRICES: Record<string, { in: number; out: number; cacheRead?: number }> = {
  "gemini-3.5-flash": { in: 1.5, out: 9.0 },
  "gemini-3-flash-preview": { in: 0.5, out: 3.0 },
  "gemini-3.1-flash-lite": { in: 0.25, out: 1.5 },
  "gemini-2.5-flash": { in: 0.3, out: 2.5 },
  "gemini-2.5-flash-lite": { in: 0.1, out: 0.4 },
  "claude-opus-5-5": { in: 4, out: 20, cacheRead: 0.2 },
  "claude-sonnet-5-5": { in: 2, out: 10, cacheRead: 0.1 },
  "claude-haiku-5-5": { in: 0.1, out: 0.5 },
};

export function estimateCost(model: string, u: CritiqueUsage): number {
  const p = PRICES[model];
  if (!p) return NaN;
  return (u.inputTokens * p.in + u.outputTokens * p.out + u.cacheReadTokens * (p.cacheRead ?? p.in)) / 1e6;
}

class GeminiProvider implements Provider {
  name = "gemini";
  constructor(public model: string) {}
  async critique(parts: Part[]) {
    const { GoogleGenAI } = await import("@google/genai");
    const ai = new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      // One attempt only: on a free-tier 429 we stop instead of hammering the API.
      httpOptions: { retryOptions: { attempts: 1 } },
    });
    const t0 = Date.now();
    const res = await ai.models.generateContent({
      model: this.model,
      contents: [
        {
          role: "user",
          parts: parts.map((p) => (p.kind === "text" ? { text: p.text } : { inlineData: { mimeType: "image/png", data: p.png.toString("base64") } })),
        },
      ],
      config: {
        systemInstruction: SYSTEM_PROMPT,
        responseMimeType: "application/json",
        responseJsonSchema: z.toJSONSchema(CritiqueSchema),
        maxOutputTokens: 16000,
      },
    });
    const latencyMs = Date.now() - t0;
    const output = CritiqueSchema.parse(JSON.parse(res.text ?? '{"findings":[]}'));
    const m = res.usageMetadata ?? {};
    return {
      output,
      usage: {
        inputTokens: m.promptTokenCount ?? 0,
        // Thinking tokens are billed as output on Gemini.
        outputTokens: (m.candidatesTokenCount ?? 0) + (m.thoughtsTokenCount ?? 0),
        cacheReadTokens: 0,
        latencyMs,
      },
    };
  }
}

class ClaudeProvider implements Provider {
  name = "claude";
  constructor(public model: string) {}
  async critique(parts: Part[]) {
    const { default: Anthropic } = await import("@anthropic-ai/sdk");
    const { betaZodOutputFormat } = await import("@anthropic-ai/sdk/helpers/beta/zod");
    const client = new Anthropic();
    const t0 = Date.now();
    const supportsFallback = this.model !== "claude-haiku-5-5";
    const res = await client.beta.messages.parse({
      model: this.model,
      max_tokens: 16000,
      // The rubric is identical on every call, so cache it.
      system: [{ type: "text", text: SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }],
      messages: [
        {
          role: "user",
          content: parts.map((p) =>
            p.kind === "text"
              ? { type: "text" as const, text: p.text }
              : { type: "image" as const, source: { type: "base64" as const, media_type: "image/png" as const, data: p.png.toString("base64") } }
          ),
        },
      ],
      output_config: { format: betaZodOutputFormat(CritiqueSchema), effort: "medium" },
      ...(supportsFallback ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
    });
    const latencyMs = Date.now() - t0;
    if (res.stop_reason === "refusal") throw new Error(`Model declined the request (${res.stop_details?.category ?? "no category"})`);
    if (!res.parsed_output) throw new Error(`No parseable output (stop_reason: ${res.stop_reason})`);
    return {
      output: res.parsed_output,
      usage: {
        inputTokens: (res.usage.input_tokens ?? 0) + (res.usage.cache_creation_input_tokens ?? 0),
        outputTokens: res.usage.output_tokens ?? 0,
        cacheReadTokens: res.usage.cache_read_input_tokens ?? 0,
        latencyMs,
      },
    };
  }
}

export const DEFAULT_MODELS = { gemini: "gemini-3.5-flash", claude: "claude-opus-5-5" } as const;

/** Pick a provider from an explicit model name, or from whichever key is set (Gemini first, it's free). */
export function getProvider(model?: string): Provider | null {
  if (model?.startsWith("claude")) return new ClaudeProvider(model);
  if (model?.startsWith("gemini")) return new GeminiProvider(model);
  if (process.env.GEMINI_API_KEY) return new GeminiProvider(DEFAULT_MODELS.gemini);
  if (process.env.ANTHROPIC_API_KEY) return new ClaudeProvider(DEFAULT_MODELS.claude);
  return null;
}
