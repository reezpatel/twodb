import { Button, FormDialog, Text } from "@twodb/blocks";
import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { ApiError, auth, messageOf, setConfirm } from "../api/client.ts";
import { usePasskey } from "../api/passkeys.ts";

/** Risky changes are only possible for some minutes after signing in. This signs in again. */
export function ConfirmItIsYou({ user }: { user: string }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const waiting = useRef<{ done: () => void; cancel: (e: Error) => void } | null>(null);
  const navigate = useNavigate();
  const { pathname } = useLocation();

  useEffect(() => {
    setConfirm(
      () =>
        new Promise((done, cancel) => {
          waiting.current?.cancel(cancelled());
          waiting.current = { done, cancel };
          setError(undefined);
          setOpen(true);
        }),
    );
    return () => setConfirm(undefined);
  }, []);

  const close = () => {
    waiting.current?.cancel(cancelled());
    waiting.current = null;
    setOpen(false);
  };
  const go = async () => {
    setBusy(true);
    setError(undefined);
    try {
      await auth("begin", {});
      await usePasskey();
      // Another passkey would silently sign in somebody else.
      if ((await auth("state")).user?.id !== user) throw new ApiError("other_user", "This passkey belongs to another account.");
      await auth("enter", {});
      waiting.current?.done();
      waiting.current = null;
      setOpen(false);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <FormDialog
      open={open}
      onOpenChange={close}
      title="Is it you?"
      submitLabel="Use a passkey"
      onSubmit={go}
      busy={busy}
      error={error}
      footerStart={
        <Button type="button" variant="quiet" onClick={() => navigate("/sign-in?back=" + encodeURIComponent(pathname))}>
          Another way
        </Button>
      }
    >
      <Text variant="muted">You signed in a while ago. Please confirm this change.</Text>
    </FormDialog>
  );
}
const cancelled = () => new ApiError("cancelled", "This was not confirmed.");
