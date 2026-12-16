# Society4-privacystandaard

Nederlands · [Français](PRIVACY.fr.md) · [Deutsch](PRIVACY.de.md) · [English](PRIVACY.en.md)

Elke Society4-app volgt deze regels. Ze bouwen verder op de AVG (GDPR). Wie ze breekt, krijgt gevolgen zoals beschreven in het [handvest, punt 8](../charter/CHARTER.nl.md).

## 1. AVG-basis

- **Verzamel enkel wat nodig is** om de app te laten werken.
- **Verwijder op vraag.** Vraagt iemand het, dan worden de gegevens uit de app verwijderd.
- **Meld een datalek binnen 72 uur** aan het kernteam en aan de betrokken mensen, en aan de gegevensbeschermingsautoriteit waar de AVG dat vraagt.
- **Versleutel opgeslagen persoonsgegevens**, en gebruik overal versleutelde verbindingen (HTTPS).
- **Niets persoonlijks op de blockchain.** Enkel vingerafdrukken (hashes) en bevestigingen gaan erop.

## 2. Waar gegevens staan

- De hostingregio is een instelling van elke Society4-instantie. **De Belgische instantie vereist hosting in de EU** (of onder de AVG). Forks beslissen zelf.
- **Elke app beheert zijn eigen databank.** Er is geen centrale databank met ieders gegevens.

## 3. Analyse

- Analyse mag enkel om **apps te verbeteren**, nooit voor commercieel gebruik.
- Het standaardhulpmiddel is **PostHog, gehost in de EU of zelf gehost.**
- **Geen reclame- of trackingtools.**

## 4. Het Society4-account

De centrale aanmelding draagt een basisprofiel: **naam, foto, taal en contactvoorkeur.** Apps krijgen die enkel wanneer iemand zich bij hen aanmeldt.

## 5. Delen tussen apps

- Apps delen standaard geen gegevens.
- Eén schakelaar, **"laat de apps die ik gebruik gegevens delen"**, laat apps waar iemand in een kring zit **enkel standaardtypes** uitwisselen: profiel, planning, verzoeken en lidmaatschap van kringen.
- Het toestemmingsscherm toont **precies welke types** gedeeld worden.
- Een overzichtspagina toont elke app met toegang, en je kan op elk moment **per app afzeggen**.

## 6. Gedeelde gebeurtenissen

Apps luisteren naar een gedeeld gebeurteniskanaal en **moeten het volgen**. Wordt iemand bijvoorbeeld verwijderd, dan verwijdert elke app de gegevens van die persoon.

*Punten 5 en 6 worden gebouwd als deel van de gedeelde diensten. Tot dan delen apps niets.*
