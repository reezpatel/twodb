import {
  CallsWidget,
  CostWidget,
  DraggableWidgetGrid,
  ErrorsWidget,
  LatencyWidget,
  ModelShareWidget,
  SuccessRateWidget,
  TokensWidget,
  ToolCallsWidget,
  type UsageRow,
  type WidgetItem,
} from "@twodb/blocks";
import { useSharedConnections } from "../../lib/router-context.js";
import { useAnalytics } from "./hooks/useAnalytics.js";
import { ProviderQuotaWidget } from "./partials/ProviderQuotaWidget.js";
import type { CachedModel } from "../../lib/router-client.js";

/** Dashboard — REAL analytics (usage_log + llm_quota + llm_model caches):
 * calls yearly grid, 24h tokens/cost/status/latency/model share, live quota
 * windows. The aggregate board (scope=null) sums across every connection;
 * a per-connection board scopes to it. Layout stays draggable. */
export function Dashboard({ scope }: { scope: string | null }) {
  const conn = useSharedConnections();
  const active = scope ? (conn.connections.find((c) => c.name === scope) ?? null) : null;
  const { summary, buckets, tools, loading } = useAnalytics(active?.id ?? null);

  // Cached model metadata (prices) per connection — the cost widget needs it.
  const modelsByConnection = new Map<string, CachedModel[]>();
  for (const [cid, models] of Object.entries(conn.models)) modelsByConnection.set(cid, models);

  const rows: UsageRow[] = summary.map((r) => ({ ...r, groupId: r.connectionId }));
  const priceOf = (r: UsageRow) => {
    const m = modelsByConnection.get(r.groupId)?.find((x) => x.modelId === r.model);
    return m ? { input: m.costInput, output: m.costOutput } : undefined;
  };

  // Aggregate: just the per-connection quota panel (no grid boxes); a
  // connection's board keeps the full analytics grid.
  if (scope === null) {
    return (
      <div className="flex h-full w-full max-w-3xl flex-col p-4 sm:p-6">
        <ProviderQuotaWidget scope={null} />
      </div>
    );
  }

  const items: WidgetItem[] = [
    { id: "provider_quota", size: "wide", label: "Quotas" },
    { id: "calls", size: "wide", label: "Calls" },
    { id: "tokens", size: "sm", label: "Tokens" },
    { id: "cost", size: "sm", label: "Cost" },
    { id: "status", size: "sm", label: "Status" },
    { id: "latency", size: "sm", label: "Latency" },
    { id: "errors", size: "sm", label: "Errors" },
    { id: "models", size: "wide", label: "Token usage by model" },
    { id: "tool_calls", size: "wide", label: "Tool calls" },
  ];

  return (
    <div className="w-full max-w-6xl p-4 sm:p-6">
      {loading ? <p className="mb-4 text-[13px] text-ink-muted">Loading analytics…</p> : null}
      <DraggableWidgetGrid
        className="max-w-full"
        editable={false}
        chrome={false}
        radius={10}
        maxColumns={4}
        items={items}
        renderItem={(item) => {
          switch (item.id) {
            case "provider_quota":
              return <ProviderQuotaWidget scope={scope} />;
            case "calls":
              return <CallsWidget buckets={buckets} />;
            case "tokens":
              return <TokensWidget rows={rows} />;
            case "cost":
              return <CostWidget rows={rows} prices={priceOf} />;
            case "status":
              return <SuccessRateWidget rows={rows} />;
            case "latency":
              return <LatencyWidget rows={rows} />;
            case "errors":
              return <ErrorsWidget rows={rows} />;
            case "models":
              return <ModelShareWidget rows={rows} />;
            case "tool_calls":
              return <ToolCallsWidget tools={tools} />;
            default:
              return null;
          }
        }}
      />
    </div>
  );
}
