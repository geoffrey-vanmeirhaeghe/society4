# @society4/theme

The one source of Society4's colours, radius and font: [`tokens.json`](tokens.json).
`npm run build` turns it into:

- `dist/tailwind.css`: Tailwind v4 theme for the web template (`@import "@society4/theme/tailwind.css";`).
  Variable names match shadcn/ui (`--background`, `--primary`, ...).
- `dist/tailwind-preset.cjs`: Tailwind v3 preset for NativeWind in the native template.
- `dist/variables.css`: the CSS variables alone (light, and dark under `.dark`).
- `dist/tokens.js`: raw values for code.

`npm test` checks every pair listed under `contrast` in both light and dark mode against WCAG 2.2 AA
(4.5:1 for text, 3:1 for control borders and focus rings), and that `dist/` is up to date.
