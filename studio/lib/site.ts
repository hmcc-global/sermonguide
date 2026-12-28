// Public address of the guide site, without a trailing slash.
export function siteUrl(): string {
  return (process.env.SITE_URL || "https://sermonguide-hmcc.vercel.app").replace(/\/+$/, "");
}
