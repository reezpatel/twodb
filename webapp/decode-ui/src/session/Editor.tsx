import { messageOf } from "@twodb/app-kit";
import { Alert, Button, Spacer, Stack, Text, Toolbar, WebFrame } from "@twodb/blocks";
import { ExternalLink } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useDecode } from "../parts/context.tsx";
import type { PanelProps } from "./SessionPage.tsx";

/** code-server of the worker, with the folder of the session. */
export function EditorPanel({ worker, session }: PanelProps) {
  const { host } = useDecode();
  const [address, setAddress] = useState<string>();
  const [error, setError] = useState<string>();
  const { id } = worker.place;
  const { folder } = session;
  const open = useCallback(
    () => host.openEditor?.(id, folder) ?? Promise.reject(new Error("There is no editor here.")),
    [host, id, folder],
  );
  const [again, setAgain] = useState(0);
  useEffect(() => {
    let here = true;
    setError(undefined);
    open().then(
      (a) => here && setAddress(a),
      (e) => here && setError(messageOf(e)),
    );
    return () => void (here = false);
  }, [open, again]);
  if (error)
    return (
      <Stack grow padding="md">
        <Alert tone="warning" title="The editor cannot be opened" action={{ label: "Try again", onClick: () => setAgain((n) => n + 1) }}>
          {error}
        </Alert>
      </Stack>
    );
  if (!address)
    return (
      <Stack grow padding="md">
        <Text variant="muted">Starting the editor…</Text>
      </Stack>
    );
  return (
    <>
      <Toolbar label="Editor">
        <Text variant="mono" truncate>{folder}</Text>
        <Spacer />
        <Button variant="secondary" size="sm" onClick={() => void open().then((a) => host.openPage(a), (e) => setError(messageOf(e)))}>
          <ExternalLink /> In the browser
        </Button>
      </Toolbar>
      <WebFrame title={`Editor for ${folder}`} src={address} />
    </>
  );
}
