import { Ellipsis, PanelRight, X } from "lucide-react";
import {
  AppShellBody, AppShellMain, Drawer, DropdownMenu, DropdownMenuContent, DropdownMenuTrigger, EmptyState, IconButton, PlanSteps, Progress, SidePanel, SidePanelHeader, Stack, Tabs, Text, useLargeViewport,
} from "../../src";
import { Chat } from "./Chat";
import type { ScreenProps } from "./index";
import { logs, plan, sessions } from "./mock";
import { partsOf } from "./panels";
import { SessionDialog, SessionMenu } from "./session-menu";
import { StatusChip } from "./show";
import type { Session } from "./types";

/** For the header of the app. */
export function SessionActions({ of: s, panel, go }: ScreenProps & { of: Session }) {
  const large = useLargeViewport();
  // The plan has a drawer of its own in the same place.
  const tools = !!panel && panel !== "plan";
  return (
    <>
      {large ? <StatusChip of={s} /> : null}
      <IconButton label={tools ? "Hide the tools" : "Show the tools"} aria-expanded={tools} size={large ? "md" : "lg"} onClick={() => go({ panel: tools ? "none" : "changes", item: null })}>
        <PanelRight />
      </IconButton>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton label="More" size={large ? "md" : "lg"}>
            <Ellipsis />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <SessionMenu of={s} onDialog={(dialog) => go({ dialog })} />
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}

/** The chat, and at the right the tools for its folder. */
export function SessionPage({ id, ...props }: ScreenProps & { id: string }) {
  const s = sessions.find((s) => s.id === id);
  if (!s) return <EmptyState size="fill" title="This session does not exist any more" action={<a href="#/decode">Start a new one</a>} />;
  return <One of={s} {...props} />;
}
function One({ of: s, ...props }: ScreenProps & { of: Session }) {
  const { panel, dialog, go } = props;
  const parts = partsOf(s);
  const part = parts.find((p) => p.id === panel);
  const large = useLargeViewport();
  const close = () => go({ dialog: null });
  return (
    <AppShellBody>
      <Stack direction="row" grow fill inert={!large && !!part}>
        <Chat of={s} {...props} />
      </Stack>
      {/* On a phone it is over the chat, with all of the width. */}
      <SidePanel variant="fixed" mode={large ? "push" : "overlay"} open={!!part} onOpenChange={() => go({ panel: "none" })} defaultWidth={Math.min(520, Math.max(380, Math.round(window.innerWidth * 0.36)))} minWidth={380} maxWidth={760} maxOverlayWidth={window.innerWidth} aria-label="Tools" resizeLabel="Resize the tools">
        {part ? (
          // Gives it the colour of the drawer.
          <AppShellMain>
            <SidePanelHeader>
              <Tabs
                label="Tools"
                value={part.id}
                onValueChange={(id) => go({ panel: id, item: null })}
                items={parts.map((p) => ({
                  value: p.id,
                  label: (
                    <Stack title={p.name}>
                      {p.icon}
                      <span className="sr-only">{p.name}</span>
                    </Stack>
                  ),
                }))}
              />
              <IconButton label="Hide the tools" onClick={() => go({ panel: "none" })}>
                <X />
              </IconButton>
            </SidePanelHeader>
            <part.View key={part.id} of={s} {...props} />
          </AppShellMain>
        ) : null}
      </SidePanel>
      {/* It pushes the chat aside, and floats over it where there is no room. */}
      {logs[s.id]?.some((e) => e.type === "plan") ? (
        <Drawer mode={large ? "push" : "overlay"} size={340} title="Plan" open={panel === "plan"} onOpenChange={(on) => go({ panel: on ? "plan" : null })}>
          <Plan />
        </Drawer>
      ) : null}
      <SessionDialog of={s} dialog={dialog} onClose={close} />
    </AppShellBody>
  );
}

function Plan() {
  const done = plan.filter((p) => p.state === "completed").length;
  const text = `${done} of ${plan.length} done`;
  return (
    <Stack gap="md">
      <Text variant="caption">{text}</Text>
      <Progress label={text} value={(done / plan.length) * 100} />
      <PlanSteps steps={plan} />
    </Stack>
  );
}
