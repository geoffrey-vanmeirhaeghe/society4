// SPDX-License-Identifier: EUPL-1.2
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { eject, TEMPLATES } from "../eject.js";
import { untar } from "../tar.js";

const repo = resolve(import.meta.dirname, "../../..");

for (const template of Object.keys(TEMPLATES)) {
  test(`${template}: becomes a standalone project with no links back into the monorepo`, () => {
    const target = join(mkdtempSync(join(tmpdir(), "s4-")), "my-app");
    const { files } = eject(repo, template, target, "my-app");
    const pj = JSON.parse(readFileSync(join(target, "package.json"), "utf8"));
    assert.equal(pj.name, "my-app");
    const deps = { ...pj.dependencies, ...pj.devDependencies };
    for (const [n, v] of Object.entries(deps)) assert.ok(!String(v).startsWith("file:"), `${n} still links locally`);
    assert.match(deps["@society4/i18n"], /^\^\d/);
    assert.ok(existsSync(join(target, "LICENSE")), "EUPL license is included");
    assert.ok(existsSync(join(target, ".devcontainer/devcontainer.json")), "dev container is included");
    assert.ok(!files.some((f) => f.startsWith(".standalone") || f.includes("node_modules")), "no overlay or node_modules copied");
    for (const f of files.filter((f) => /\.(ts|tsx|js|mjs|cjs|json|yml|md)$|Dockerfile$/.test(f))) {
      const text = readFileSync(join(target, f), "utf8");
      assert.ok(!text.includes("../../packages"), `${f} still points into the monorepo`);
      assert.ok(!/templates\/(server|web|native)\//.test(text) || f.endsWith(".md"), `${f} still uses monorepo paths`);
    }
  });
}

test("refuses to overwrite a folder that isn't empty", () => {
  const target = mkdtempSync(join(tmpdir(), "s4-"));
  eject(repo, "server", target, "a");
  assert.throws(() => eject(repo, "server", target, "a"), /not empty/);
});

test("refuses an unknown template", () => {
  assert.throws(() => eject(repo, "desktop", join(tmpdir(), "x"), "x"), /Unknown template/);
});

test("tar reader handles plain and long (PAX) paths", () => {
  const header = (name, size, type = "0", prefix = "") => {
    const h = Buffer.alloc(512);
    h.write(name, 0);
    h.write(size.toString(8).padStart(11, "0"), 124);
    h.write(type, 156);
    h.write(prefix, 345);
    return h;
  };
  const pad = (b) => Buffer.concat([b, Buffer.alloc((512 - (b.length % 512)) % 512)]);
  const long = "repo-main/" + "a".repeat(120) + "/file.txt";
  const pax = Buffer.from(`${long.length + 7 + String(long.length).length} path=${long}\n`);
  const tar = Buffer.concat([
    header("repo-main/hello.txt", 5), pad(Buffer.from("hello")),
    header("PaxHeader", pax.length, "x"), pad(pax),
    header("ignored", 2), pad(Buffer.from("hi")),
    Buffer.alloc(1024),
  ]);
  const entries = untar(gzipSync(tar));
  assert.equal(entries[0].path, "repo-main/hello.txt");
  assert.equal(entries[0].data.toString(), "hello");
  assert.equal(entries[1].path, long);
});
