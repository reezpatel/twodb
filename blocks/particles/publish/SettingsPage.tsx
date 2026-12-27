import { AlertTriangle, ArrowRight, Pause, Play, Save, Trash2 } from "lucide-react";
import { useState } from "react";
import { Alert, Button, Card, CardContent, Fact, Facts, Field, FormDialog, Input, PageHeader, Section, Select, Stack, Switch, Text } from "../../src";
import { open } from "../particle";
import { ConfirmDialog } from "../../elements/confirm-dialog";
import { useMockCall } from "../parts/loaded";
import { useToast } from "../parts/toasts";
import { spaces } from "./mock";
import { LoadingScreen, StateBadge } from "./show";
import type { ScreenProps } from "./types";

export function SettingsPage({ state, dialog, onDialog }: ScreenProps) {
  const [name, setName] = useState("Acme Studio");
  const [keep, setKeep] = useState(false);
  const [move, setMove] = useState("studio");
  const [typed, setTyped] = useState("");
  const toast = useToast();
  const done = useMockCall(() => { toast("This is a mock, so no setting was changed.", "info"); onDialog(null); });
  if (state === "loading") return <LoadingScreen />;
  const disabled = state === "disabled";
  return <>
    <PageHeader title="Settings" description="Identity, retention, and lifecycle for this website." badges={<StateBadge state={disabled ? "disabled" : "active"} />} />
    {state === "error" ? <Alert tone="danger" icon title="Settings could not be saved">The existing configuration remains in place. Try again after reloading.</Alert> : null}
    <Stack gap="xl">
      <Section title="Website"><Card><CardContent><GridForm><Field label="Display name" hint="Only shown inside TwoDB. Your public address does not change."><Input value={name} onChange={(event) => setName(event.target.value)} /></Field><Field label="Space"><Select value="studio" disabled options={[{ value: "studio", label: "Studio · current space" }]} /></Field><Field label="Built-in address"><Input readOnly value="acme-studio.sites.twodb.io" font="mono" /></Field><Stack direction="row" align="end"><Button variant="secondary" onClick={done.run} loading={done.busy}><Save /> Save name</Button></Stack></GridForm></CardContent></Card></Section>
      <Section title="Release retention" description="Keep useful history without storing every deployment forever."><Card><CardContent><Stack gap="lg"><Stack direction="row" justify="between" gap="lg" wrap><Stack gap="xs" grow="wide"><Text type="body-bold">Keep unused releases</Text><Text type="body-muted">Keep every release even when no channel uses it. Otherwise, old releases become eligible for cleanup after 30 days.</Text></Stack><Switch aria-label="Keep unused releases" checked={keep} onCheckedChange={setKeep} /></Stack><Alert tone="neutral" icon>Releases on a channel are always retained. Cleaning an unused release never interrupts a public address.</Alert><Stack direction="row" justify="end"><Button variant="secondary" onClick={done.run} loading={done.busy}>Save retention</Button></Stack></Stack></CardContent></Card></Section>
      <Section title="Move or pause"><Card><CardContent><Stack gap="lg"><Stack direction="row" justify="between" gap="md" wrap align="center"><Stack gap="xs" grow="wide"><Text type="body-bold">Move to another space</Text><Text type="caption">Members of the destination space will manage this website. The public address stays the same.</Text></Stack><Button variant="secondary" onClick={() => onDialog("move")}>Move website <ArrowRight /></Button></Stack><span aria-hidden className="h-px bg-outline" /><Stack direction="row" justify="between" gap="md" wrap align="center"><Stack gap="xs" grow="wide"><Text type="body-bold">{disabled ? "Resume this website" : "Pause this website"}</Text><Text type="caption">{disabled ? "Restore all public channels with the releases they already serve." : "Temporarily stop every public address. Releases, settings, and domains stay here."}</Text></Stack><Button variant={disabled ? "primary" : "secondary"} onClick={() => onDialog("pause")}>{disabled ? <Play /> : <Pause />}{disabled ? "Resume website" : "Pause website"}</Button></Stack></Stack></CardContent></Card></Section>
      <Section title="Site details"><Facts label="Site details"><Fact name="Site ID" font="mono">site_acme_92f18c</Fact><Fact name="Created">12 November 2025 by Maya Chen</Fact><Fact name="Releases">24 numbered releases</Fact><Fact name="Serving">Release #24 on Live</Fact></Facts></Section>
      <Section title="Delete website"><Card className="border-destructive/40"><CardContent><Stack direction="row" justify="between" gap="md" wrap align="center"><Stack gap="xs" grow="wide"><Text type="body-bold" className="typ-danger">Delete Acme Studio</Text><Text type="caption">Remove every address, release, preview, and stored file. This cannot be undone.</Text></Stack><Button variant="outlineDanger" onClick={() => onDialog("delete")}><Trash2 /> Delete website</Button></Stack></CardContent></Card></Section>
    </Stack>
    {dialog === "move" ? <FormDialog open onOpenChange={(open) => !open && onDialog(null)} title="Move Acme Studio" description="The website belongs to exactly one space before and after the move." submitLabel="Move website" onSubmit={done.run} busy={done.busy}><Field label="Destination space"><Select value={move} onValueChange={setMove} options={spaces.map((space) => ({ value: space.id, label: space.name }))} /></Field><Alert tone="warning" icon>Your interactive authorization will be required in the real app.</Alert></FormDialog> : null}
    {dialog === "pause" ? <ConfirmDialog open onOpenChange={(open) => !open && onDialog(null)} title={disabled ? "Resume Acme Studio?" : "Pause Acme Studio?"} description={disabled ? "All existing channel pointers and custom domains can serve again." : "Every built-in address, preview, and custom domain will stop serving until you resume. Nothing is deleted."} confirmLabel={disabled ? "Resume website" : "Pause website"} onConfirm={done.run} busy={done.busy} /> : null}
    {dialog === "delete" ? <FormDialog open onOpenChange={(open) => !open && onDialog(null)} title="Delete Acme Studio?" description="This permanently removes the website and all of its releases. Type the website name to confirm." submitLabel="Delete permanently" submitVariant="danger" submitDisabled={typed !== "Acme Studio"} onSubmit={() => { toast("Mock only. Acme Studio was not deleted.", "info"); open("/publish"); }}><Field label="Website name"><Input autoFocus value={typed} onChange={(event) => setTyped(event.target.value)} placeholder="Acme Studio" autoComplete="off" /></Field><Alert tone="danger" icon={<AlertTriangle />}>24 releases, 3 previews, 3 custom domains, and 384.2 MB of stored content will be removed.</Alert></FormDialog> : null}
  </>;
}

function GridForm({ children }: { children: React.ReactNode }) { return <div className="grid grid-cols-1 items-end gap-4 sm:grid-cols-2">{children}</div>; }
