// SPDX-License-Identifier: EUPL-1.2
// Notifications. Two simple rules:
//
//  - Push for everything. A push says only "something new in Society4": the content stays in the app,
//    so nothing personal passes through Apple, Google or browser push services.
//  - Email for important things too: account recovery, fraud rulings, and problems with an app.
//    These "security" messages always go out by push and email; nobody can switch them off.
//    For everyday things, each person chooses: push on or off, and email on or off (off by default).
//
// No SMS. The backbone keeps no email addresses: it asks the login at the moment an email goes out.
import type { Db } from "./db.js";

export const SECURITY_TOPICS = ["recovery.started", "recovery.completed", "account.changed", "fraud.ruling", "app.breach"] as const;
export const EVERYDAY_TOPICS = ["request.new", "request.accepted", "contribution.confirm"] as const;
export type Topic = (typeof SECURITY_TOPICS)[number] | (typeof EVERYDAY_TOPICS)[number];
export const isSecurity = (t: string) => (SECURITY_TOPICS as readonly string[]).includes(t);
export const isTopic = (t: string): t is Topic => isSecurity(t) || (EVERYDAY_TOPICS as readonly string[]).includes(t);

export interface Prefs {
  /** Push for everyday things. */
  push: boolean;
  /** Email for everyday things too. */
  email: boolean;
}
export const DEFAULT_PREFS: Prefs = { push: true, email: false };

export type Locale = "nl" | "fr" | "de" | "en";
const pickLocale = (l?: string): Locale => (["nl", "fr", "de", "en"].includes(l ?? "") ? (l as Locale) : "nl");

/** The only push text there is. It says nothing about what happened. */
export const PUSH_TEXT: Record<Locale, { title: string; body: string }> = {
  nl: { title: "Society4", body: "Er is iets nieuws. Open de app om het te zien." },
  fr: { title: "Society4", body: "Il y a du nouveau. Ouvre l'application pour le voir." },
  de: { title: "Society4", body: "Es gibt etwas Neues. Öffne die App, um es zu sehen." },
  en: { title: "Society4", body: "There's something new. Open the app to see it." },
};

