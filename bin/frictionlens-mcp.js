#!/usr/bin/env node
// Launches the MCP server. On first run inside a freshly installed plugin, installs dependencies.
// Everything except the server's own protocol traffic goes to stderr, so stdout stays clean for MCP.
import { existsSync } from "node:fs";
import { spawnSync, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
if (!existsSync(path.join(root, "node_modules", "tsx"))) {
  process.stderr.write("frictionlens: installing dependencies (first run only)...\n");
  const r = spawnSync("npm", ["install", "--omit=dev", "--no-audit", "--no-fund"], { cwd: root, stdio: ["ignore", 2, 2] });
  if (r.status !== 0) process.exit(r.status ?? 1);
}
const child = spawn(process.execPath, ["--import", "tsx", path.join(root, "src", "mcp.ts")], { cwd: process.cwd(), stdio: "inherit", env: process.env });
child.on("exit", (code) => process.exit(code ?? 0));
