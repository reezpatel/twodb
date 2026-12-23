import { useQuery } from "@tanstack/react-query";
import { useRouterClient, useRouterState } from "../../../lib/router-context.js";

export interface SummaryRow {
  connectionId: string;
  model: string;
  calls: number;
  completed: number;
  failed: number;
  inputTokens: number;
  outputTokens: number;
  avgLatencyMs: number | null;
  p95LatencyMs: number | null;
}

export interface CallBucket {
  connectionId: string;
  day: string;
  calls: number;
  completed: number;
  failed: number;
}

export interface ToolStat {
  name: string;
  calls: number;
  completed: number;
  failed: number;
}

/**
 * Business hook: the 24h usage summary + a year of daily call buckets that
 * back the dashboard widgets. `scope` is a connection id (or null for the
 * aggregate board). Everything is derived from usage_log — no extra tables.
 */
export function useAnalytics(scope: string | null) {
  const client = useRouterClient();
  const { host } = useRouterState();
  const query = useQuery({
    // Space filter is part of the key: a different active Space set is a different dataset.
    queryKey: ["two-router", host.workspaceId, "analytics", scope, [...host.spaceIds].sort().join(",")],
    queryFn: async () => {
      const [s, c, t] = await Promise.all([
        client.analyticsSummary(scope ?? undefined),
        client.analyticsCalls(scope ?? undefined),
        client.analyticsTools(scope ?? undefined),
      ]);
      return { summary: s.rows as SummaryRow[], buckets: c.buckets as CallBucket[], tools: t.tools as ToolStat[] };
    },
  });
  return {
    summary: query.data?.summary ?? [],
    buckets: query.data?.buckets ?? [],
    tools: query.data?.tools ?? [],
    loading: query.isPending,
    refresh: () => query.refetch(),
  };
}
