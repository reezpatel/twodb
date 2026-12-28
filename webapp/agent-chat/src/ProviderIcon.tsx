import { BrandIcon, brandNames, type Brand } from "@twodb/blocks";

/** Names that people give to accounts where the brand has another one. */
const OTHERS: Record<string, Brand> = { kilo: "kilocode", google: "gemini", grok: "xai", gpt: "openai" };
const all = Object.fromEntries([...brandNames.map((b) => [b, b] as const), ...Object.entries(OTHERS)]) as Record<string, Brand>;
/** The logo of an account by its name, such as `claude-work`. Nothing if it says no brand. */
export function brandOf(name: string): Brand | undefined {
  const words = name.toLowerCase().split(/[^a-z0-9]+/);
  const first = words.find((w) => Object.hasOwn(all, w)) ?? words.map((_, i) => words.slice(i, i + 2).join("")).find((w) => Object.hasOwn(all, w));
  return first ? all[first] : undefined;
}
export function ProviderIcon({ name }: { name: string }) {
  const brand = brandOf(name);
  return brand ? <BrandIcon brand={brand} colored /> : null;
}
