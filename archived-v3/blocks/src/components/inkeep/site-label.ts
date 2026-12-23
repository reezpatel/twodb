function host(raw: string | null | undefined): string {
  if (!raw) return "media";
  try {
    return new URL(raw).hostname.replace(/^www\./, "");
  } catch {
    return raw;
  }
}

const SITE_NAMES: Record<string, string> = {
  reddit: "Reddit",
  old: "Reddit",
  facebook: "Facebook",
  fb: "Facebook",
  instagram: "Instagram",
  youtube: "YouTube",
  github: "GitHub",
  gitlab: "GitLab",
  linkedin: "LinkedIn",
  medium: "Medium",
  pinterest: "Pinterest",
  stackoverflow: "Stack Overflow",
  tiktok: "TikTok",
  twitch: "Twitch",
  twitter: "X",
  x: "X",
  vimeo: "Vimeo",
  wikipedia: "Wikipedia",
  wordpress: "WordPress",
  unpatch: "Unpatch",
};

/** Prefer fetched site metadata; infer a readable brand from the registered
 * domain otherwise. Country-code second-level domains stay with their owner. */
export function pinHostLabel(siteName: string | null | undefined, rawUrl: string | null | undefined): string {
  if (siteName?.trim()) return siteName.trim();
  const hostname = host(rawUrl);
  if (hostname === "media") return "Media";
  const parts = hostname.split(".");
  const secondLevel = new Set(["co", "com", "net", "org", "gov", "ac"]);
  const brand = parts.length > 2 && secondLevel.has(parts.at(-2) ?? "") ? parts.at(-3) : parts.at(-2);
  if (!brand) return hostname;
  return SITE_NAMES[brand.toLowerCase()] ?? brand.replace(/[-_]+/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}
