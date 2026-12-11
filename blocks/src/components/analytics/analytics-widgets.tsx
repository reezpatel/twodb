import { BigNumber, StatRow, StatWidget, StatusDot, Swatch } from "./stat-widget";
import { ActivityHeatmap, summarizeCalls, type DailyCalls } from "./activity-heatmap";


export interface UsageRow {
  /** Key for React + price lookup (e.g. connection id). */
  groupId: string;
  model: string;
  calls: number;
  completed: number;
  failed: number;
  inputTokens: number;
  outputTokens: number;
  avgLatencyMs: number | null;
  p95LatencyMs: number | null;
}

export interface ModelPrice {
  /** USD per 1M input tokens. */
  input: number | null;
  /** USD per 1M output tokens. */
  output: number | null;
}

export interface ToolUsage {
  name: string;
  calls: number;
  failed: number;
}

const fmt = (v: number) => v.toLocaleString("en-US");
const short = (v: number) => (v > 1_000_000 ? `${(v / 1e6).toFixed(1)}M` : fmt(v));
const duration = (v: number) => (v >= 1000 ? `${(v / 1000).toFixed(2)}s` : `${Math.round(v)}ms`);

function TokensWidget({ rows, window = "24h" }: { rows: UsageRow[]; window?: string }) {
  const inTok = rows.reduce((a, r) => a + r.inputTokens, 0);
  const outTok = rows.reduce((a, r) => a + r.outputTokens, 0);
  return (
    <StatWidget title="Tokens" meta={window}>
      <BigNumber unit="tokens">{short(inTok + outTok)}</BigNumber>
      <dl className="mt-auto grid gap-2">
        <StatRow value={fmt(inTok)}>
          <StatusDot />
          input
        </StatRow>
        <StatRow value={fmt(outTok)}>
          <StatusDot />
          output
        </StatRow>
      </dl>
    </StatWidget>
  );
}

function CostWidget({ rows, prices, window = "24h" }: { rows: UsageRow[]; prices: (row: UsageRow) => ModelPrice | undefined; window?: string }) {
  let cost = 0;
  const perModel: { model: string; cost: number }[] = [];
  for (const r of rows) {
    const p = prices(r);
    if (!p?.input || !p?.output) continue;
    const c = (r.inputTokens / 1e6) * p.input + (r.outputTokens / 1e6) * p.output;
    cost += c;
    perModel.push({ model: r.model, cost: c });
  }
  perModel.sort((a, b) => b.cost - a.cost);
  return (
    <StatWidget title="Cost" meta={`${window} · from cached prices`}>
      <BigNumber unit="est.">${cost.toFixed(2)}</BigNumber>
      {perModel.length ? (
        <dl className="mt-auto grid gap-2">
          {perModel.slice(0, 4).map((p) => (
            <StatRow key={p.model} value={`$${p.cost.toFixed(2)}`}>
              <span className="truncate">{p.model}</span>
            </StatRow>
          ))}
        </dl>
      ) : (
        <p className="mt-auto text-[13px] text-ink-muted">No priced models in this window — refresh models to cache costs.</p>
      )}
    </StatWidget>
  );
}

function SuccessRateWidget({ rows, window = "24h" }: { rows: UsageRow[]; window?: string }) {
  const completed = rows.reduce((a, r) => a + r.completed, 0);
  const failed = rows.reduce((a, r) => a + r.failed, 0);
  const total = completed + failed;
  const rate = total > 0 ? (completed / total) * 100 : 100;
  return (
    <StatWidget title="Status" meta={window}>
      <BigNumber unit="success">{rate.toFixed(1)}%</BigNumber>
      <p className={`mt-3 flex items-center gap-2 text-[13px] ${failed > 0 ? "text-warning" : "text-ink"}`}>
        <StatusDot tone={failed > 0 ? "warn" : "ok"} pulse />
        <span className="truncate">{total === 0 ? "No calls in this window" : `${fmt(completed)} completed · ${fmt(failed)} failed`}</span>
      </p>
      <dl className="mt-auto grid gap-2">
        <StatRow value={fmt(total)}>
          <StatusDot />
          total calls
        </StatRow>
      </dl>
    </StatWidget>
  );
}

function LatencyWidget({ rows, window = "24h" }: { rows: UsageRow[]; window?: string }) {
  const withLatency = rows.filter((r) => r.avgLatencyMs !== null);
  const totalCalls = withLatency.reduce((a, r) => a + r.calls, 0);
  const avg = totalCalls > 0 ? withLatency.reduce((a, r) => a + (r.avgLatencyMs ?? 0) * r.calls, 0) / totalCalls : null;
  const p95 = withLatency.length ? Math.max(...withLatency.map((r) => r.p95LatencyMs ?? 0)) : null;
  return (
    <StatWidget title="Latency" meta={window}>
      <BigNumber unit="avg">{avg === null ? "—" : duration(avg)}</BigNumber>
      <dl className="mt-auto grid gap-2">
        <StatRow value={p95 === null || p95 === 0 ? "—" : duration(p95)}>
          <StatusDot tone="warn" />
          p95
        </StatRow>
        <StatRow value={fmt(totalCalls)}>
          <StatusDot />
          calls
        </StatRow>
      </dl>
    </StatWidget>
  );
}

