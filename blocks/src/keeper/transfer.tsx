import { Check, Download, LoaderCircle, Upload, XCircle } from "lucide-react";
import { Alert } from "../alert";
import { Badge } from "../badge";
import { Button } from "../button";
import { Card, CardContent, CardHeader, CardTitle } from "../card";
import { Meter } from "../meter";
import { Stack } from "../layout";
import { Text } from "../text";

export interface KeeperTransferError { row: number; code: string; message: string }
export interface KeeperTransferStatusProps {
  kind: "import" | "export";
  fileName?: string;
  state: "queued" | "running" | "complete" | "failed" | "cancelled";
  total: number;
  completed: number;
  failed: number;
  created?: number;
  skipped?: number;
  errors?: KeeperTransferError[];
  onDownload?: () => void;
  downloading?: boolean;
}

/** Server-reported transfer progress and committed results; never advances from a timer. */
export function KeeperTransferStatus({ kind, fileName, state, total, completed, failed, created = 0, skipped = 0, errors = [], onDownload, downloading }: KeeperTransferStatusProps) {
  const active = state === "queued" || state === "running";
  const complete = state === "complete";
  const percent = total > 0 ? Math.min(100, Math.round((completed / total) * 100)) : complete ? 100 : 0;
  return (
    <Card data-slot="keeper-transfer-status" aria-live="polite" aria-busy={active}>
      <CardHeader className="flex-row items-start justify-between gap-3"><div><CardTitle>{kind === "import" ? "Import" : "Export"} {active ? "in progress" : complete ? "finished" : state}</CardTitle>{fileName ? <Text variant="caption">{fileName}</Text> : null}</div><Badge size="sm" tone={complete && !failed ? "success" : failed || state === "failed" ? "danger" : "info"} icon={complete ? <Check /> : failed || state === "failed" ? <XCircle /> : <LoaderCircle className={active ? "animate-spin" : undefined} />}>{state}</Badge></CardHeader>
      <CardContent>
        <Stack gap="md">
          <Meter label="Server progress" part={percent / 100} value={`${completed.toLocaleString()} of ${total.toLocaleString()} processed`} />
          {kind === "import" && (complete || failed || state === "failed") ? <div className="grid grid-cols-3 gap-2"><Result label="Created" value={created} /><Result label="Skipped" value={skipped} /><Result label="Failed" value={failed} /></div> : null}
          {state === "failed" ? <Alert tone="danger" icon title="The server reported a failure">Only the committed counts below are shown. Nothing further is marked as saved.</Alert> : null}
          {errors.length ? <div className="max-h-56 overflow-y-auto rounded-md border border-outline" tabIndex={0} role="region" aria-label="Transfer result details"><table className="typ-body w-full border-collapse text-left "><caption className="typ-body-bold p-2 text-left ">Result details</caption><thead className="bg-stone typ-hint"><tr><th className="typ-body p-2">Row</th><th className="typ-body p-2">Code</th><th className="typ-body p-2">Message</th></tr></thead><tbody className="divide-y divide-outline">{errors.map((error, index) => <tr key={`${error.row}-${index}`}><td className="typ-body p-2 tabular-nums">{error.row}</td><td className="typ-body p-2 ">{error.code}</td><td className="typ-body p-2">{error.message}</td></tr>)}</tbody></table></div> : null}
          {kind === "export" && complete && onDownload ? <Button onClick={onDownload} loading={downloading}><Download /> Download export</Button> : null}
          {kind === "import" && complete ? <Text variant="caption" className="inline-flex items-center gap-1.5"><Upload className="size-3.5" />These counts came from the completed server import.</Text> : null}
        </Stack>
      </CardContent>
    </Card>
  );
}
function Result({ label, value }: { label: string; value: number }) { return <div className="rounded-md border border-outline bg-paper p-3"><Text as="div" variant="title">{value.toLocaleString()}</Text><Text variant="caption">{label}</Text></div>; }