const EMAIL: Record<Locale, Record<Topic | "everyday", [string, string]>> = {
  nl: {
    "recovery.started": ["Iemand wil je Society4-account herstellen", "Iemand heeft gevraagd om je Society4-account naar een nieuw toestel te verhuizen. Was jij dit niet? Open de app en annuleer het meteen."],
    "recovery.completed": ["Je Society4-account is hersteld", "Je account werkt nu op een nieuw toestel. Was jij dit niet? Neem meteen contact op met de kernploeg."],
    "account.changed": ["Er verandert iets aan je Society4-account", "Je reservesleutel of je lijst met vertrouwenspersonen voor herstel is gewijzigd. Was jij dit niet? Open de app en annuleer het meteen."],
    "fraud.ruling": ["Beslissing over misbruik van je account", "Er is een beslissing genomen over misbruik van je Society4-account. Open de app voor de details."],
    "app.breach": ["Een app die je gebruikt heeft een probleem", "Een Society4-app die je gebruikt, volgt de regels niet meer. Open de app voor de details en wat je kunt doen."],
    "request.new": ["Nieuw verzoek in Society4", "Er is een nieuw verzoek. Open de app om het te zien."],
    "request.accepted": ["Je verzoek is aanvaard", "Iemand heeft je verzoek aanvaard. Open de app om het te zien."],
    "contribution.confirm": ["Bevestig een bijdrage", "Iemand heeft hulp genoteerd. Open de app om ze te bekijken."],
    everyday: ["Nieuws in Society4", "Er is iets nieuws. Open de app om het te zien."],
  },
  fr: {
    "recovery.started": ["Quelqu'un veut récupérer ton compte Society4", "Quelqu'un a demandé à déplacer ton compte Society4 vers un nouvel appareil. Ce n'était pas toi ? Ouvre l'application et annule tout de suite."],
    "recovery.completed": ["Ton compte Society4 a été récupéré", "Ton compte fonctionne maintenant sur un nouvel appareil. Ce n'était pas toi ? Contacte tout de suite l'équipe centrale."],
    "account.changed": ["Quelque chose change sur ton compte Society4", "Ta clé de secours ou ta liste de personnes de confiance pour la récupération a changé. Ce n'était pas toi ? Ouvre l'application et annule tout de suite."],
    "fraud.ruling": ["Décision sur un abus de ton compte", "Une décision a été prise au sujet d'un abus de ton compte Society4. Ouvre l'application pour les détails."],
    "app.breach": ["Une application que tu utilises a un problème", "Une application Society4 que tu utilises ne respecte plus les règles. Ouvre l'application pour les détails et ce que tu peux faire."],
    "request.new": ["Nouvelle demande dans Society4", "Il y a une nouvelle demande. Ouvre l'application pour la voir."],
    "request.accepted": ["Ta demande a été acceptée", "Quelqu'un a accepté ta demande. Ouvre l'application pour la voir."],
    "contribution.confirm": ["Confirme une contribution", "Quelqu'un a noté une aide. Ouvre l'application pour la voir."],
    everyday: ["Du nouveau dans Society4", "Il y a du nouveau. Ouvre l'application pour le voir."],
  },
  de: {
    "recovery.started": ["Jemand möchte dein Society4-Konto wiederherstellen", "Jemand hat beantragt, dein Society4-Konto auf ein neues Gerät zu übertragen. Warst du das nicht? Öffne die App und brich es sofort ab."],
    "recovery.completed": ["Dein Society4-Konto wurde wiederhergestellt", "Dein Konto läuft jetzt auf einem neuen Gerät. Warst du das nicht? Wende dich sofort an das Kernteam."],
    "account.changed": ["An deinem Society4-Konto ändert sich etwas", "Dein Ersatzschlüssel oder deine Liste der Vertrauenspersonen für die Wiederherstellung wurde geändert. Warst du das nicht? Öffne die App und brich es sofort ab."],
    "fraud.ruling": ["Entscheidung zum Missbrauch deines Kontos", "Es gibt eine Entscheidung zum Missbrauch deines Society4-Kontos. Öffne die App für die Details."],
    "app.breach": ["Eine App, die du nutzt, hat ein Problem", "Eine Society4-App, die du nutzt, hält die Regeln nicht mehr ein. Öffne die App für die Details und was du tun kannst."],
    "request.new": ["Neue Anfrage in Society4", "Es gibt eine neue Anfrage. Öffne die App, um sie zu sehen."],
    "request.accepted": ["Deine Anfrage wurde angenommen", "Jemand hat deine Anfrage angenommen. Öffne die App, um sie zu sehen."],
    "contribution.confirm": ["Bestätige einen Beitrag", "Jemand hat Hilfe eingetragen. Öffne die App, um sie zu sehen."],
    everyday: ["Neues in Society4", "Es gibt etwas Neues. Öffne die App, um es zu sehen."],
  },
  en: {
    "recovery.started": ["Someone wants to recover your Society4 account", "Someone asked to move your Society4 account to a new device. Wasn't you? Open the app and cancel it right away."],
    "recovery.completed": ["Your Society4 account was recovered", "Your account now works on a new device. Wasn't you? Contact the core team right away."],
    "account.changed": ["Something is changing on your Society4 account", "Your backup key or your list of trusted people for recovery was changed. Wasn't you? Open the app and cancel it right away."],
    "fraud.ruling": ["Decision about misuse of your account", "A decision was made about misuse of your Society4 account. Open the app for the details."],
    "app.breach": ["An app you use has a problem", "A Society4 app you use no longer follows the rules. Open the app for the details and what you can do."],
    "request.new": ["New request in Society4", "There's a new request. Open the app to see it."],
    "request.accepted": ["Your request was accepted", "Someone accepted your request. Open the app to see it."],
    "contribution.confirm": ["Confirm a contribution", "Someone noted help. Open the app to see it."],
    everyday: ["News in Society4", "There's something new. Open the app to see it."],
  },
};

export function emailText(topic: Topic, locale?: string) {
  const [subject, body] = EMAIL[pickLocale(locale)][topic];
  return { subject, text: `${body}\n\n— Society4` };
}

export interface Device {
  id: number;
  kind: "web" | "expo";
  address: string;
  keys: { p256dh: string; auth: string } | null;
}

/** "gone" means the device no longer accepts pushes (app removed, permission withdrawn): forget it. */
export type PushResult = "ok" | "gone" | "retry";

