import { useState } from "react";
import { Plus } from "lucide-react";
import {
  Alert,
  Button,
  DriveAccessKeysCard,
  DriveBackendCard,
  DriveBackendDialog,
  DriveDefaultStorageCard,
  DriveOverridesCard,
  DriveStorageDialog,
  Grid,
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
  const [backendDialog, setBackendDialog] = useState(false);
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
  const cards: DriveBackend[] = backends.map((b) => ({
    id: b.id,
    name: b.name,
    type: b.type,
    enabled: b.enabled,
    summary: b.type === "s3" ? `${String(b.config.bucket ?? "")} · ${String(b.config.endpoint ?? "")}` : String(b.config.rootPath ?? ""),
    storages: storages.filter((s) => s.backendId === b.id).map(toBlocksStorage),
  }));

  return (
    <Page>
      <PageHeader
        title="Storage settings"
        description="Backends hold bytes; virtual storages are the browsable drives carved out of them."
        actions={
          <>
            <Button variant="secondary" size="sm" disabled={backends.length === 0} onClick={() => setStorageDialog(true)}>
              <Plus /> Virtual storage
            </Button>
            <Button size="sm" onClick={() => setBackendDialog(true)}>
              <Plus /> Backend
            </Button>
          </>
        }
      />
      {treeError ? <Alert tone="danger" className="mb-4">{treeError}</Alert> : null}

      <DriveDefaultStorageCard storages={blocksStorages} defaultStorage={defaultStorage} onChange={(id) => void storagesApi.setDefault(id)} />
      <DriveOverridesCard overrides={overrides} storages={blocksStorages} onSet={(appId, id) => void setOverride(appId, id)} />

      <Text as="h3" variant="subheading" className="mb-2">
        Backends
      </Text>
      <Grid columns="auto-lg" className="mb-6">
        {cards.map((backend) => (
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
        {backends.length === 0 ? <Text variant="caption">No backends — add an S3 bucket or a local path to start.</Text> : null}
      </Grid>

      {activeStorage ? <ActiveStorageKeys storageId={activeStorage.id} storageName={activeStorage.name} /> : null}

      <DriveBackendDialog
        open={backendDialog}
        onOpenChange={setBackendDialog}
        busy={backendsApi.busy}
        error={backendsApi.error}
        onSubmit={(v) =>
          backendsApi.create({
            name: v.name.trim().toLowerCase(),
            type: v.type,
            config:
              v.type === "s3"
                ? { endpoint: v.endpoint, region: v.region, bucket: v.bucket, accessKeyId: v.accessKeyId, secretAccessKey: v.secretAccessKey, forcePathStyle: v.forcePathStyle }
                : { rootPath: v.rootPath },
          })
        }
      />
      <DriveStorageDialog
        open={storageDialog}
        onOpenChange={setStorageDialog}
        backends={backends}
        busy={storagesApi.busy}
        error={storagesApi.error}
        onSubmit={(v) => storagesApi.create(v)}
      />
    </Page>
  );
}
