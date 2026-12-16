// Lint, including accessibility rules for React Native (labels, roles, states).
// ESLint 8 with the classic config, because the accessibility plugin does not support ESLint 9 yet.
module.exports = {
  root: true,
  extends: ["expo", "plugin:react-native-a11y/all"],
  rules: {
    // Hints are optional extra help text; our Button and Text wrappers set roles and labels themselves.
    "react-native-a11y/has-accessibility-hint": "off",
  },
  ignorePatterns: ["dist/", ".expo/", "node_modules/"],
};