export interface Senders {
  push(device: Device, text: { title: string; body: string }): Promise<PushResult>;
  email(to: string, subject: string, text: string): Promise<void>;
  /** Asks the login for the person's email and language, at the moment it's needed. */
  contact(personId: string): Promise<{ email?: string; locale?: string } | undefined>;
}

export async function getPrefs(db: Db, personId: string): Promise<Prefs> {
  const { rows } = await db.query<{ prefs: Prefs }>("SELECT prefs FROM notification_prefs WHERE person_id = $1", [personId]);
  return { ...DEFAULT_PREFS, ...(rows[0]?.prefs ?? {}) };
}

export async function setPrefs(db: Db, personId: string, prefs: Partial<Prefs>) {
  const next = { ...(await getPrefs(db, personId)), ...prefs };
  await db.query(
    "INSERT INTO notification_prefs (person_id, prefs) VALUES ($1, $2) ON CONFLICT (person_id) DO UPDATE SET prefs = EXCLUDED.prefs",
    [personId, JSON.stringify(next)],
  );
  return next;
}

/** Queues a notification, following the person's choices (and the rule that security always goes out). */
export async function notify(db: Db, personId: string, topic: Topic) {
  const prefs = await getPrefs(db, personId);
  const security = isSecurity(topic);
  const channels = [...(security || prefs.push ? ["push"] : []), ...(security || prefs.email ? ["email"] : [])];
  for (const channel of channels) {
    await db.query("INSERT INTO notifications (person_id, topic, channel) VALUES ($1, $2, $3)", [personId, topic, channel]);
  }
  return channels;
}

export const MAX_ATTEMPTS = 12;
const backoffMs = (attempt: number) => Math.min(60_000 * 2 ** (attempt - 1), 3600_000);

/** Sends what is due. A push goes to all the person's devices; a device that's gone is forgotten. */
export async function sendDue(db: Db, senders: Senders, now = new Date()) {
  const { rows } = await db.query<{ id: string; person_id: string; topic: Topic; channel: string; attempts: number }>(
    `SELECT id, person_id, topic, channel, attempts FROM notifications
      WHERE sent_at IS NULL AND gave_up_at IS NULL AND next_at <= $1 ORDER BY id LIMIT 100`,
    [now],
  );
  let sent = 0;
  for (const n of rows) {
    let ok = false;
    try {
      const contact = await senders.contact(n.person_id);
      const locale = pickLocale(contact?.locale);
      if (n.channel === "push") {
        const { rows: devices } = await db.query<Device>("SELECT id, kind, address, keys FROM devices WHERE person_id = $1", [n.person_id]);
        const results = await Promise.all(devices.map((d) => senders.push(d, PUSH_TEXT[locale]).then((r) => [d, r] as const)));
        for (const [d, r] of results) if (r === "gone") await db.query("DELETE FROM devices WHERE id = $1", [d.id]);
        // Done when at least one device got it, or when there's no device to try.
        ok = results.some(([, r]) => r === "ok") || results.every(([, r]) => r === "gone");
      } else if (contact?.email) {
        const { subject, text } = emailText(n.topic, locale);
        await senders.email(contact.email, subject, text);
        ok = true;
      } else {
        ok = true; // no email known (or person deleted): nothing to send
      }
    } catch {
      ok = false;
    }
    const attempts = n.attempts + 1;
    if (ok) {
      sent++;
      await db.query("UPDATE notifications SET attempts = $2, sent_at = $3 WHERE id = $1", [n.id, attempts, now]);
    } else if (attempts >= MAX_ATTEMPTS) {
      await db.query("UPDATE notifications SET attempts = $2, gave_up_at = $3 WHERE id = $1", [n.id, attempts, now]);
    } else {
      await db.query("UPDATE notifications SET attempts = $2, next_at = $3 WHERE id = $1", [n.id, attempts, new Date(now.getTime() + backoffMs(attempts))]);
    }
  }
  return sent;
}

/** Forgets a person's devices, choices and queued notifications (account deleted). */
export async function forgetPerson(db: Db, personId: string) {
  await db.query("DELETE FROM devices WHERE person_id = $1", [personId]);
  await db.query("DELETE FROM notification_prefs WHERE person_id = $1", [personId]);
  await db.query("DELETE FROM notifications WHERE person_id = $1", [personId]);
}
