import { Server } from "lucide-react";
import { type Brand, BrandIcon, Chip, Gauge, Grid, Meter, Stack } from "@twodb/blocks";
import type { Connection, QuotaInfo } from "../api/tworouter.ts";

const short = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 });
export const count = (n: number) => short.format(n);
export const usd = (n: number) => new Intl.NumberFormat(undefined, { style: "currency", currency: "USD", maximumFractionDigits: n && n < 1 ? 4 : 2 }).format(n);
/** A sum, where small parts of a cent do not matter. */
export const total = (n: number) => new Intl.NumberFormat(undefined, { style: "currency", currency: "USD" }).format(n);
export const seconds = (ms: number) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);
export const time = (ms: number) => new Date(ms).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

export const date = (ms: number) => new Date(ms).toLocaleDateString(undefined, { dateStyle: "medium" });
const relative = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
/** Such as `in 3 hours`. */
export function soon(ms: number) {
  const minutes = Math.round((ms - Date.now()) / 60_000);
  if (Math.abs(minutes) < 60) return relative.format(minutes, "minute");
  if (Math.abs(minutes) < 48 * 60) return relative.format(Math.round(minutes / 60), "hour");
  return relative.format(Math.round(minutes / 1440), "day");
}

const brandOf: Record<string, Brand> = {
  "claude-code": "claude", codex: "codex", antigravity: "antigravity", anthropic: "anthropic", openai: "openai", openrouter: "openrouter", google: "gemini", "kilo-code": "kilocode", cline: "cline",
  kimi: "kimi", moonshot: "moonshot", zai: "zai", minimax: "minimax", deepseek: "deepseek", groq: "groq", mistral: "mistral", together: "together", xai: "xai", cerebras: "cerebras", fireworks: "fireworks",
  "cloudflare-workers-ai": "cloudflare", "ollama-cloud": "ollama", "ollama-self-hosted": "ollama",
};
/** Its logo, or a server for one that can be anything. */
export function ProviderIcon({ id }: { id: string }) {
  const brand = brandOf[id];
  return brand ? <BrandIcon brand={brand} colored /> : <Server className="size-4" />;
}

const states = {
  works: { label: "Works", tone: "success" },
  needs_sign_in: { label: "Sign in again", tone: "warning" },
  failed: { label: "Does not work", tone: "danger" },
  unknown: { label: "Not tested", tone: "neutral" },
} as const;
export function StateChip({ of }: { of: Connection }) {
  const { label, tone } = states[of.state];
  return <Chip readOnly dot size="sm" tone={tone}>{label}</Chip>;
}

const partOf = (q: QuotaInfo) => (q.used !== null && q.limit ? q.used / q.limit : undefined);

/** What is left of an account. Without a limit there is no part to draw, only an amount. */
export function QuotaGauges({ of: all, short }: { of: QuotaInfo[]; /** For a card: smaller, and without when it starts again. */ short?: boolean }) {
  const amount = (q: QuotaInfo, n: number) => (q.unit === "usd" ? usd(n) : count(n));
  const known = all.flatMap((q) => ({ q, part: partOf(q) })).filter((o): o is { q: QuotaInfo; part: number } => o.part !== undefined);
  const amounts = all.filter((q) => partOf(q) === undefined);
  return (
    <Stack gap={short ? "md" : "xl"}>
      {known.length ? (
        <Grid columns={short ? 3 : "up-to-3"} gap={short ? "md" : "xl"}>
          {known.map(({ q, part }) => (
            <Gauge
              key={q.name}
              size={short ? "sm" : "md"}
              label={q.name}
              part={part}
              caption="used"
              tone={part < 0.7 ? "success" : part < 0.9 ? "warning" : "danger"}
              hint={
                short ? undefined : (
                  <>
                    {q.unit === "percent" ? null : <>{amount(q, q.used!)} of {amount(q, q.limit!)}<br /></>}
                    {q.resets ? <span role="presentation" title={time(q.resets)}>Starts again {soon(q.resets)}</span> : null}
                  </>
                )
              }
            />
          ))}
        </Grid>
      ) : null}
      {amounts.map((q) => (
        <Meter key={q.name} label={q.name} value={`${q.unit === "percent" ? `${Math.round(q.left ?? 0)}%` : amount(q, q.left ?? 0)} left`} />
      ))}
    </Stack>
  );
}
