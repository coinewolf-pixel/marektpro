import type { MetadataRoute } from "next";
import { siteUrl } from "@/lib/site-url";

export const dynamic = "force-dynamic";

const PAGES = ["", "/register", "/login", "/download", "/legal/about", "/legal/payments", "/legal/offer", "/legal/terms", "/legal/privacy", "/legal/personal-data", "/legal/refund", "/legal/delete-account"];

export default function sitemap(): MetadataRoute.Sitemap {
  return PAGES.map((page) => ({ url: siteUrl(page) || siteUrl("/"), changeFrequency: page === "" ? "weekly" : "monthly", priority: page === "" ? 1 : 0.5 }));
}
