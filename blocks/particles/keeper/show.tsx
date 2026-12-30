import { AlertCircle, Inbox, LoaderCircle, RotateCcw } from "lucide-react";
import type { ReactNode } from "react";
import { Alert, Button, Card, CardContent, EmptyState, Grid, KeeperPinCard, Stack, Text } from "../../src";

export function LibraryError({ retry }: { retry?: () => void }) {
  return <EmptyState icon={<AlertCircle />} title="Keeper could not be loaded" description="Your saved links are unchanged. Try loading this screen again." action={<Button onClick={retry}><RotateCcw /> Try again</Button>} />;
}
export function Loading({ label = "Loading your library" }: { label?: string }) {
  return <Stack gap="lg" role="status"><Stack direction="row" align="center" gap="sm"><LoaderCircle className="animate-spin" /><Text variant="muted">{label}…</Text></Stack><Card><CardContent><div className="grid gap-4"><div className="h-5 w-1/3 rounded bg-stone" /><div className="h-4 w-2/3 rounded bg-stone" /><div className="h-24 rounded bg-stone" /></div></CardContent></Card></Stack>;
}
export function Empty({ title, text, action }: { title: string; text: string; action?: ReactNode }) {
  return <EmptyState icon={<Inbox />} title={title} description={text} action={action} />;
}
export function StateNotice({ state }: { state: string | null }) {
  if (state === "error") return <Alert tone="danger" icon title="This change was not saved">The preview shows the last saved version. Retry without losing your edits.</Alert>;
  if (state === "offline") return <Alert tone="warning" icon title="The hub is unavailable">Keeper web is online only. Your library is unchanged; reconnect before editing.</Alert>;
  if (state === "permission") return <Alert tone="warning" icon title="You no longer have access">This private board is visible only to its owner. Ask the owner to add you again.</Alert>;
  return null;
}
export function LinkList({ pins, onOpen }: { pins: import("./types").Pin[]; onOpen: (id: string) => void }) {
  return <Grid data-slot="keeper-pin-grid" columns="cards" gap="lg" as="ul" aria-label="Board pins">{pins.map((pin) => {
    const image = pin.attachments?.find((file) => file.kind.startsWith("image/"));
    return <KeeperPinCard key={pin.id} title={pin.title} description={pin.note} addedAt={`Added ${pin.created.toLowerCase()}`} previewUrl={pin.previewUrl} previewAlt={image?.name ?? ""} faviconUrl={pin.faviconUrl} note={pin.kind === "note"} onOpen={() => onOpen(pin.id)} />;
  })}</Grid>;
}
