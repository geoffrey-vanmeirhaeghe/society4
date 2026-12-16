import type { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  const base = process.env.APP_URL ?? "http://localhost:3000";
  // Public pages are indexed; the logged-in app never is.
  return { rules: { userAgent: "*", allow: "/", disallow: ["/api/", "/*/app"] }, sitemap: `${base}/sitemap.xml` };
}
