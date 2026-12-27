import { ArrowLeft, X } from "lucide-react";
import type { ReactNode } from "react";
import { IconButton } from "./icon-button";
import { Stack } from "./layout";
import { AppShellHeader, TitleButton } from "./shell";
import { Spacer } from "./split-view";
import { Text } from "./text";
import { useLargeViewport } from "./use-large-viewport";

/** The line above one of the `Panes`. Without `onBack`, there is no way back, also on a phone. */
export function PaneHead({ title, level = 2, media, about, onBack, onClose, onTitle, children }: { title: string; level?: 1 | 2; media?: ReactNode; about?: ReactNode; /** On a phone only. */ onBack?: () => void; /** In a wide window only, for something beside the chat. */ onClose?: () => void; onTitle?: { label: string; run: () => void }; children?: ReactNode }) {
  const large = useLargeViewport();
  const text = (
    <Stack grow>
      <Text as={level === 1 ? "h1" : "h2"} variant="heading" truncate>{title}</Text>
      {about ? <Text as="div" variant="caption" weight="normal" truncate>{about}</Text> : null}
    </Stack>
  );
  return (
    <AppShellHeader bordered size="xl" inset="compact">
      {!large && onBack ? (
        <IconButton label="Back" size="lg" onClick={onBack}>
          <ArrowLeft />
        </IconButton>
      ) : null}
      {onTitle ? (
        <TitleButton label={onTitle.label} onClick={onTitle.run}>
          {media}
          {text}
        </TitleButton>
      ) : (
        <>
          {media}
          {text}
          <Spacer />
        </>
      )}
      {children}
      {large && onClose ? (
        <IconButton label="Close" size="lg" onClick={onClose}>
          <X />
        </IconButton>
      ) : null}
    </AppShellHeader>
  );
}
