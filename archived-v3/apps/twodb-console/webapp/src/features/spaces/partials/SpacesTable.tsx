import { Boxes, Check } from "lucide-react";
import { Badge, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@twodb/blocks";
import type { SpaceSummary } from "../../../lib/api";
import { formatDate } from "../../../lib/format";
import { FeatureConfirm } from "../../../components/FeatureConfirm";
import { FeatureLinkButton } from "../../../components/FeatureLinkButton";
import { CopyIdButton } from "./CopyIdButton";
import { CountBadge } from "./CountBadge";

export interface SpacesTableProps {
  spaces: SpaceSummary[];
  canManage: boolean;
  copiedId: string | null;
  confirmingId: string | null;
  busyId: string | null;
  onCopyId: (space: SpaceSummary) => void;
  onRename: (space: SpaceSummary) => void;
  onStartRemove: (space: SpaceSummary) => void;
  onCancelRemove: () => void;
  onConfirmRemove: (space: SpaceSummary) => void;
}

/** Dumb/presentational — the Space list on a blocks Table. The default row has no actions. */
export function SpacesTable(props: SpacesTableProps) {
  return (
    <Table className="min-w-[720px]">
      <TableHeader>
        <TableRow>
          <TableHead className="h-10 px-4 text-[10px] tracking-[0.09em] uppercase">Name</TableHead>
          <TableHead className="h-10 px-4 text-[10px] tracking-[0.09em] uppercase">Space ID</TableHead>
          <TableHead className="h-10 px-4 text-[10px] tracking-[0.09em] uppercase">Referenced by</TableHead>
          <TableHead className="h-10 px-4 text-[10px] tracking-[0.09em] uppercase">Created</TableHead>
          <TableHead className="h-10 w-64 px-4 text-right text-[10px] tracking-[0.09em] uppercase">
            <span className="sr-only">Actions</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {props.spaces.map((space) => {
          const confirming = props.confirmingId === space.id;
          const busy = props.busyId === space.id;
          return (
            <TableRow key={space.id} aria-busy={busy || undefined} className="group text-[12px]">
              <TableCell className="h-14 px-4">
                <span className="flex items-center gap-2.5">
                  <span
                    aria-hidden
                    className="grid size-7 shrink-0 place-items-center rounded-lg border border-outline bg-stone text-ink-muted transition-transform duration-200 group-hover:-rotate-6"
                  >
                    <Boxes className="size-3.5" strokeWidth={1.5} />
                  </span>
                  <span className="font-medium whitespace-nowrap text-ink" title={space.isDefault ? "Created with the workspace — it cannot be renamed or deleted" : undefined}>
                    {space.name}
                  </span>
                  {space.isDefault && space.name !== "default" ? (
                    <Badge tone="neutral" className="gap-1">
                      <Check className="size-3" aria-hidden />
                      default
                    </Badge>
                  ) : null}
                </span>
              </TableCell>
              <TableCell className="h-14 px-4">
                <span className="flex items-center gap-1.5">
                  <code className="font-mono text-[11px] text-ink-muted" title={space.id}>
                    {space.id}
                  </code>
                  <CopyIdButton value={space.id} copied={props.copiedId === space.id} onCopy={() => props.onCopyId(space)} />
                </span>
              </TableCell>
              <TableCell className="h-14 px-4">
                <CountBadge count={space.apiKeyCount} noun="API key" detail={space.pluginIds.length ? space.pluginIds.join(", ") : undefined} />
              </TableCell>
              <TableCell className="h-14 px-4 text-muted-foreground">{formatDate(space.createdAt)}</TableCell>
              <TableCell className="h-14 px-4 text-right">
                {confirming ? (
                  <FeatureConfirm
                    prompt={
                      <>
                        Delete <strong>{space.name}</strong>?
                      </>
                    }
                    busy={busy}
                    onConfirm={() => props.onConfirmRemove(space)}
                    onCancel={props.onCancelRemove}
                  />
                ) : props.canManage && !space.isDefault ? (
                  <span className="flex justify-end gap-0.5">
                    <FeatureLinkButton label="Rename" onClick={() => props.onRename(space)} />
                    <FeatureLinkButton label="Delete" tone="danger" onClick={() => props.onStartRemove(space)} />
                  </span>
                ) : null}
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}

