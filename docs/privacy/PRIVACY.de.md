# Society4-Datenschutzstandard

[Nederlands](PRIVACY.nl.md) · [Français](PRIVACY.fr.md) · Deutsch · [English](PRIVACY.en.md)

Jede Society4-App befolgt diese Regeln. Sie bauen auf der DSGVO auf. Verstöße haben Folgen, beschrieben in der [Charta, Abschnitt 8](../charter/CHARTER.de.md).

## 1. DSGVO-Grundlagen

- **Nur erheben, was nötig ist**, damit die App funktioniert.
- **Auf Anfrage löschen.** Bittet eine Person darum, werden ihre Daten aus der App gelöscht.
- **Datenlecks innerhalb von 72 Stunden melden**: dem Kernteam und den Betroffenen, und der Datenschutzbehörde, wo die DSGVO es verlangt.
- **Gespeicherte personenbezogene Daten verschlüsseln** und überall verschlüsselte Verbindungen (HTTPS) nutzen.
- **Nichts Persönliches auf der Blockchain.** Nur Fingerabdrücke (Hashes) und Bestätigungen kommen darauf.

## 2. Wo Daten liegen

- Die Hosting-Region ist eine Einstellung jeder Society4-Instanz. **Die belgische Instanz verlangt Hosting in der EU** (oder unter der DSGVO). Forks entscheiden selbst.
- **Jede App hat ihre eigene Datenbank.** Es gibt keine zentrale Datenbank mit den Daten aller.

## 3. Nutzungsanalyse

- Analyse ist nur erlaubt, um **Apps zu verbessern**, nie für kommerzielle Zwecke.
- Das Standardwerkzeug ist **PostHog, in der EU gehostet oder selbst gehostet.**
- **Keine Werbe- oder Tracking-Tools.**

## 4. Das Society4-Konto

Die zentrale Anmeldung trägt ein Grundprofil: **Name, Foto, Sprache und Kontaktwunsch.** Apps erhalten diese nur, wenn sich die Person bei ihnen anmeldet.

## 5. Teilen zwischen Apps

- Standardmäßig teilen Apps keine Daten.
- Ein einziger Schalter, **„Apps, die ich nutze, dürfen Daten teilen“**, erlaubt Apps, in denen die Person in einem Kreis ist, **nur Standardtypen** auszutauschen: Profil, Planung, Anfragen und Kreismitgliedschaft.
- Der Zustimmungsbildschirm zeigt **genau, welche Typen** geteilt werden.
- Eine Übersichtsseite zeigt jede App mit Zugriff, und die Person kann sich jederzeit **pro App abmelden**.

## 6. Gemeinsame Ereignisse

Apps hören auf einen gemeinsamen Ereigniskanal und **müssen ihn befolgen**. Wird zum Beispiel eine Person gelöscht, löscht jede App deren Daten.

*Abschnitte 5 und 6 werden mit den gemeinsamen Diensten gebaut. Bis dahin teilen Apps nichts.*
