# @society4/i18n

Shared Society4 texts in Dutch (default), French, German and English, plus helpers:

- `negotiate(acceptLanguage)` picks the best supported language.
- `t(locale, key, values)` translates and fills `{placeholders}`.

`npm test` checks that every language has every text, with the same placeholders.
French and German texts should be reviewed by native speakers before launch.
