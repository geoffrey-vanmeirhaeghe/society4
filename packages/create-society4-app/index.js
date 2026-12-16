#!/usr/bin/env node
// SPDX-License-Identifier: EUPL-1.2
// npx create-society4-app my-app [--template server|web|native] [--ref main] [--from ./local/checkout]
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { eject, TEMPLATES } from "./eject.js";
import { untar } from "./tar.js";
import pkg from "./package.json" with { type: "json" };

const REPO = "geoffrey-vanmeirhaeghe/society4";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    template: { type: "string", short: "t" },
    ref: { type: "string" },
    from: { type: "string" },
    help: { type: "boolean", short: "h" },
  },
});

if (values.help || !positionals[0]) {
  console.log(`Start a new Society4 app.

  npx create-society4-app <folder> [--template server|web|native]

Templates:
${Object.entries(TEMPLATES).map(([k, v]) => `  ${k.padEnd(7)} ${v}`).join("\n")}

Options:
  --ref <git ref>   template version to use (default: v${pkg.version}, then main)
  --from <path>     use a local Society4 checkout instead of downloading`);
  process.exit(values.help ? 0 : 1);
}

const target = resolve(positionals[0]);
let template = values.template;
if (!template) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  console.log(Object.entries(TEMPLATES).map(([k, v]) => `  ${k.padEnd(7)} ${v}`).join("\n"));
  template = (await rl.question("Which template? (server, web, native) ")).trim();
  rl.close();
}

async function download(ref) {
  const res = await fetch(`https://codeload.github.com/${REPO}/tar.gz/${ref}`);
  if (!res.ok) return null;
  const dir = mkdtempSync(join(tmpdir(), "society4-"));
  for (const e of untar(Buffer.from(await res.arrayBuffer()))) {
    const rel = e.path.split("/").slice(1).join("/"); // drop the "society4-<ref>/" top folder
    if (!rel || !(rel.startsWith("templates/") || rel.startsWith("packages/") || ["LICENSE", "CODE_OF_CONDUCT.md", "SECURITY.md"].includes(rel))) continue;
    const out = join(dir, rel);
    if (e.type === "dir") mkdirSync(out, { recursive: true });
    else {
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(out, e.data);
    }
  }
  return dir;
}

let repo = values.from ? resolve(values.from) : null;
let downloaded = null;
if (!repo) {
  const refs = values.ref ? [values.ref] : [`v${pkg.version}`, "main"];
  for (const ref of refs) {
    downloaded = await download(ref);
    if (downloaded) {
      console.log(`Using Society4 templates from ${ref}`);
      break;
    }
  }
  if (!downloaded) throw new Error("Could not download the Society4 templates from GitHub");
  repo = downloaded;
}

try {
  eject(repo, template, target, basename(target).toLowerCase().replace(/[^a-z0-9-]/g, "-"));
} finally {
  if (downloaded) rmSync(downloaded, { recursive: true, force: true });
}

console.log(`
Your Society4 ${template} app is ready in ${target}

  cd ${positionals[0]}
  npm install
  cp .env.example ${template === "web" ? ".env.local" : ".env"}
  npm run dev-login   # the stand-in Society4 login, in a second terminal
  ${template === "native" ? "npx expo start" : "npm run dev"}

Read the backbone rules before you ship:
https://github.com/${REPO}/blob/main/templates/README.md#bring-your-own-tech-the-backbone-rules
`);
