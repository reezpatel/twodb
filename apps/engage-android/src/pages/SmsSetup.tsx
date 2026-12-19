import { Badge, Button, Card, CardContent, CardHeader, CardTitle, DescriptionList } from "@twodb/blocks";
import { native } from "../lib/native";
import type { SmsStatus } from "../lib/types";
import { useApp } from "../state/AppProvider";

const yesNo = (ok: boolean, no: string) => (
  <Badge tone={ok ? "success" : "warning"} size="sm">
    {ok ? "On" : no}
  </Badge>
);

/** Permissions the SMS path depends on, upload health, and the account. */
export function SmsSetup({ status, onChanged }: { status: SmsStatus | null; onChanged: () => void }) {
  const { session, signOut } = useApp();
  const run = (action: () => Promise<unknown>) => void action().finally(onChanged);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Message capture</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <DescriptionList
          labelWidth="lg"
          items={[
            { label: "Read SMS", value: yesNo(!!status?.receiveSms, "Off") },
            { label: "Notifications", value: yesNo(!!status?.notifications, "Off") },
            { label: "Background", value: yesNo(!!status?.batteryUnrestricted, "Restricted") },
            { label: "Waiting", value: status ? `${status.pending} to upload${status.failed ? `, ${status.failed} rejected` : ""}` : "…" },
            { label: "Last upload", value: status?.lastUploadAt ? new Date(status.lastUploadAt).toLocaleString() : "Never" },
            ...(status?.lastError ? [{ label: "Last error", value: status.lastError }] : []),
            { label: "Account", value: session ? `${session.userName} · ${session.workspaceName}` : "" },
          ]}
        />
        <div className="flex flex-wrap gap-2">
          {!status?.receiveSms || !status?.notifications ? (
            <Button size="sm" onClick={() => run(native.requestPermissions)}>
              Allow access
            </Button>
          ) : null}
          {status && (!status.receiveSms || !status.notifications) ? (
            <Button size="sm" variant="secondary" onClick={() => run(native.openAppSettings)}>
              App settings
            </Button>
          ) : null}
          {!status?.batteryUnrestricted ? (
            <Button size="sm" variant="secondary" onClick={() => run(native.openBatterySettings)}>
              Don’t restrict battery
            </Button>
          ) : null}
          {status && status.pending > 0 ? (
            <Button size="sm" variant="secondary" onClick={() => run(native.smsFlush)}>
              Upload now
            </Button>
          ) : null}
          <Button size="sm" variant="outlineDanger" onClick={() => void signOut()}>
            Sign out
          </Button>
        </div>
        <p className="text-xs leading-relaxed text-ink-muted">
          Messages are saved on this phone first and uploaded when you’re online, so none are lost offline. To avoid double alerts, turn off notifications in your regular messaging app.
        </p>
      </CardContent>
    </Card>
  );
}
