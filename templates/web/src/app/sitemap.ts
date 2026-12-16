import type { MetadataRoute } from "next";
import { LOCALES } from "@society4/i18n";

export default function sitemap(): MetadataRoute.Sitemap {
  const base = process.env.APP_URL ?? "http://localhost:3000";
  const languages = Object.fromEntries(LOCALES.map((l) => [l, `${base}/${l}`]));
  return LOCALES.map((l) => ({ url: `${base}/${l}`, alternates: { languages } }));
}
