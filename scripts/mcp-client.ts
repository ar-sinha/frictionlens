// Dev helper: drive the MCP server like Claude Code would. Usage:
//   tsx scripts/mcp-client.ts capture <url> <outDir>      -> saves tiles + prompt text, prints capture_id
//   tsx scripts/mcp-client.ts submit <url> <findings.json> -> captures again, submits findings, prints report
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const [cmd, url, arg] = process.argv.slice(2);
const client = new Client({ name: "fl-dev", version: "0.0.1" });
await client.connect(new StdioClientTransport({ command: "npx", args: ["tsx", "src/mcp.ts"], env: process.env as Record<string, string> }));
console.log("tools:", (await client.listTools()).tools.map((t) => t.name).join(", "));
const cap = (await client.callTool({ name: "capture_page", arguments: { url } })) as { content: any[] };
if ((cap as any).isError) { console.error(cap.content[0].text); process.exit(1); }
const id = /capture_id: (\S+)/.exec(cap.content[0].text)![1];
if (cmd === "capture") {
  mkdirSync(arg, { recursive: true });
  let text = "", n = 0;
  for (const c of cap.content) {
    if (c.type === "text") text += c.text + "\n";
    else { n++; writeFileSync(`${arg}/tile-${n}.png`, Buffer.from(c.data, "base64")); text += `[image tile-${n}.png]\n`; }
  }
  writeFileSync(`${arg}/prompt.txt`, text);
  console.log(id, `${n} images`);
} else {
  const findings = JSON.parse(readFileSync(arg, "utf8"));
  const r = (await client.callTool({ name: "submit_findings", arguments: { capture_id: id, findings } })) as { content: any[] };
  console.log(r.content[0].text);
}
await client.close();
