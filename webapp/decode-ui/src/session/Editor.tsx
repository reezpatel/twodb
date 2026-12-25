import { codeOf, messageOf } from "@twodb/app-kit";
import { Alert, Button, Meter, Spacer, Stack, Text, Toolbar, WebFrame } from "@twodb/blocks";
import { ExternalLink } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useDecode } from "../parts/context.tsx";
import type { PanelProps } from "./SessionPage.tsx";

const mb = (n: number) => Math.round(n / 1e6);
const EVERY = 700;

/** code-server of the worker, with the folder of the session. */
export function EditorPanel({ worker, session }: PanelProps) {
  const { host } = useDecode();
  const [address, setAddress] = useState<string>();
  const [error, setError] = useState<string>();
  const [install, setInstall] = useState<{ got: number; size: number }>();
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
    const go = async () => {
      try {
        // The first time, the worker has to get it.
        for (;;) {
          const now = await worker.call("worker.editor.prepare", {});
          if (!here) return;
          setInstall(now.ready ? undefined : now);
          if (now.ready) break;
          await new Promise((r) => setTimeout(r, EVERY));
          if (!here) return;
        }
      } catch (e) {
        // An older worker, which has one or not.
        if (codeOf(e) !== "method_not_found") throw e;
      }
      const a = await open();
      if (here) setAddress(a);
    };
    go().catch((e) => here && (setInstall(undefined), setError(messageOf(e))));
    return () => void (here = false);
  }, [worker, open, again]);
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
        {install ? (
          <Meter
            label="Installing the editor"
            part={install.got / install.size}
            value={install.got < install.size ? `${mb(install.got)} of ${mb(install.size)} MB` : "Unpacking…"}
            hint={`Only this once on ${worker.place.name}.`}
          />
        ) : (
          <Text variant="muted">Starting the editor…</Text>
        )}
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
