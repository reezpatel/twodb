import { useEffect, useState } from "react";
import { CheckCircle2, Coins, RefreshCw, Trash2, XCircle } from "lucide-react";
import {
  Badge,
  Button,
  DetailFooter,
  DetailNote,
  DetailRow,
  DetailSection,
  ModelList,
  ProviderLogo,
  QuotaDetailList,
  SidePanel as Panel,
  Text,
} from "@twodb/blocks";
import type { CachedModel, Connection, QuotaSnapshot, UsageTotals } from "../../../lib/router-client.js";
import { toQuotaWindow } from "../../dashboard/partials/ProviderQuotaWidget.js";

export interface ConnectionDetailSidebarProps {
  connection: Connection;
  providerLabel: string;
  spaceName: string;
  quotas: QuotaSnapshot[];
  usage: UsageTotals | null;
  models: CachedModel[] | null;
  busy: boolean;
  testResult: { ok: boolean; detail: string } | null;
  /** Overlay visibility below lg (the header toggle drives it). */
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onTest: () => void;
  onLoadModels: () => void;
  onRefreshModels: () => void;
  onRefreshQuotas: () => void;
  onRemove: () => void;
  /** Sets the connection's default model (used by ModelList rows + the test fallback). */
  onSetDefault: (modelId: string) => void;
}

/** Live 85vw cap (bounded to 720px so ultra-wide screens don't get silly),
 * tracked on resize — the Panel clamps both the initial width and drag
 * against it. */
function useMaxWidth(): number {
  const [max, setMax] = useState(() => (typeof window === "undefined" ? 720 : Math.min(720, Math.round(window.innerWidth * 0.85))));
  useEffect(() => {
    const onResize = () => setMax(Math.min(720, Math.round(window.innerWidth * 0.85)));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  return max;
}

/** Right-docked detail panel for a connection's dashboard page — everything
 * the manage page's expandable row carried, now always visible alongside the
 * widgets. Dumb — all state flows in via props. */
export function ConnectionDetailSidebar(props: ConnectionDetailSidebarProps) {
  const c = props.connection;
  const maxWidth = useMaxWidth();
  return (
    <Panel
      side="right"
      variant="responsive"
      open={props.open}
      onOpenChange={props.onOpenChange}
      defaultWidth={480}
      minWidth={280}
      maxWidth={maxWidth}
      resizable={false}
      className="border-l border-outline bg-card"
    >
      <div className="flex min-h-0 flex-1 flex-col pt-4">
        <div className="flex items-center gap-2 px-4 pb-1">
          <ProviderLogo provider={c.provider} className="size-4 shrink-0" />
          <span className="truncate text-[15px] font-semibold text-ink">{c.name}</span>
        </div>

        <div className="mt-2 flex flex-wrap gap-1.5 px-4">
          <Badge tone="info">{props.providerLabel}</Badge>
          <Badge tone="warning">{props.spaceName}</Badge>
        </div>

        {props.testResult ? (
          <div className="mt-3">
            <DetailNote
              tone={props.testResult.ok ? "success" : "danger"}
              icon={props.testResult.ok ? <CheckCircle2 className="mt-0.5 size-3.5 shrink-0" /> : <XCircle className="mt-0.5 size-3.5 shrink-0" />}
            >
              {props.testResult.detail}
            </DetailNote>
          </div>
        ) : null}

        <div className="mt-4">
          <DetailRow label="Base URL" value={<code className="font-mono text-[12px]">{c.baseUrl || "—"}</code>} />
          <DetailRow label="Default model" value={c.defaultModel ? <code className="font-mono text-[12px]">{c.defaultModel}</code> : "—"} />
          <DetailRow label="Created" value={new Date(c.createdAt).toLocaleDateString()} />
        </div>

        {/* Usage */}
        <DetailSection title="Usage">
          {props.usage ? (
            <div className="px-4 text-[13px] text-ink-muted">
              <p>{props.usage.requests.toLocaleString()} calls</p>
              <p className="mt-1">
                {props.usage.inputTokens.toLocaleString()} in / {props.usage.outputTokens.toLocaleString()} out tokens
              </p>
              {props.usage.lastUsedAt ? <p className="mt-1">last used {new Date(props.usage.lastUsedAt).toLocaleString()}</p> : null}
            </div>
          ) : (
            <p className="px-4 text-[13px] text-ink-muted">No usage recorded yet.</p>
          )}
        </DetailSection>

        {/* Quotas */}
        <DetailSection
          title="Quotas"
          action={
            <Button size="sm" variant="ghost" disabled={props.busy} onClick={props.onRefreshQuotas}>
              <RefreshCw className="size-3" />
            </Button>
          }
        >
          {props.quotas.length > 0 ? (
            <div className="px-4">
              <QuotaDetailList windows={props.quotas.map(toQuotaWindow)} />
            </div>
          ) : (
            <Text variant="muted" className="px-4 text-[13px]">
              No quota snapshots — <Coins className="inline size-3" /> refresh fetches them (provider must have a collector).
            </Text>
          )}
        </DetailSection>

        {/* Models — occupies the remaining height; its list scrolls inside. */}
        <DetailSection
          layout="fill"
          title="Models"
          action={
            <Button size="sm" variant="ghost" disabled={props.busy} onClick={props.onRefreshModels}>
              <RefreshCw className="size-3" />
            </Button>
          }
        >
          <ModelList models={props.models} defaultModel={c.defaultModel} onLoad={props.onLoadModels} onSetDefault={props.onSetDefault} />
        </DetailSection>
        {/* Footer actions — pinned to the panel's bottom edge. */}
        <DetailFooter>
          <Button size="sm" variant="ghost" disabled={props.busy} onClick={props.onTest}>
            Test
          </Button>
          <Button
            size="sm"
            variant="danger"
            disabled={props.busy}
            onClick={() => {
              if (confirm(`Delete connection "${c.name}"?`)) props.onRemove();
            }}
          >
            <Trash2 className="size-3.5" />
            Delete
          </Button>
        </DetailFooter>
      </div>
    </Panel>
  );
}
