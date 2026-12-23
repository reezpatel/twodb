import { KeyRound, Trash2 } from "lucide-react";
import { Badge, Button, DataCell, DataRow, DataTable, TableCard, TableEmpty } from "@twodb/blocks";
import type { EnrollToken } from "../../../lib/dispatch-client.js";
import { formatDate, formatRelative } from "../../../lib/format.js";

export interface EnrollTokensTableProps {
  tokens: EnrollToken[];
  busy: boolean;
  onDelete: (t: EnrollToken) => void;
}

/** Dumb enrollment-key table. */
export function EnrollTokensTable(props: EnrollTokensTableProps) {
  return (
    <TableCard>
      {!props.tokens.length ? (
        <TableEmpty>No enrollment keys yet.</TableEmpty>
      ) : (
        <DataTable columns={["Name", "Status", { label: "Machines", mobile: false }, { label: "Last used", mobile: false }, "Expires", ""]}>
          {props.tokens.map((t) => {
            const expired = !!t.expiresAt && Date.parse(t.expiresAt) < Date.now();
            return (
              <DataRow key={t.id}>
                <DataCell tone="strong">
                  <span className="flex items-center gap-2.5">
                    <KeyRound  />
                    {t.name}
                  </span>
                </DataCell>
                <DataCell>{expired ? <Badge tone="danger">expired</Badge> : <Badge tone="neutral">active</Badge>}</DataCell>
                <DataCell hideOnMobile tone="muted">
                  {t.enrollCount}
                </DataCell>
                <DataCell hideOnMobile tone="muted">
                  {formatRelative(t.lastUsedAt)}
                </DataCell>
                <DataCell tone="muted">{t.expiresAt ? formatDate(t.expiresAt) : "No expiry"}</DataCell>
                <DataCell justify="end">
                  <Button size="sm" variant="ghost" disabled={props.busy} onClick={() => props.onDelete(t)}>
                    <Trash2 />
                    Revoke
                  </Button>
                </DataCell>
              </DataRow>
            );
          })}
        </DataTable>
      )}
    </TableCard>
  );
}