function ModelShareWidget({ rows, window = "24h" }: { rows: UsageRow[]; window?: string }) {
  const byModel = new Map<string, number>();
  for (const r of rows) byModel.set(r.model, (byModel.get(r.model) ?? 0) + r.inputTokens + r.outputTokens);
  const entries = [...byModel.entries()].sort((a, b) => b[1] - a[1]);
  const total = entries.reduce((a, [, v]) => a + v, 0);
  const top = entries.slice(0, 4);
  const other = entries.length > 4 ? entries.slice(4).reduce((a, [, v]) => a + v, 0) : 0;
  const shade = (i: number) => (i === 0 ? "strong" : i === 1 ? "medium" : "soft") as "strong" | "medium" | "soft";
  const share = (v: number) => (total > 0 ? `${Math.round((v / total) * 100)}%` : "0%");
  return (
    <StatWidget title="Token usage" meta={`by model · ${window}`}>
      <BigNumber unit="tokens">{short(total)}</BigNumber>
      <dl className="mt-auto grid grid-cols-2 gap-x-6 gap-y-2">
        {top.map(([model, v], i) => (
          <StatRow key={model} value={share(v)}>
            <Swatch shade={shade(i)} />
            <span className="truncate">{model}</span>
          </StatRow>
        ))}
        {other > 0 ? (
          <StatRow value={share(other)}>
            <Swatch shade="other" />
            <span className="truncate">other</span>
          </StatRow>
        ) : null}
      </dl>
      <div role="img" aria-label="Share of tokens by model" className="mt-4 flex h-[3px] gap-[3px]">
        {top.map(([model, v], i) => (
          <span key={model} className="h-full rounded-full bg-info" style={{ width: share(v), opacity: i === 0 ? 1 : i === 1 ? 0.6 : 0.35 }} />
        ))}
        {other > 0 ? <span className="h-full rounded-full bg-ink/20" style={{ width: share(other) }} /> : null}
      </div>
    </StatWidget>
  );
}

function ErrorsWidget({ rows, window = "24h" }: { rows: UsageRow[]; window?: string }) {
  const total = rows.reduce((a, r) => a + r.failed, 0);
  const calls = rows.reduce((a, r) => a + r.calls, 0);
  const rate = calls > 0 ? (total / calls) * 100 : 0;
  const failedModels = rows.filter((r) => r.failed > 0).sort((a, b) => b.failed - a.failed).slice(0, 3);
  return (
    <StatWidget title="Errors" meta={window}>
      <BigNumber unit={`${rate.toFixed(1)}% rate`}>{total}</BigNumber>
      {failedModels.length ? (
        <dl className="mt-auto grid gap-2">
          {failedModels.map((r) => (
            <StatRow key={r.groupId + r.model} value={r.failed}>
              <StatusDot tone="err" />
              <span className="truncate">{r.model}</span>
            </StatRow>
          ))}
        </dl>
      ) : (
        <p className="mt-auto text-[13px] text-ink-muted">No failed calls — clean window.</p>
      )}
    </StatWidget>
  );
}

function ToolCallsWidget({ tools, window = "24h" }: { tools: ToolUsage[]; window?: string }) {
  const total = tools.reduce((a, t) => a + t.calls, 0);
  const failed = tools.reduce((a, t) => a + t.failed, 0);
  const sorted = [...tools].sort((a, b) => b.calls - a.calls);
  const max = sorted[0]?.calls ?? 1;
  return (
    <StatWidget
      title="Tool calls"
      meta={
        <span className="flex items-center gap-2 text-ink-muted">
          <span className="tabular-nums">{window}</span>
          {failed > 0 ? <span className="text-destructive tabular-nums">· {failed} failed</span> : null}
        </span>
      }
    >
      <BigNumber>{fmt(total)}</BigNumber>
      {sorted.length ? (
        <table className="mt-auto w-full table-fixed text-left text-[13px]">
          <caption className="sr-only">Tool calls in the last 24 hours</caption>
          <tbody>
            {sorted.map((t, i) => (
              <tr key={t.name}>
                <th scope="row" className={`w-[140px] truncate py-[6px] pr-3 font-normal ${i === 0 ? "text-ink" : "text-ink-muted"}`}>
                  {t.name}
                </th>
                <td className="py-[6px]">
                  <span aria-hidden="true" className="block h-[3px] rounded-full bg-ink/10">
                    <span className={`block h-full rounded-full transition-[width] duration-700 ${i === 0 ? "bg-ion-deep" : "bg-ink/25"}`} style={{ width: `${(t.calls / max) * 100}%` }} />
                  </span>
                </td>
                <td className="w-[56px] py-[6px] text-right text-ink-muted tabular-nums">{t.calls}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="mt-auto text-[13px] text-ink-muted">No tool invocations yet — assistant tool_calls and POST /tools/invoke land here.</p>
      )}
    </StatWidget>
  );
}

function CallsWidget({ buckets }: { buckets: DailyCalls[] }) {
  const { total, failed } = summarizeCalls(buckets);
  return (
    <StatWidget
      title="Calls"
      meta={
        <span className="flex items-center gap-2 text-ink-muted">
          <span className="tabular-nums">{total.toLocaleString()} total</span>
          {failed > 0 ? <span className="text-destructive tabular-nums">· {failed} failed</span> : null}
        </span>
      }
    >
      <div>
        <BigNumber>{total.toLocaleString()}</BigNumber>
        <p className="mt-2 text-[12px] text-ink-muted">{failed > 0 ? `${failed} failed calls in the window` : "no failed calls"} · past year</p>
      </div>
      <div className="mt-auto">
        <ActivityHeatmap buckets={buckets} />
      </div>
    </StatWidget>
  );
}

export { TokensWidget, CostWidget, SuccessRateWidget, LatencyWidget, ModelShareWidget, ErrorsWidget, ToolCallsWidget, CallsWidget };
