/** Display helpers. API values are always integer paise; no float is stored. */
export const money = (paise: number, compact = false) => new Intl.NumberFormat("en-IN", {
  style: "currency", currency: "INR", maximumFractionDigits: compact ? 1 : 2,
  minimumFractionDigits: compact ? 0 : 2, notation: compact ? "compact" : "standard",
}).format(paise / 100);

export function parseMoney(text: string): number | null {
  const cleaned = text.replaceAll(",", "").trim();
  if (!/^\d+(?:\.\d{0,2})?$/.test(cleaned)) return null;
  const [rupees, fraction = ""] = cleaned.split(".");
  const result = Number(rupees) * 100 + Number(fraction.padEnd(2, "0"));
  return Number.isSafeInteger(result) ? result : null;
}

export const monthToday = () => new Date().toISOString().slice(0, 7);
export const dayToday = () => new Date().toISOString().slice(0, 10);
export function monthName(month: string) {
  return new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${month}-01T00:00:00Z`));
}
export function dayName(day: string) {
  return new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`));
}
export function shiftMonth(month: string, by: number) {
  const [year, number] = month.split("-").map(Number);
  const d = new Date(Date.UTC(year!, number! - 1 + by, 1));
  return d.toISOString().slice(0, 7);
}
export function monthBounds(month: string) {
  const [year, number] = month.split("-").map(Number);
  return { first: `${month}-01`, last: new Date(Date.UTC(year!, number!, 0)).toISOString().slice(0, 10) };
}
export const percent = (value: number) => `${(value / 100).toFixed(2)}%`;
export const quantity = (value: number) => (value / 100_000_000).toLocaleString("en-IN", { maximumFractionDigits: 8 });
export const price = (value: number) => money(value / 100);
export const kindName = (kind: string) => kind.replaceAll("_", " ").replace(/^./, (c) => c.toUpperCase());
export const isSafeFieldLink = (value: string) => value.startsWith("https://") || value.startsWith("/engage/");
/** How it was paid follows from the account, so nobody is asked. */
export const methodOf = (transaction: string, account?: string) => transaction === "transfer" ? "transfer" : account === "card" || account === "cash" ? account : "other";
/** An account in a list to choose from, with the name given to whose it is. */
export const accountLabel = (account: { name: string; holder?: string | null }) => account.holder ? `${account.name} · ${account.holder}` : account.name;
