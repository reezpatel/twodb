import * as React from "react";
import { Database, HardDrive, KeyRound, Loader2, Plus, Star, Trash2 } from "lucide-react";
import { formatFileSize } from "../../lib/format";
import { Alert } from "../ui/alert/alert";
import { Button } from "../ui/button/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../ui/card/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "../ui/dialog/dialog";
import { Field } from "../ui/field/field";
import { Input } from "../ui/form/input";
import { Label } from "../ui/form/label";
import { Switch } from "../ui/form/switch";
import { IconButton } from "../ui/icon-button/icon-button";
import { SegmentedControl } from "../ui/segmented-control/segmented-control";
import { Select } from "../ui/select/select";
import type { DriveBackend, DriveBackendType, DriveStorage } from "./drive-types";

/* ---------- Backend card ---------- */

export interface DriveBackendCardProps {
  backend: DriveBackend;
  onTest: () => void;
  onRemove: () => void;
  onRemoveStorage: (storage: DriveStorage) => void;
}

function DriveBackendCard({ backend, onTest, onRemove, onRemoveStorage }: DriveBackendCardProps) {
  const n = backend.storages.length;
  return (
    <Card data-slot="drive-backend-card">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          {backend.type === "s3" ? <Database className="size-[15px] text-ion" /> : <HardDrive className="size-[15px] text-info" />}
          {backend.name}
          <span className="ml-auto text-[11px] font-normal text-ink-muted">{backend.type}</span>
        </CardTitle>
        <CardDescription>
          {backend.summary ? `${backend.summary} · ` : ""}
          {n} virtual storage{n === 1 ? "" : "s"}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        {backend.storages.map((s) => (
          <div key={s.id} className="flex items-center gap-2 rounded-lg border border-outline p-2 text-sm">
            {s.isDefault ? <Star className="size-3 shrink-0 fill-warning text-warning" /> : null}
            <span className="min-w-0 flex-1 truncate">{s.name}</span>
            <span className="text-[11px] text-ink-muted">{formatFileSize(s.used)}</span>
            <IconButton label="Delete virtual storage" variant="danger" size="sm" onClick={() => onRemoveStorage(s)}>
              <Trash2 />
            </IconButton>
          </div>
        ))}
        <div className="mt-1 flex gap-2">
          <Button variant="secondary" size="sm" onClick={onTest}>
            Test
          </Button>
          <Button variant="secondary" size="sm" disabled={n > 0} title={n > 0 ? "Delete its virtual storages first" : undefined} onClick={onRemove}>
            <Trash2 /> Remove
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

/* ---------- Default storage + overrides ---------- */

export interface DriveDefaultStorageCardProps {
  storages: Pick<DriveStorage, "id" | "name">[];
  defaultStorage: DriveStorage | null;
  onChange: (id: string | null) => void;
}

function DriveDefaultStorageCard({ storages, defaultStorage, onChange }: DriveDefaultStorageCardProps) {
  return (
    <Card className="mb-4">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Star className="size-[15px]" /> Default storage for app files
        </CardTitle>
        <CardDescription>
          Apps that insert files via the app-file API get a dedicated folder inside this virtual storage. Without a default (and without a per-app override below), those calls fail with{" "}
          <code className="text-[11px]">no_default_storage</code>.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex items-center gap-3">
        <div className="w-64">
          <Select aria-label="Default storage" value={defaultStorage?.id ?? ""} onChange={(e) => onChange(e.target.value || null)}>
            <option value="">— none (apps can't insert) —</option>
            {storages.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
        </div>
        {defaultStorage ? (
          <span className="text-xs text-ink-muted">
            {defaultStorage.files ?? 0} files · {formatFileSize(defaultStorage.used)}
          </span>
        ) : null}
      </CardContent>
    </Card>
  );
}

export interface DriveAppOverride {
  id: string;
  appId: string;
  virtualStorageId: string;
}

export interface DriveOverridesCardProps {
  overrides: DriveAppOverride[];
  storages: Pick<DriveStorage, "id" | "name">[];
  onSet: (appId: string, storageId: string | null) => void;
}

function DriveOverridesCard({ overrides, storages, onSet }: DriveOverridesCardProps) {
  const [newAppId, setNewAppId] = React.useState("");
  const options = storages.map((s) => (
    <option key={s.id} value={s.id}>
      {s.name}
    </option>
  ));
  return (
    <Card className="mb-4">
      <CardHeader>
        <CardTitle>Per-app storage overrides</CardTitle>
        <CardDescription>Point a specific app's file folder at a different virtual storage.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        {overrides.map((o) => (
          <div key={o.id} className="flex items-center gap-2 text-sm">
            <code className="w-32 shrink-0 truncate font-mono text-xs">{o.appId}</code>
            <div className="flex-1">
              <Select aria-label={`Storage for ${o.appId}`} value={o.virtualStorageId} onChange={(e) => onSet(o.appId, e.target.value || null)}>
                <option value="">— use default —</option>
                {options}
              </Select>
            </div>
            <IconButton label="Remove override" variant="danger" onClick={() => onSet(o.appId, null)}>
              <Trash2 />
            </IconButton>
          </div>
        ))}
        {overrides.length === 0 ? <p className="text-xs text-ink-muted">No overrides — every app uses the default.</p> : null}
        <div className="flex gap-2 pt-1">
          <Input className="w-40" placeholder="app id, e.g. twomail" value={newAppId} onChange={(e) => setNewAppId(e.target.value)} />
          <div className="flex-1">
            <Select
              aria-label="Point at virtual storage"
              value=""
              onChange={(e) => {
                if (newAppId.trim() && e.target.value) {
                  onSet(newAppId.trim().toLowerCase(), e.target.value);
                  setNewAppId("");
                }
              }}
            >
              <option value="">Point at virtual storage…</option>
              {options}
            </Select>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

/* ---------- Access keys ---------- */

export interface DriveAccessKey {
  id: string;
  accessKeyId: string;
  label: string;
  lastUsedAt: string | null;
}

export interface DriveAccessKeysCardProps {
  storageName: string;
  /** Path hint shown in the description, e.g. `/apps/twodrive/s3/<id>/…`. */
  endpointHint: string;
  keys: DriveAccessKey[];
  loading?: boolean;
  /** Resolves with the one-time secret. */
  onCreate: (label: string) => Promise<{ accessKeyId: string; secretAccessKey: string }>;
  onRevoke: (id: string) => void;
}

function DriveAccessKeysCard({ storageName, endpointHint, keys, loading, onCreate, onRevoke }: DriveAccessKeysCardProps) {
  const [label, setLabel] = React.useState("");
  const [created, setCreated] = React.useState<{ accessKeyId: string; secretAccessKey: string } | null>(null);
  return (
    <Card className="mb-4">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <KeyRound className="size-[15px]" /> Access keys — {storageName}
        </CardTitle>
        <CardDescription>
          Credentials for the S3-compatible surface (<code>{endpointHint}</code>, simplified auth). The secret is shown once.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        {created ? (
          <Alert tone="warning" className="text-xs">
            <p className="mb-1 font-medium">Copy the secret now — it will not be shown again.</p>
            <p className="font-mono">
              {created.accessKeyId} / {created.secretAccessKey}
            </p>
            <Button variant="ghost" size="sm" className="mt-1" onClick={() => setCreated(null)}>
              Dismiss
            </Button>
          </Alert>
        ) : null}
        {keys.map((k) => (
          <div key={k.id} className="flex items-center gap-2 text-sm">
            <code className="font-mono text-xs">{k.accessKeyId}</code>
            <span className="min-w-0 flex-1 truncate text-ink-muted">{k.label || "unlabelled"}</span>
            <span className="text-[11px] text-ink-muted">{k.lastUsedAt ? `used ${new Date(k.lastUsedAt).toLocaleString()}` : "never used"}</span>
            <IconButton label="Revoke" variant="danger" onClick={() => onRevoke(k.id)}>
              <Trash2 />
            </IconButton>
          </div>
        ))}
        {keys.length === 0 && !loading ? <p className="text-xs text-ink-muted">No access keys.</p> : null}
        <div className="flex gap-2 pt-1">
          <Input className="w-48" placeholder="Label, e.g. rclone" value={label} onChange={(e) => setLabel(e.target.value)} />
          <Button
            size="sm"
            onClick={() =>
              void onCreate(label.trim()).then((k) => {
                setCreated(k);
                setLabel("");
              })
            }
          >
            <Plus /> New key
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

/* ---------- Dialogs ---------- */

export interface DriveBackendFormValue {
  name: string;
  type: DriveBackendType;
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle: boolean;
  rootPath: string;
}

export const EMPTY_BACKEND_FORM: DriveBackendFormValue = {
  name: "",
  type: "s3",
  endpoint: "",
  region: "us-east-1",
  bucket: "",
  accessKeyId: "",
  secretAccessKey: "",
  forcePathStyle: true,
  rootPath: "",
};

export interface DriveBackendDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  busy?: boolean;
  error?: string | null;
  /** Resolves true when saved (dialog resets & closes). */
  onSubmit: (value: DriveBackendFormValue) => Promise<boolean>;
}

function DriveBackendDialog({ open, onOpenChange, busy, error, onSubmit }: DriveBackendDialogProps) {
  const [v, setV] = React.useState(EMPTY_BACKEND_FORM);
  const set = <K extends keyof DriveBackendFormValue>(k: K, val: DriveBackendFormValue[K]) => setV((p) => ({ ...p, [k]: val }));
  const submit = async () => {
    if (!v.name.trim()) return;
    if (await onSubmit(v)) {
      setV(EMPTY_BACKEND_FORM);
      onOpenChange(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Add storage backend</DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-4">
          {error ? <Alert tone="danger">{error}</Alert> : null}
          <Field label="Name" htmlFor="backend-name">
            <Input id="backend-name" placeholder="e.g. minio-main" value={v.name} onChange={(e) => set("name", e.target.value)} />
          </Field>
          <Field label="Type">
            <SegmentedControl
              size="md"
              value={v.type}
              onChange={(t) => set("type", t)}
              options={[
                { value: "s3", label: "S3 bucket", icon: <Database className="size-3.5" /> },
                { value: "local", label: "Local path", icon: <HardDrive className="size-3.5" /> },
              ]}
            />
          </Field>
          {v.type === "s3" ? (
            <>
              <Field label="Endpoint" htmlFor="s3-endpoint">
                <Input id="s3-endpoint" placeholder="http://localhost:9000" value={v.endpoint} onChange={(e) => set("endpoint", e.target.value)} />
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Bucket" htmlFor="s3-bucket">
                  <Input id="s3-bucket" placeholder="twodb" value={v.bucket} onChange={(e) => set("bucket", e.target.value)} />
                </Field>
                <Field label="Region" htmlFor="s3-region">
                  <Input id="s3-region" placeholder="us-east-1" value={v.region} onChange={(e) => set("region", e.target.value)} />
                </Field>
              </div>
              <Field label="Access key ID" htmlFor="s3-key">
                <Input id="s3-key" value={v.accessKeyId} onChange={(e) => set("accessKeyId", e.target.value)} />
              </Field>
              <Field label="Secret access key" htmlFor="s3-secret">
                <Input id="s3-secret" type="password" value={v.secretAccessKey} onChange={(e) => set("secretAccessKey", e.target.value)} />
              </Field>
              <div className="flex items-center gap-2">
                <Switch id="s3-path-style" checked={v.forcePathStyle} onCheckedChange={(c) => set("forcePathStyle", c)} />
                <Label htmlFor="s3-path-style">Force path style</Label>
              </div>
            </>
          ) : (
            <Field label="Root path" htmlFor="local-root" hint="The server must be able to read/write this directory.">
              <Input id="local-root" placeholder="/var/lib/twodb/drive" value={v.rootPath} onChange={(e) => set("rootPath", e.target.value)} />
            </Field>
          )}
          <Button onClick={() => void submit()} disabled={busy || !v.name.trim()}>
            {busy ? <Loader2 className="animate-spin" /> : null} Test & save
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export interface DriveStorageFormValue {
  name: string;
  backendId: string;
  setAsDefault: boolean;
}

export interface DriveStorageDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  backends: { id: string; name: string; type: string }[];
  busy?: boolean;
  error?: string | null;
  onSubmit: (value: DriveStorageFormValue) => Promise<boolean>;
}

function DriveStorageDialog({ open, onOpenChange, backends, busy, error, onSubmit }: DriveStorageDialogProps) {
  const [name, setName] = React.useState("");
  const [backendId, setBackendId] = React.useState("");
  const [setAsDefault, setSetAsDefault] = React.useState(false);
  const submit = async () => {
    if (!name.trim() || !backendId) return;
    if (await onSubmit({ name: name.trim(), backendId, setAsDefault })) {
      setName("");
      onOpenChange(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>New virtual storage</DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-4">
          {error ? <Alert tone="danger">{error}</Alert> : null}
          <Field label="Name" htmlFor="vs-name">
            <Input id="vs-name" placeholder="e.g. personal-drive" value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="Backend" htmlFor="vs-backend">
            <Select id="vs-backend" value={backendId} onChange={(e) => setBackendId(e.target.value)}>
              <option value="">Select backend…</option>
              {backends.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} ({b.type})
                </option>
              ))}
            </Select>
          </Field>
          <div className="flex items-center gap-2">
            <Switch id="vs-default" checked={setAsDefault} onCheckedChange={setSetAsDefault} />
            <Label htmlFor="vs-default">Use as default for app files</Label>
          </div>
          <Button onClick={() => void submit()} disabled={busy || !name.trim() || !backendId}>
            {busy ? <Loader2 className="animate-spin" /> : null} Create
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export { DriveBackendCard, DriveDefaultStorageCard, DriveOverridesCard, DriveAccessKeysCard, DriveBackendDialog, DriveStorageDialog };
