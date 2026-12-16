# Society4 charter

[Nederlands](CHARTER.nl.md) · [Français](CHARTER.fr.md) · [Deutsch](CHARTER.de.md) · English

This charter says who decides what in Society4 and how. It applies to the shared foundations: the backbone, its rules and its money. Changing this charter needs a vote of all members.

## 1. Who decides what (subsidiarity)

- **App teams govern their own apps.** They decide how their app works, within the foundational rules.
- **The central government decides only foundational rules and needs:** the backbone, shared rules that every app follows, and what the whole network needs.
- **Big decisions go to all members:** this charter, the license, and the core rules.

## 2. Seats

The number of seats grows with the number of members. There is always an odd number of seats.

| Members | Seats |
|---|---|
| fewer than 100 | 1 (the founder, GitHub: geoffrey-vanmeirhaeghe) |
| 100 to 999 | 3 (the founder may appoint them) |
| 1,000 to 9,999 | 5 |
| 10,000 to 99,999 | 7 |
| 100,000 to 999,999 | 9 |

After that, 2 more seats for every tenfold increase in members.

## 3. Elections and the council

- **Voting unlocks at 1,000 members.** From then on an elected council of at least 5 seats is required.
- When voting unlocks, a governance contract is built and the founder hands over.
- **Terms** last 1 year. A person can serve at most 2 terms in a row.
- Members can **recall** a council member by vote.
- Anyone can **step down** at any time. A seat is released after **3 months of inactivity**. The runner-up of the last election fills a released seat.

## 4. Public votes

Any decision can be pulled to a vote of all members when about **5% of members** support that.

## 5. Proposals (RFCs)

Changes to the foundations go through an RFC: anyone writes a proposal, there is a comment period of about 2 weeks, and then a decision. Accepted decisions are recorded in the [decision log](../../decisions/README.md). See [rfcs/](../../rfcs/README.md).

## 6. Languages

- Code and technical documentation are in English.
- Everything functional, formal and user-facing is in the languages of the regional Society4 instance. For Belgium that is Dutch, French and German, and English is always added.
- This charter and the code of conduct exist in all four languages.
- Apps must support Dutch, French, German and English.

## 7. Conduct

Everyone follows the [code of conduct](../code-of-conduct/CODE_OF_CONDUCT.en.md). Reports go to the core team, and later to the council. Nobody handles a report about themselves.

Reporting address: to be set by the core team.

## 8. Enforcing the rules on apps

Every Society4 app follows the [privacy standard](../privacy/PRIVACY.en.md) and the backbone rules. When an app breaks them:

| Breach | Examples | What happens |
|---|---|---|
| **Severe** | a data leak, selling data, abusing people's data | The app is **paused at once**, or **closed** outright. |
| **Moderate** | missing encryption, tracking tools, ignoring a deletion request | A **warning with a deadline** to fix. Not fixed in time: the app is **paused**. |
| **Minor** | an outdated privacy notice, a missing language | A **warning with a deadline** to fix. Not fixed in time: the app's **users are told** that the core team found breaches. |

- Rulings are made by the core team, later by the council, and are **logged publicly** in the decision log.
- An app team can **appeal** through an RFC.
