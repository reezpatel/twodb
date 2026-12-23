import { Button } from "../design-elements/atoms/button/button";
import { Text } from "../ui/text/text";

export interface McpDetailProps {
  name: string;
  url: string;
  transport: string;
  enabled: boolean;
  spacesLabel: string;
  headerNames: string[];
  onEdit: () => void;
  onDelete: () => void;
}

function McpDetail(p: McpDetailProps) {
  return (
    <div data-slot="mcp-detail" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="truncate font-mono text-[18px] font-semibold text-ink">{p.name}</h2>
          <p className="font-mono text-[12px] break-all text-ink-muted">{p.url}</p>
        </div>
        <div className="flex shrink-0 gap-2">
          <Button size="sm" variant="secondary" onClick={p.onEdit}>
            Edit
          </Button>
          <Button size="sm" variant="danger" onClick={p.onDelete}>
            Delete
          </Button>
        </div>
      </div>
      <dl className="grid grid-cols-[96px_minmax(0,1fr)] gap-y-2 text-[13px] sm:grid-cols-[130px_minmax(0,1fr)]">
        <dt className="text-ink-muted">Transport</dt>
        <dd className="font-mono text-ink">{p.transport}</dd>
        <dt className="text-ink-muted">Enabled</dt>
        <dd className="text-ink">{p.enabled ? "yes" : "no"}</dd>
        <dt className="text-ink-muted">Spaces</dt>
        <dd className="text-ink">{p.spacesLabel}</dd>
        <dt className="text-ink-muted">Headers</dt>
        <dd className="font-mono text-[12px] break-words text-ink">{p.headerNames.length === 0 ? "—" : p.headerNames.join(", ")}</dd>
      </dl>
      <Text variant="caption">
        Stored configuration. Tools will appear as <code className="font-mono">mcp__{p.name}__&lt;tool&gt;</code> when MCP wiring lands.
      </Text>
    </div>
  );
}

export { McpDetail };
