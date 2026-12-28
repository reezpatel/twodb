import type { Log } from "@twodb/agent-chat";
import type { SessionInfo } from "@twodb/agent-chat/api";
import { Stack, Text } from "@twodb/blocks";
import type { ReactNode } from "react";
import type { Worker } from "../lib/worker.ts";

export interface Of {
  worker: Worker;
  session: SessionInfo;
}
export interface PanelProps extends Of {
  /** The same that the chat shows. */
  log: Log;
}
/** A tool of a session. Its name is on the tab. */
export const Panel = ({ children }: { children: ReactNode }) => (
  <Stack grow scroll="y" padding="md" gap="md">
    {children}
  </Stack>
);
/** For the title of a `Section`, which is larger for pages. */
export const Small = ({ children }: { children: string }) => <Text as="span" type="heading-6">{children}</Text>;
