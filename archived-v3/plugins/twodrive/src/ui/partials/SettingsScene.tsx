import { useState } from "react";
import { Plus } from "lucide-react";
import {
  Alert,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  DriveAccessKeysCard,
  DriveBackendCard,
  DriveConsoleStorageDialog,
  DriveDefaultStorageCard,
  DriveOverridesCard,
  Page,
  PageHeader,
  Text,
  type DriveBackend,
  type DriveStorage,
} from "@twodb/blocks";
import { useDrive } from "../hooks/useDrive";
import { useAccessKeys, useAppOverrides, useBackends, useStorages } from "../hooks/useSettings";

function ActiveStorageKeys({ storageId, storageName }: { storageId: string; storageName: string }) {
  const { keys, loading, create, remove } = useAccessKeys(storageId);
  return (
    <DriveAccessKeysCard
      storageName={storageName}
      endpointHint={`/apps/twodrive/s3/${storageId}/…`}
      keys={keys}
      loading={loading}
      onCreate={async (label) => {
        const k = await create(label);
        return { accessKeyId: k.accessKeyId, secretAccessKey: k.secretAccessKey };
      }}
      onRevoke={(id) => void remove(id)}
    />
  );
}

export function SettingsScene() {
  const { backends, storages, activeStorage, treeError } = useDrive();
  const backendsApi = useBackends();
  const storagesApi = useStorages();
  const { overrides, setOverride } = useAppOverrides();
  const [storageDialog, setStorageDialog] = useState(false);

  const toBlocksStorage = (s: (typeof storages)[number]): DriveStorage => ({
    id: s.id,
    name: s.name,
    isDefault: s.isDefault,
    used: s.usage.used,
    files: s.usage.files,
    folders: s.usage.folders,
  });
  const blocksStorages = storages.map(toBlocksStorage);
  const defaultStorage = blocksStorages.find((s) => s.isDefault) ?? null;
  const consoleBackends = backends.filter((backend) => backend.type === "s3" && backend.config.provider === "console");
  const legacyBackends = backends.filter((backend) => !consoleBackends.includes(backend));
  const toCard = (b: (typeof backends)[number]): DriveBackend => ({
    id: b.id,
    name: b.name,
    type: b.type,
    enabled: b.enabled,
    summary: b.type === "s3" ? `${String(b.config.bucket ?? "")} · ${String(b.config.endpoint ?? "")} (legacy)` : String(b.config.rootPath ?? ""),
    storages: storages.filter((s) => s.backendId === b.id).map(toBlocksStorage),
  });

  return (
    <Page>
      <PageHeader
        title="Storage settings"
        description="Your Console provides storage automatically. Virtual storages are separate browsable drives inside it."
        actions={
          <Button size="sm" onClick={() => setStorageDialog(true)}>
            <Plus /> Virtual storage
          </Button>
        }
      />
      {treeError ? (
        <Alert tone="danger" className="mb-4">
          {treeError}
        </Alert>
      ) : null}

      <Card className="mb-4">
        <CardHeader>
          <CardTitle>Console-managed storage</CardTitle>
          <CardDescription>
            The Console provides the S3 bucket and credentials for this workspace. No bucket setup is needed; all your files remain in your workspace.
          </CardDescription>
        </CardHeader>
        <CardContent className="text-sm text-ink-muted">Default storage is provisioned automatically and ready for app files.</CardContent>
      </Card>
      <DriveDefaultStorageCard storages={blocksStorages} defaultStorage={defaultStorage} onChange={(id) => void storagesApi.setDefault(id)} />
      <DriveOverridesCard overrides={overrides} storages={blocksStorages} onSet={(appId, id) => void setOverride(appId, id)} />

      {legacyBackends.length ? (
        <>
          <Text as="h3" variant="subheading" className="mb-2">
            Existing storage
          </Text>
          <div className="mb-6 grid grid-cols-[repeat(auto-fill,minmax(320px,1fr))] gap-3">
            {legacyBackends.map(toCard).map((backend) => (
              <DriveBackendCard
                key={backend.id}
                backend={backend}
                onTest={() => void backendsApi.test(backend.id).then((r) => window.alert(r.ok ? "Backend reachable" : `Failed: ${r.error}`))}
                onRemove={() => {
                  if (window.confirm(`Delete backend "${backend.name}"? Files on the backend are not deleted.`)) void backendsApi.remove(backend.id);
                }}
                onRemoveStorage={(s) => {
                  const hard = window.confirm(
                    `"${s.name}" registration will be removed.\n\nOK = also delete its FILES from the backend permanently.\nCancel = keep the bytes (registration + tracking only).`,
                  );
                  void storagesApi.remove(s.id, hard);
                }}
              />
            ))}
          </div>
        </>
      ) : null}

      {activeStorage ? <ActiveStorageKeys storageId={activeStorage.id} storageName={activeStorage.name} /> : null}
      <DriveConsoleStorageDialog
        open={storageDialog}
        onOpenChange={setStorageDialog}
        busy={storagesApi.busy}
        error={storagesApi.error}
        onSubmit={(name) => storagesApi.create({ name })}
      />
    </Page>
  );
}
