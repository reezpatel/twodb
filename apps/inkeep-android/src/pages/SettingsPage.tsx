import { useEffect, useState } from "react";
import { Badge, Button, Card, CardContent, PageToolbar } from "@twodb/blocks";
import { Camera, KeyRound, LogOut, Smartphone } from "lucide-react";
import { BackButton } from "../partials/BackButton";
import { useApp } from "../state/AppProvider";
import { useBoards } from "../hooks/useInkeep";
import { api } from "../lib/client";
import { nativeStatus, openAccessibilitySettings, startCapture, type NativeStatus } from "../lib/native";
import type { Settings } from "../lib/types";
import { outboxStatus, type OutboxStatus } from "../lib/outbox";
import { PendingUploadsCard } from "../partials/PendingUploadsCard";

export function SettingsPage() {
  const { session, signOut, toast, back, canGoBack } = useApp();
  const { boards } = useBoards();
  const [settings, setSettings] = useState<Settings | null>(null);
  const [status, setStatus] = useState<NativeStatus | null>(null);
  const { outbox } = useApp();

  useEffect(() => {
    api.getSettings().then(setSettings).catch(() => undefined);
    nativeStatus().then(setStatus).catch(() => setStatus(null));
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
    <div className="flex h-full flex-col">
      <PageToolbar title="Settings" leading={canGoBack ? <BackButton onClick={back} /> : undefined} />
      <div className="flex flex-1 flex-col gap-4 overflow-y-auto px-4 pb-24">
        <Card>
          <CardContent className="flex flex-col gap-3 p-4">
            <div className="flex items-center gap-3">
              <div className="flex size-10 shrink-0 items-center justify-center rounded-full bg-ink text-sm font-semibold text-paper">{(session?.userName ?? "?").slice(0, 1).toUpperCase()}</div>
              <div className="min-w-0">
                <div className="truncate text-sm font-medium text-ink">{session?.userName}</div>
                <div className="truncate text-xs text-ink-muted">
                  {session?.workspaceName} · {session?.base.replace(/^https?:\/\//, "")}
                </div>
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
            <div className="text-sm font-medium text-ink">Default board</div>
            <p className="text-xs text-ink-muted">Where shared links and Snap Key screenshots land.</p>
            <div className="flex flex-col gap-1.5">
              {(boards ?? []).map((b) => (
                <label key={b.id} className="flex cursor-pointer items-center gap-3 rounded-md border border-outline p-2.5 text-sm has-[input:checked]:border-ink">
                  <input type="radio" name="defaultBoard" className="accent-ink" checked={settings?.defaultBoardId === b.id} onChange={() => void setDefault(b.id)} />
                  <span className="flex-1 truncate text-ink">{b.name}</span>
                  <Badge tone="neutral">{b.pinCount}</Badge>
                </label>
              ))}
              {boards && boards.length === 0 ? <p className="text-xs text-ink-muted">Create a board first (Boards → New).</p> : null}
            </div>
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
              <div className="flex items-center gap-2 text-sm font-medium text-ink">
                <Camera className="size-4" /> Snap Key capture
              </div>
              <div>
                <Badge tone={status.accessibilityEnabled ? "success" : "warning"}>{status.accessibilityEnabled ? "Screenshot access on" : "Screenshot access off"}</Badge>
              </div>
              <p className="text-xs leading-relaxed text-ink-muted">
                Inkeep needs the accessibility service to capture the screen silently when your Snap Key triggers it — no system flash, nothing saved to your gallery. In SnapKeyMap, map a gesture to{" "}
                <strong>App shortcut → Inkeep → Pin screenshot</strong> (or <strong>Open a link</strong> with <code>inkeep://capture</code>).
              </p>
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

        <p className="text-center text-xs text-ink-muted">Inkeep for Android · early build</p>
      </div>
    </div>
  );
}

