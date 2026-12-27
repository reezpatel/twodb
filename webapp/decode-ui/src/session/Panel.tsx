import type { SessionInfo } from "@twodb/agent-chat/api";
import { Stack, Text } from "@twodb/blocks";
import type { ReactNode } from "react";
import type { Worker } from "../lib/worker.ts";

export interface PanelProps {
  worker: Worker;
  session: SessionInfo;
}
/** A tool of a session. The tabs above it only have signs, so its name is here. */
export const Panel = ({ title, children }: { title: string; children: ReactNode }) => (
  <Stack grow scroll="y" padding="md" gap="md">
    <Text as="h2" variant="heading">{title}</Text>
    {children}
  </Stack>
);
