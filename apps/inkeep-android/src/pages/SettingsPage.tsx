import { useEffect, useState } from "react";
import { Badge, Button, Card, CardContent, RadioGroup, RadioGroupItem, Text } from "@twodb/blocks";
import { Camera, KeyRound, LogOut, Smartphone } from "lucide-react";
import { useApp } from "../state/AppProvider";
import { useBoards } from "../hooks/useInkeep";
import { api } from "../lib/client";
import { nativeStatus, openAccessibilitySettings, startCapture, type NativeStatus } from "../lib/native";
import type { Settings } from "../lib/types";
import { PendingUploadsCard } from "../partials/PendingUploadsCard";

export function SettingsPage() {
  const { session, signOut, toast, outbox } = useApp();
  const { boards } = useBoards();
  const [settings, setSettings] = useState<Settings | null>(null);
  const [status, setStatus] = useState<NativeStatus | null>(null);

  useEffect(() => {
    api
      .getSettings()
      .then(setSettings)
      .catch(() => undefined);
    nativeStatus()
      .then(setStatus)
      .catch(() => setStatus(null));
  }, []);

  const setDefault = async (id: string | null) => {
    try {
      setSettings(await api.updateSettings(id));
      toast(id ? "Default board updated" : "Default board cleared", "success");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Could not update settings", "error");
    }
  };

  const testCapture = async () => {
    try {
      await startCapture();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Could not start a capture", "error");
    }
  };

  return (
    <div className="flex flex-col gap-4 px-4 pb-24">
      <Card>
        <CardContent className="flex flex-col gap-3 p-4">
          <div className="flex items-center gap-3">
            <div className="flex size-10 shrink-0 items-center justify-center rounded-full bg-ink text-sm font-semibold text-paper">
              {(session?.userName ?? "?").slice(0, 1).toUpperCase()}
            </div>
            <div className="min-w-0">
              <Text weight="medium" truncate>
                {session?.userName}
              </Text>
              <Text variant="hint" truncate>
                {session?.workspaceName} · {session?.base.replace(/^https?:\/\//, "")}
              </Text>
            </div>
          </div>
          <div>
            <Button variant="outlineDanger" size="sm" onClick={() => void signOut()}>
              <LogOut /> Sign out
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="flex flex-col gap-3 p-4">
          <Text weight="medium">Default board</Text>
          <Text variant="hint">Where shared links and Snap Key screenshots land.</Text>
          <RadioGroup value={settings?.defaultBoardId ?? ""} onValueChange={(id) => void setDefault(id || null)} className="gap-1.5">
            {(boards ?? []).map((b) => (
              <label
                key={b.id}
                className="flex cursor-pointer items-center gap-3 rounded-md border border-outline p-2.5 text-sm has-[[data-state=checked]]:border-ink"
              >
                <RadioGroupItem value={b.id} aria-label={`Use ${b.name} as the default board`} />
                <span className="flex-1 truncate text-ink">{b.name}</span>
                <Badge tone="neutral">{b.pinCount}</Badge>
              </label>
            ))}
          </RadioGroup>
          {boards && boards.length === 0 ? <Text variant="hint">Create a board first (Boards → +).</Text> : null}
          {settings?.defaultBoardId ? (
            <div>
              <Button variant="ghost" size="sm" onClick={() => void setDefault(null)}>
                Clear default
              </Button>
            </div>
          ) : null}
        </CardContent>
      </Card>

      <PendingUploadsCard status={outbox} />
      {status?.android ? (
        <Card>
          <CardContent className="flex flex-col gap-3 p-4">
            <Text weight="medium" className="flex items-center gap-2">
              <Camera className="size-4" /> Snap Key capture
            </Text>
            <div>
              <Badge tone={status.accessibilityEnabled ? "success" : "warning"}>
                {status.accessibilityEnabled ? "Screenshot access on" : "Screenshot access off"}
              </Badge>
            </div>
            <Text variant="hint" className="leading-relaxed">
              Inkeep needs the accessibility service to capture the screen silently when your Snap Key triggers it — no system flash, nothing saved to your
              gallery. In SnapKeyMap, map a gesture to <strong>App shortcut → Inkeep → Pin screenshot</strong> (or <strong>Open a link</strong> with{" "}
              <code>inkeep://capture</code>).
            </Text>
            <div className="flex flex-wrap gap-2">
              {!status.accessibilityEnabled ? (
                <Button size="sm" onClick={() => void openAccessibilitySettings().catch((e) => toast(String(e), "error"))}>
                  <KeyRound /> Enable screenshot access
                </Button>
              ) : null}
              <Button variant="secondary" size="sm" onClick={() => void testCapture()}>
                <Smartphone /> Test capture
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : null}

      <Text variant="hint" align="center">
        Inkeep for Android · early build
      </Text>
    </div>
  );
}
