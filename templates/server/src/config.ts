// SPDX-License-Identifier: EUPL-1.2
// All settings come from environment variables, so the same image runs anywhere.

export interface Config {
  /** Port and address to listen on. */
  port: number;
  host: string;
  /** The Society4 login service (OpenID Connect issuer), e.g. https://login.society4.be */
  issuer: string;
  /** This app's client id at the Society4 login. Tokens for other apps are refused. */
  audience: string;
  /** The Society4 backbone, which sends events such as "person deleted". Optional during development. */
  backboneUrl?: string;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const missing = ["SOCIETY4_ISSUER", "SOCIETY4_AUDIENCE"].filter((k) => !env[k]);
  if (missing.length) throw new Error(`Missing settings: ${missing.join(", ")} (see .env.example)`);
  return {
    port: Number(env.PORT ?? 3000),
    host: env.HOST ?? "0.0.0.0",
    issuer: env.SOCIETY4_ISSUER!.replace(/\/$/, ""),
    audience: env.SOCIETY4_AUDIENCE!,
    backboneUrl: env.SOCIETY4_BACKBONE_URL || undefined,
  };
}
