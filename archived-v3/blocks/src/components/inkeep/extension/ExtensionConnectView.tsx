import { Alert } from "../../design-elements/atoms/alert/alert";
import { Button } from "../../design-elements/atoms/button/button";
import { Input } from "../../design-elements/atoms/input/input";
import { Text } from "../../ui/text/text";
import type { InkeepExtensionConnectBusy, InkeepExtensionConnectionMode, InkeepExtensionOAuthPreparation } from "./extension-types";

export interface InkeepExtensionConnectViewProps {
  mode: InkeepExtensionConnectionMode;
  base: string;
  apiKey: string;
  /** Presentation-only OAuth preparation state; no PKCE work happens in this view. */
  oauthPreparation: InkeepExtensionOAuthPreparation;
  pendingAuthorization: boolean;
  busy: InkeepExtensionConnectBusy;
  error?: string;
  onModeChange: (mode: InkeepExtensionConnectionMode) => void;
  onBaseChange: (base: string) => void;
  onApiKeyChange: (apiKey: string) => void;
  onSubmit: () => void;
  onFinishConnection: () => void;
  onCancel: () => void;
}

/** Controlled copy of the extension connection form. Integration code owns OAuth, permissions, and validation. */
export function InkeepExtensionConnectView({
  mode,
  base,
  apiKey,
  oauthPreparation,
  pendingAuthorization,
  busy,
  error,
  onModeChange,
  onBaseChange,
  onApiKeyChange,
  onSubmit,
  onFinishConnection,
  onCancel,
}: InkeepExtensionConnectViewProps) {
  const manual = mode === "manual";
  const awaitingPermission = pendingAuthorization && !manual;
  const invalidBase = oauthPreparation === "invalid";

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <Text variant="heading" weight="medium" className="mb-3">
        Connect Inkeep to TwoDB
      </Text>
      <div className="grid gap-1">
        <Text variant="caption">Console URL</Text>
        <Input
          type="url"
          required
          appearance="filled"
          span="full"
          disabled={pendingAuthorization}
          aria-invalid={invalidBase || undefined}
          placeholder="https://console.example.com"
          value={base}
          onChange={(event) => onBaseChange(event.target.value)}
        />
      </div>
      {manual ? (
        <div className="mt-3 grid gap-1">
          <Text variant="caption">Workspace API key</Text>
          <Input
            required
            type="password"
            autoComplete="off"
            appearance="filled"
            span="full"
            aria-describedby="inkeep-api-key-hint"
            value={apiKey}
            onChange={(event) => onApiKeyChange(event.target.value)}
          />
          <Text id="inkeep-api-key-hint" variant="hint" weight="light" className="pt-2">
            Create an Inkeep-restricted key in Console Settings → API keys.
          </Text>
        </div>
      ) : null}
      {error ? <Alert tone="danger">{error}</Alert> : null}
      {awaitingPermission ? <Alert tone="info">Console authorization succeeded. Finish connecting to your saved workspace and run initial sync.</Alert> : null}
      {awaitingPermission ? (
        <>
          <Button type="button" onClick={onFinishConnection} loading={busy === "permission"}>
            Finish connection
          </Button>
          <Button type="button" variant="ghost" onClick={onCancel}>
            Cancel sign-in
          </Button>
        </>
      ) : (
        <Button
          type="submit"
          variant="primary"
          className="mt-3"
          loading={busy !== null}
          disabled={!manual && (oauthPreparation === "preparing" || invalidBase)}
        >
          {manual ? "Validate and connect" : "Continue to Console"}
        </Button>
      )}
      {!awaitingPermission ? (
        <div className="-mt-1 flex justify-end">
          <Button type="button" variant="ghost" size="xs" disabled={busy !== null} onClick={() => onModeChange(manual ? "oauth" : "manual")}>
            {manual ? "Use Console sign-in instead" : "Use API key instead"}
          </Button>
        </div>
      ) : null}
    </form>
  );
}
