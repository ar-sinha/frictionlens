#!/usr/bin/env node
// Thin launcher so `npx frictionlens <url>` works without a build step.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
const here = path.dirname(fileURLToPath(import.meta.url));
// `frictionlens qa <url>` runs the QA agent; anything else is the single-page UX audit.
const [first, ...rest] = process.argv.slice(2);
const [entry, args] = first === "qa" ? ["../src/qa/cli.ts", rest] : ["../src/cli.ts", process.argv.slice(2)];
const r = spawnSync(process.execPath, ["--import", "tsx", path.join(here, entry), ...args], { stdio: "inherit" });
process.exit(r.status ?? 1);
