// SPDX-License-Identifier: EUPL-1.2
// Turns a template folder from the Society4 repository into a standalone project:
// - files in the template's .standalone/ folder replace their monorepo versions
// - local links to ../../packages become published @society4 packages
// - the stand-in login runs from the published @society4/dev-login package
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, copyFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";

export const TEMPLATES = {
  server: "A barebones app server (TypeScript) behind Log in with Society4",
  web: "A Next.js web app: public pages plus the logged-in app",
  native: "An Expo app for iOS and Android",
};

const SKIP = new Set(["node_modules", ".next", "dist", ".expo", "test-results", "playwright-report", "package-lock.json", ".standalone"]);

function copyTree(from, to) {
  for (const name of readdirSync(from)) {
    if (SKIP.has(name) || name.endsWith(".tsbuildinfo") || name === "next-env.d.ts" || name === ".env" || name === ".env.local") continue;
    const src = join(from, name);
    const dst = join(to, name);
    if (statSync(src).isDirectory()) {
      mkdirSync(dst, { recursive: true });
      copyTree(src, dst);
    } else {
      mkdirSync(dirname(dst), { recursive: true });
      copyFileSync(src, dst);
    }
  }
}

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

/**
 * @param {string} repo  root of a Society4 repository checkout (or extracted tarball)
 * @param {string} template  "server" | "web" | "native"
 * @param {string} target  folder to create
 * @param {string} name  package name for the new app
 */
export function eject(repo, template, target, name) {
  if (!TEMPLATES[template]) throw new Error(`Unknown template "${template}". Choose: ${Object.keys(TEMPLATES).join(", ")}`);
  const src = join(repo, "templates", template);
  if (!existsSync(src)) throw new Error(`Template not found in ${repo}`);
  if (existsSync(target) && readdirSync(target).length) throw new Error(`${target} already exists and is not empty`);
  mkdirSync(target, { recursive: true });

  copyTree(src, target);
  const overlay = join(src, ".standalone");
  if (existsSync(overlay)) copyTree(overlay, target);
  for (const f of ["LICENSE", "CODE_OF_CONDUCT.md", "SECURITY.md"]) {
    if (existsSync(join(repo, f))) copyFileSync(join(repo, f), join(target, f));
  }

  // Versions of the shared packages at this point in the repository.
  const versions = {};
  for (const pkg of readdirSync(join(repo, "packages"))) {
    const pj = join(repo, "packages", pkg, "package.json");
    if (existsSync(pj)) {
      const { name: n, version } = JSON.parse(readFileSync(pj, "utf8"));
      versions[n] = version;
    }
  }

  const pjPath = join(target, "package.json");
  const pj = JSON.parse(readFileSync(pjPath, "utf8"));
  pj.name = name;
  pj.version = "0.1.0";
  delete pj.description;
  for (const field of ["dependencies", "devDependencies"]) {
    for (const [dep, spec] of Object.entries(pj[field] ?? {})) {
      if (String(spec).startsWith("file:")) pj[field][dep] = `^${versions[dep] ?? "0.1.0"}`;
    }
  }
  const usesDevLogin = walk(target).some((f) => /\.(ts|mjs|js|json|yml)$/.test(f) && readFileSync(f, "utf8").includes("../../packages/dev-login"));
  if (usesDevLogin || template !== "native") {
    pj.devDependencies = { ...pj.devDependencies, "@society4/dev-login": `^${versions["@society4/dev-login"] ?? "0.1.0"}` };
  }
  pj.scripts = { ...pj.scripts, "dev-login": "society4-dev-login" };
  writeFileSync(pjPath, JSON.stringify(pj, null, 2) + "\n");

  // Point remaining references at the published packages instead of the monorepo.
  for (const file of walk(target)) {
    if (!/\.(ts|tsx|mjs|js|cjs|json|yml|yaml|md)$/.test(file)) continue;
    const before = readFileSync(file, "utf8");
    const after = before
      .replaceAll("node ../../packages/dev-login/server.js", "npx society4-dev-login")
      .replaceAll('"../../packages/dev-login/server.js"', '"node_modules/@society4/dev-login/server.js"')
      .replace(/\.\.\/\.\.\/packages\/(\w[\w-]*)/g, (m, p) => `node_modules/@society4/${p}`)
      .replace(/\]\((\.\.\/)+README\.md#bring-your-own-tech-the-backbone-rules\)/g, "](https://github.com/geoffrey-vanmeirhaeghe/society4/blob/main/templates/README.md#bring-your-own-tech-the-backbone-rules)");
    if (after !== before) writeFileSync(file, after);
  }
  return { files: walk(target).map((f) => relative(target, f)) };
}

export function cleanup(target) {
  rmSync(target, { recursive: true, force: true });
}
