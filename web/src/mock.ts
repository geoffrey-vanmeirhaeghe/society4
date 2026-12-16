// Example data for the first screens. The next step wires these to the app server.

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
  kind: "Rotation" | "Offer and claim" | "Request and choose";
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
  name: "Daycare Kerkstraat",
  kind: "Rotation",
  members: [me, lien, tom, sara, jonas],
  agreement: [
    "Each family takes one afternoon a week, 14:00 to 18:00.",
    "Swap a turn with someone else in the circle if you can't make it.",
    "Bridge: if you can't take turns for a while, you can pay towards the circle's costs for up to 3 months.",
    "Rest: after a birth, illness or loss, the circle can give you a rest period.",
  ],
  entries: [
    { id: 11, helper: me, helped: lien, what: "Afternoon care, 3 kids", when: "Mon 14 Dec", hours: 4, status: "waiting", daysLeft: 5 },
    { id: 12, helper: tom, helped: me, what: "Afternoon care, 4 kids", when: "Tue 15 Dec", hours: 4, status: "waiting", daysLeft: 6 },
    { id: 13, helper: sara, helped: tom, what: "Afternoon care, 3 kids", when: "Wed 9 Dec", hours: 4, status: "confirmed" },
    { id: 14, helper: jonas, helped: sara, what: "Afternoon care, 2 kids", when: "Thu 10 Dec", hours: 3, status: "onhold" },
    { id: 15, helper: lien, helped: jonas, what: "Afternoon care, 4 kids", when: "Fri 11 Dec", hours: 4, status: "confirmed" },
  ],
};

export const toolShare: Circle = {
  id: 2,
  name: "Tool share Oostakker",
  kind: "Offer and claim",
  members: [me, tom, { id: 6, name: "Mia" }, { id: 7, name: "Karel" }],
  agreement: ["Borrow for up to a week.", "Bring it back clean; broken parts are replaced at cost."],
  entries: [],
};

export const circles = [daycare, toolShare];

export const invites = [{ circle: "Roof repairs Gent", from: "Karel" }];
