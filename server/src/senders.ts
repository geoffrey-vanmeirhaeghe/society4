// SPDX-License-Identifier: EUPL-1.2
// The real senders: Web Push (browsers), Expo (iOS and Android apps) and email (SMTP).
import nodemailer from "nodemailer";
import * as webpush from "web-push";
import type { LoginAdmin } from "./login-admin.js";
import type { Device, PushResult, Senders } from "./notifications.js";

export interface SenderConfig {
  /** Web Push keys (make once: npx web-push generate-vapid-keys). */
  vapid?: { subject: string; publicKey: string; privateKey: string };
  /** e.g. smtps://user:pass@smtp.example.eu:465 (an EU provider). */
  smtpUrl?: string;
  mailFrom?: string;
  login?: LoginAdmin;
}

export function realSenders(cfg: SenderConfig, fetchFn: typeof fetch = fetch): Senders {
  const mail = cfg.smtpUrl ? nodemailer.createTransport(cfg.smtpUrl) : undefined;
  return {
    async push(device: Device, text): Promise<PushResult> {
      if (device.kind === "web") {
        if (!cfg.vapid || !device.keys) return "gone";
        try {
          // No payload at all: the app's service worker shows a fixed, content-free message.
          await webpush.sendNotification({ endpoint: device.address, keys: device.keys }, null, {
            vapidDetails: cfg.vapid,
            TTL: 24 * 3600,
          });
          return "ok";
        } catch (err) {
          const status = (err as { statusCode?: number }).statusCode;
          return status === 404 || status === 410 ? "gone" : "retry";
        }
      }
      const res = await fetchFn("https://exp.host/--/api/v2/push/send", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ to: device.address, title: text.title, body: text.body, priority: "high" }),
      });
      if (!res.ok) return "retry";
      const json = (await res.json()) as { data?: { status?: string; details?: { error?: string } } };
      if (json.data?.status === "ok") return "ok";
      return json.data?.details?.error === "DeviceNotRegistered" ? "gone" : "retry";
    },
    async email(to, subject, text) {
      if (!mail) throw new Error("email is not configured (S4_SMTP_URL)");
      await mail.sendMail({ from: cfg.mailFrom ?? "Society4 <no-reply@society4.be>", to, subject, text });
    },
    async contact(personId) {
      return cfg.login?.contact(personId);
    },
  };
}
