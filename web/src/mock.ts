// Example data for the first screens (Dutch). The next step wires these to the app server.

export type Status = "waiting" | "confirmed" | "onhold";

export interface Person {
  id: number;
  name: string;
}

export interface HelpEntry {
  id: number;
  helper: Person;
  helped: Person;
  what: string;
  when: string;
  hours: number;
  status: Status;
  daysLeft?: number; // days left to object, while waiting
}

export interface Circle {
  id: number;
  name: string;
  kind: "rotation" | "offer" | "request";
  members: Person[];
  agreement: string[];
  entries: HelpEntry[];
}

export const me: Person = { id: 1, name: "Geoffrey" };
const lien: Person = { id: 2, name: "Lien" };
const tom: Person = { id: 3, name: "Tom" };
const sara: Person = { id: 4, name: "Sara" };
const jonas: Person = { id: 5, name: "Jonas" };

export const daycare: Circle = {
  id: 1,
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
    { id: 11, helper: me, helped: lien, what: "Namiddagopvang, 3 kinderen", when: "ma 14 dec", hours: 4, status: "waiting", daysLeft: 5 },
    { id: 12, helper: tom, helped: me, what: "Namiddagopvang, 4 kinderen", when: "di 15 dec", hours: 4, status: "waiting", daysLeft: 6 },
    { id: 13, helper: sara, helped: tom, what: "Namiddagopvang, 3 kinderen", when: "wo 9 dec", hours: 4, status: "confirmed" },
    { id: 14, helper: jonas, helped: sara, what: "Namiddagopvang, 2 kinderen", when: "do 10 dec", hours: 3, status: "onhold" },
    { id: 15, helper: lien, helped: jonas, what: "Namiddagopvang, 4 kinderen", when: "vr 11 dec", hours: 4, status: "confirmed" },
  ],
};

export const toolShare: Circle = {
  id: 2,
  name: "Gereedschap Oostakker",
  kind: "offer",
  members: [me, tom, { id: 6, name: "Mia" }, { id: 7, name: "Karel" }],
  agreement: ["Lenen voor maximaal een week.", "Breng het proper terug; kapotte onderdelen worden vervangen aan kostprijs."],
  entries: [],
};

export const circles = [daycare, toolShare];

export const invites = [{ circle: "Dakherstellingen Gent", from: "Karel" }];
