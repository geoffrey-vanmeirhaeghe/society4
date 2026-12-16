// Generates dist/ from tokens.json. Run with `npm run build`; CI fails if dist/ is out of date.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const tokens = JSON.parse(readFileSync(join(root, "tokens.json"), "utf8"));
const header = "/* Generated from tokens.json by scripts/build.mjs. Do not edit. SPDX-License-Identifier: EUPL-1.2 */\n";

export function render() {
  const names = Object.keys(tokens.colors.light);
  const block = (sel, mode) =>
    `${sel} {\n${names.map((n) => `  --${n}: ${tokens.colors[mode][n]};`).join("\n")}\n  --radius: ${tokens.radius};\n}\n`;

  const variables =
    header +
    block(":root", "light") +
    "\n/* Dark mode: the app puts class=\"dark\" on <html> (following the system setting by default). */\n" +
    block(".dark", "dark");

  // NativeWind (native template): same variables; dark values follow the phone's setting.
  const native =
    header +
    "@tailwind base;\n@tailwind components;\n@tailwind utilities;\n\n" +
    block(":root", "light") +
    "\n@media (prefers-color-scheme: dark) {\n" +
    block(":root", "dark").replace(/^/gm, "  ").replace(/\s+$/, "\n") +
    "}\n";

  // Tailwind v4 (Next.js web template): map variables to utilities like bg-primary.
  const tailwindV4 =
    header +
    '@import "./variables.css";\n\n@custom-variant dark (&:where(.dark, .dark *));\n\n@theme inline {\n' +
    names.map((n) => `  --color-${n}: var(--${n});`).join("\n") +
    "\n  --radius-sm: calc(var(--radius) - 4px);\n  --radius-md: calc(var(--radius) - 2px);\n  --radius-lg: var(--radius);\n  --radius-xl: calc(var(--radius) + 4px);\n" +
    `  --font-sans: ${tokens.font.sans};\n}\n`;

  // Tailwind v3 preset (NativeWind in the React Native template).
  const preset =
    header.replace("/*", "//").replace(" */", "") +
    "module.exports = {\n  darkMode: \"class\",\n  theme: {\n    extend: {\n      colors: {\n" +
    names.map((n) => `        ${JSON.stringify(n)}: "var(--${n})",`).join("\n") +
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
