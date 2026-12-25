import { Alert, Button, Card, Page, PageHeader, Stack, Text } from "@twodb/blocks";
import { Cloud, Database, Images, Keyboard, ShieldCheck } from "lucide-react";
import { useUnpack } from "../context.tsx";
import { useOnline } from "../hooks.ts";

export function SettingsPage() {
  const { me } = useUnpack();
  const online = useOnline();
  return (
    <Page width="narrow" padding="lg" className="mx-auto">
      <PageHeader title="Unpack settings & help" description={me.workspace_name} />
      <Stack gap="md">
        <Alert tone={online ? "success" : "warning"} icon title={online ? "Connected for online inventory work" : "You appear to be offline"}>{online ? "Reads and writes use this workspace’s checked TwoDB connection." : "Reconnect before saving. The web app has no offline outbox."}</Alert>
        <Card className="p-5"><Stack gap="md">
          <Info icon={<Database />} title="One shared workspace inventory">Every workspace member can see and edit the same items, locations and quantities. Unpack does not use spaces.</Info>
          <Info icon={<Cloud />} title="Online by design">Inventory rows and photos are never stored in localStorage, IndexedDB, a service worker or a browser database. Only ordinary in-memory page state and temporary image URLs are used.</Info>
          <Info icon={<Images />} title="Photos">Choose several JPEG, PNG or WebP images. Safe browser resizing removes source metadata where supported. Small versions appear in lists; the gallery uses large versions; downloading the original is always explicit.</Info>
          <Info icon={<ShieldCheck />} title="Codes are inert">Barcode and QR contents are selectable text. URL, Wi-Fi and telephone values are never opened automatically and no external product lookup is contacted.</Info>
          <Info icon={<Keyboard />} title="Keyboard">Press / or Ctrl/Cmd+K to focus item search. Quantity, photo order, tree expansion and all dialogs have keyboard-accessible controls.</Info>
        </Stack></Card>
        <Text variant="muted">Need durable offline capture or camera scanning? Use Unpack for Android. The web app deliberately keeps pending uploads only for the current page.</Text>
        <Button variant="secondary" onClick={() => location.assign(`/w/${me.workspace}`)}>Back to workspace</Button>
      </Stack>
    </Page>
  );
}

function Info({ icon, title, children }: { icon: React.ReactNode; title: string; children: React.ReactNode }) {
  return <div className="flex gap-3"><span className="mt-0.5 text-ink-muted [&_svg]:size-5">{icon}</span><div><h2 className="text-sm font-semibold text-ink">{title}</h2><p className="mt-1 text-sm leading-6 text-ink-muted">{children}</p></div></div>;
}
