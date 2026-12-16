// Example data for the template screens. Replace with calls to your app server
// (send the session's accessToken as a Bearer token).

export type Status = "waiting" | "confirmed" | "onhold";
export interface Person { id: string; name: string }
export interface HelpEntry { id: string; helper: Person; helped: Person; what: string; when: string; hours: number; status: Status; daysLeft?: number }
export interface Circle { id: string; name: string; kind: "rotation" | "offer" | "request"; members: Person[]; agreement: string[]; entries: HelpEntry[] }

const lien = { id: "lien", name: "Lien" };
const tom = { id: "tom", name: "Tom" };
const sara = { id: "sara", name: "Sara" };
const jonas = { id: "jonas", name: "Jonas" };

/** The mock data is built around whoever is logged in. */
export function mockData(me: Person) {
  const daycare: Circle = {
    id: "opvang-kerkstraat",
    name: "Opvang Kerkstraat",
    kind: "rotation",
    members: [me, lien, tom, sara, jonas],
    agreement: [
      "Elk gezin neemt één namiddag per week, van 14 tot 18 uur.",
      "Kan je niet, ruil dan je beurt met iemand anders uit de kring.",
      "Overbrugging: kan je een tijd geen beurten nemen, dan kan je tot 3 maanden bijdragen aan de kosten van de kring.",
      "Rust: na een geboorte, ziekte of verlies kan de kring je een rustperiode geven.",
    ],
    entries: [
      { id: "e11", helper: me, helped: lien, what: "Namiddagopvang, 3 kinderen", when: "ma 14 dec", hours: 4, status: "waiting", daysLeft: 5 },
      { id: "e12", helper: tom, helped: me, what: "Namiddagopvang, 4 kinderen", when: "di 15 dec", hours: 4, status: "waiting", daysLeft: 6 },
      { id: "e13", helper: sara, helped: tom, what: "Namiddagopvang, 3 kinderen", when: "wo 9 dec", hours: 4, status: "confirmed" },
      { id: "e14", helper: jonas, helped: sara, what: "Namiddagopvang, 2 kinderen", when: "do 10 dec", hours: 3, status: "onhold" },
      { id: "e15", helper: lien, helped: jonas, what: "Namiddagopvang, 4 kinderen", when: "vr 11 dec", hours: 4, status: "confirmed" },
    ],
  };
  const tools: Circle = {
    id: "gereedschap-oostakker",
    name: "Gereedschap Oostakker",
    kind: "offer",
    members: [me, tom, { id: "mia", name: "Mia" }, { id: "karel", name: "Karel" }],
    agreement: ["Lenen voor maximaal een week.", "Breng het proper terug; kapotte onderdelen worden vervangen aan kostprijs."],
    entries: [],
  };
  return {
    circles: [daycare, tools],
    toCheck: daycare.entries.filter((e) => e.helped.id === me.id && e.status === "waiting"),
    invites: [{ circle: "Dakherstellingen Gent", from: "Karel" }],
  };
}
