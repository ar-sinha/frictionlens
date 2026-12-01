// MCP server. Lets Claude Code / Claude Desktop audit pages, including localhost, with no API key:
// capture_page returns the annotated screenshots, element table and rubric so the host model does the critique,
// then submit_findings runs the same verifier and ranking as the CLI and writes the HTML report.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { auditCapture } from "./audit.js";
import { capture } from "./capture.js";
import { measuredChecks } from "./checks.js";
import { ModelFindingSchema, SYSTEM_PROMPT, elementTable, measuredSummary } from "./prompt.js";
import { renderMarkdown, renderReport } from "./report.js";
import type { AuditResult, Capture } from "./types.js";
import { rank, verify } from "./verify.js";

const captures = new Map<string, Capture>();
const outDir = process.env.FRICTIONLENS_OUT ?? path.resolve("frictionlens-reports");

function save(result: AuditResult, cap: Capture) {
  mkdirSync(outDir, { recursive: true });
  const u = new URL(cap.url);
  const file = path.join(outDir, `${(u.hostname || path.basename(u.pathname, ".html")).replace(/\W+/g, "-")}-${Date.now()}.html`);
  writeFileSync(file, renderReport(result, cap));
  writeFileSync(file.replace(/\.html$/, ".json"), JSON.stringify(result, null, 2));
  return file;
}

const server = new McpServer({ name: "frictionlens", version: "0.1.0" });

server.registerTool(
  "capture_page",
  {
    title: "Capture a page for a UX audit",
    description:
      "Load a URL (public or localhost) at desktop and mobile widths. Returns screenshots with numbered element boxes, the element table, issues already measured by code, and the review rubric. Review the page by the rubric, then call submit_findings with your findings so they are verified and turned into a report.",
    inputSchema: {
      url: z.string().describe("Page to audit, e.g. https://example.com or http://localhost:3000"),
      viewports: z.array(z.enum(["desktop", "mobile"])).optional(),
    },
  },
  async ({ url, viewports }) => {
    const cap = await capture(url, { viewports });
    const id = `cap_${Date.now().toString(36)}`;
    captures.set(id, cap);
    const measured = measuredChecks(cap);
    const content: ({ type: "text"; text: string } | { type: "image"; data: string; mimeType: string })[] = [
      {
        type: "text",
        text: `capture_id: ${id}\nPage: ${cap.url}\nTitle: ${cap.title}\n\n# Review rubric (follow exactly)\n${SYSTEM_PROMPT}\n\nWhen done, call submit_findings with capture_id and your findings array.`,
      },
    ];
    for (const vp of cap.viewports) {
      const tiles = vp.viewport === "mobile" ? vp.tiles.slice(0, 2) : vp.tiles;
      content.push({ type: "text", text: `\n## ${vp.viewport} (${vp.width}px wide, fold at y=${vp.foldHeight}), ${tiles.length} tile(s) top to bottom:` });
      for (const t of tiles) content.push({ type: "image", data: t.png.toString("base64"), mimeType: "image/png" });
      content.push({ type: "text", text: `${vp.viewport} element table:\n${elementTable(vp)}` });
    }
    content.push({ type: "text", text: `\n## Already measured by code (do not repeat)\n${measuredSummary(measured)}` });
    return { content };
  }
);

server.registerTool(
  "submit_findings",
  {
    title: "Verify findings and build the report",
    description:
      "Submit your findings for a capture. Each finding is checked against the page: cited elements must exist, quotes must appear on the page, and measurable claims must match the measurement. Returns the ranked, verified list, what was rejected and why, and the path of the HTML report.",
    inputSchema: { capture_id: z.string(), findings: z.array(ModelFindingSchema) },
  },
  async ({ capture_id, findings }) => {
    const cap = captures.get(capture_id);
    if (!cap) return { isError: true, content: [{ type: "text", text: `Unknown capture_id ${capture_id}. Call capture_page first.` }] };
    const { kept, rejected } = verify(findings, cap);
    const result: AuditResult = { url: cap.url, title: cap.title, capturedAt: cap.capturedAt, model: "host model (via MCP)", findings: rank(measuredChecks(cap), kept, cap), rejected };
    const file = save(result, cap);
    const rej = rejected.map((f) => `- ${f.title}: ${f.verify?.notes.join("; ")}`).join("\n");
    return {
      content: [
        { type: "text", text: `${renderMarkdown(result)}\n\n${rejected.length ? `Rejected by the verifier:\n${rej}\n\n` : ""}HTML report: ${file}` },
      ],
    };
  }
);

server.registerTool(
  "audit_page",
  {
    title: "Full audit with a configured model",
    description: "Run the whole pipeline with the server's own model (needs GEMINI_API_KEY, free tier, or ANTHROPIC_API_KEY). Prefer capture_page + submit_findings when no key is set.",
    inputSchema: { url: z.string(), model: z.string().optional() },
  },
  async ({ url, model }) => {
    const cap = await capture(url);
    const result = await auditCapture(cap, { model });
    const file = save(result, cap);
    return { content: [{ type: "text", text: `${renderMarkdown(result)}\n\nHTML report: ${file}` }] };
  }
);

await server.connect(new StdioServerTransport());
