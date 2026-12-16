// The shared Society4 theme. Colours are CSS variables from @society4/theme/native.css.
/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ["./app/**/*.{ts,tsx}", "./src/**/*.{ts,tsx}"],
  presets: [require("nativewind/preset"), require("@society4/theme/tailwind-preset")],
  darkMode: "media",
};
