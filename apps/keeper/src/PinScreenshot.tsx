import { useQueryClient } from "@tanstack/react-query";
import { ask } from "@twodb/app-kit/native";
import { Alert, Button, Stack, Text } from "@twodb/blocks";
import { messageOf } from "@twodb/app-kit";
import { Camera } from "lucide-react";
import { useState } from "react";

/** Android consent and MediaProjection live in the private native plugin, never in the web UI. */
export function PinScreenshot() {
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const capture = async () => {
    setBusy(true);
    setError("");
    try {
      const result = await ask<{ ok?: boolean; message?: string }>("plugin:keeper_native|capture_screen");
      // Android owns the consent UI and one-frame capture. The account screen closes while
      // CaptureActivity is in front; returning to Keeper refreshes the saved pin.
      if (result.ok === false) throw new Error(result.message || "Screenshot permission was not granted.");
      await client.invalidateQueries({ predicate: ({ queryKey }) => queryKey[0] === "keeper" });
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Stack gap="sm">
      <Text as="h2" variant="heading">Pin screenshot</Text>
      <Text variant="caption">Android asks which screen or app to share. One frame is captured through MediaProjection and saved as an encrypted attachment. No Accessibility setting is used.</Text>
      {error ? <Alert tone="danger" icon>{error}</Alert> : null}
      <Button loading={busy} onClick={() => void capture()}><Camera /> Pin screenshot</Button>
    </Stack>
  );
}
