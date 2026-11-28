import type { MetadataRoute } from "next";

// A private business app: nothing here should be in search results (and the
// emailed /po, /maint, /pay links carry private tokens).
export default function robots(): MetadataRoute.Robots {
  return { rules: [{ userAgent: "*", disallow: "/" }] };
}
