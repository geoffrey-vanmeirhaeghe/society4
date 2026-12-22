// SPDX-License-Identifier: EUPL-1.2
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { flatten, render } from "../scripts/build.mjs";

const tokens = JSON.parse(readFileSync(new URL("../tokens.json", import.meta.url), "utf8"));

// WCAG 2.2 relative luminance and contrast ratio.
function luminance(rgb) {
  const [r, g, b] = rgb.map((c) => c / 255);
  const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}
export function contrast(a, b) {
  const [hi, lo] = [luminance(flatten(a, b)), luminance(flatten(b, b))].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

test("light and dark define the same colour names", () => {
  assert.deepEqual(Object.keys(tokens.colors.dark).sort(), Object.keys(tokens.colors.light).sort());
});

for (const mode of ["light", "dark"]) {
  for (const [kind, min] of [["text", 4.5], ["ui", 3]]) {
    for (const [fg, bg] of tokens.contrast[kind]) {
      test(`${mode}: ${fg} on ${bg} reaches ${min}:1 (WCAG AA ${kind})`, () => {
        const ratio = contrast(tokens.colors[mode][fg], tokens.colors[mode][bg]);
        assert.ok(ratio >= min, `${fg} on ${bg} is only ${ratio.toFixed(2)}:1`);
      });
    }
  }
}

test("dist/ is up to date with tokens.json", () => {
  for (const [file, text] of Object.entries(render())) {
    assert.equal(readFileSync(new URL(`../${file}`, import.meta.url), "utf8"), text, `${file} is stale: run npm run build`);
  }
});
