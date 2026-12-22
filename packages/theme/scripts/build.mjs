// Generates dist/ from tokens.json. Run with `npm run build`; CI fails if dist/ is out of date.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const tokens = JSON.parse(readFileSync(join(root, "tokens.json"), "utf8"));
const header = "/* Generated from tokens.json by scripts/build.mjs. Do not edit. SPDX-License-Identifier: EUPL-1.2 */\n";

/** "#rrggbb" or "#rrggbbaa" to [r, g, b], mixing a see-through colour with what's behind it. */
export function flatten(hex, behind) {
  const at = (h, i) => parseInt(h.slice(i, i + 2), 16);
  const alpha = hex.length === 9 ? at(hex, 7) / 255 : 1;
  return [1, 3, 5].map((i) => Math.round(at(hex, i) * alpha + (alpha < 1 ? at(behind, i) * (1 - alpha) : 0)));
}

export function render() {
  const names = Object.keys(tokens.colors.light);
  const block = (sel, mode, value = (n) => tokens.colors[mode][n]) =>
    `${sel} {\n${names.map((n) => `  --${n}: ${value(n)};`).join("\n")}\n  --radius: ${tokens.radius};\n}\n`;

  const variables =
    header +
    block(":root, .light", "light") +
    "\n/* Dark mode: the app puts class=\"dark\" on <html> (following the system setting by default).\n   class=\"light\" or \"dark\" on any other element fixes the mode for that part of the page. */\n" +
    block(".dark", "dark");

  // NativeWind (native template): same variables; dark values follow the phone's setting.
  // Written as "r g b" so utilities with an opacity (bg-primary/90) work in Tailwind v3. That leaves
  // no room for see-through colours, so those are mixed with the page background first.
  const channels = (mode) => (n) => flatten(tokens.colors[mode][n], tokens.colors[mode].background).join(" ");
  const native =
    header +
    "@tailwind base;\n@tailwind components;\n@tailwind utilities;\n\n" +
    block(":root", "light", channels("light")) +
    "\n@media (prefers-color-scheme: dark) {\n" +
    block(":root", "dark", channels("dark")).replace(/^/gm, "  ").replace(/\s+$/, "\n") +
    "}\n";

  // Tailwind v4 (Next.js web template): map variables to utilities like bg-primary.
  const tailwindV4 =
    header +
    '@import "./variables.css";\n\n@custom-variant dark (&:where(.dark, .dark *):not(:where(.light, .light *)));\n\n@theme inline {\n' +
    names.map((n) => `  --color-${n}: var(--${n});`).join("\n") +
    "\n  --radius-sm: calc(var(--radius) * 0.6);\n  --radius-md: calc(var(--radius) * 0.8);\n  --radius-lg: var(--radius);\n  --radius-xl: calc(var(--radius) * 1.4);\n  --radius-2xl: calc(var(--radius) * 1.8);\n  --radius-3xl: calc(var(--radius) * 2.2);\n  --radius-4xl: calc(var(--radius) * 2.6);\n" +
    `  --font-sans: ${tokens.font.sans};\n}\n`;

  // Tailwind v3 preset (NativeWind in the React Native template).
  const preset =
    header.replace("/*", "//").replace(" */", "") +
    "module.exports = {\n  darkMode: \"class\",\n  theme: {\n    extend: {\n      colors: {\n" +
    names.map((n) => `        ${JSON.stringify(n)}: "rgb(var(--${n}) / <alpha-value>)",`).join("\n") +
    "\n      },\n      borderRadius: {\n        sm: \"calc(var(--radius) - 4px)\",\n        md: \"calc(var(--radius) - 2px)\",\n        lg: \"var(--radius)\",\n        xl: \"calc(var(--radius) + 4px)\",\n      },\n    },\n  },\n};\n";

  // Raw values for code that can't use CSS (charts, native status bars).
  const js =
    header +
    `export const colors = ${JSON.stringify(tokens.colors, null, 2)};\nexport const radius = ${JSON.stringify(tokens.radius)};\nexport const font = ${JSON.stringify(tokens.font)};\n`;

  return {
    "dist/variables.css": variables,
    "dist/native.css": native,
    "dist/tailwind.css": tailwindV4,
    "dist/tailwind-preset.cjs": preset,
    "dist/tokens.js": js,
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  mkdirSync(join(root, "dist"), { recursive: true });
  for (const [file, text] of Object.entries(render())) writeFileSync(join(root, file), text);
  console.log("theme: dist/ written");
}
