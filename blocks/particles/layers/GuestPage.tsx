import { Download, Link2Off } from "lucide-react";
import { AppShell, AppShellBody, AppShellHeader, AppShellMain, EmptyState, IconButton, SceneView, Spacer, Stack, Text } from "../../src";
import { Toasts } from "../parts/toasts";
import { Dialogs } from "./Dialogs";
import { diagrams } from "./mock";
import { TextDrawer, withTexts } from "./Notes";
import { useColors } from "./show";
import type { ScreenProps } from "./types";

/** What somebody without an account sees: the drawings and their texts. */
export function GuestPage(props: ScreenProps) {
  const { state, item, go } = props;
  const colors = useColors("twodb");
  if (state === "dead")
    return (
      <AppShell>
        <EmptyState size="fill" icon={<Link2Off />} title="This link does not work" description="It has ended, or somebody has removed it. Ask whoever gave it to you." />
      </AppShell>
    );
  return (
    <Toasts>
      <AppShell>
        <AppShellBody>
          <AppShellMain>
            <AppShellHeader bordered size="lg" inset="compact">
              <Text as="h1" variant="heading" truncate>
                Shop platform
              </Text>
              <Spacer />
              <IconButton label="Export" size="lg" onClick={() => go({ dialog: "export" })}>
                <Download />
              </IconButton>
            </AppShellHeader>
            <Stack direction="row" grow fill as="main">
              <SceneView label="Diagrams of Shop platform" {...withTexts(diagrams, props)} {...colors} chosen={item ? { scene: item } : undefined} onChoose={(c) => go({ item: c?.scene ?? null })} />
            </Stack>
          </AppShellMain>
        </AppShellBody>
        <TextDrawer all={diagrams} {...props} />
        <Dialogs {...props} />
      </AppShell>
    </Toasts>
  );
}
