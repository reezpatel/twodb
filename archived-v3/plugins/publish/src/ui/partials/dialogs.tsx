import { useState } from "react";
import {
  Alert,
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  Input,
  Select,
  Stack,
  Text,
  Textarea,
} from "@twodb/blocks";
import type { PublishState } from "../hooks/usePublish";

/** "New site" — name, optional slug and optional first domain. */
export function CreateSiteDialog({ state, open, onOpenChange }: { state: PublishState; open: boolean; onOpenChange: (open: boolean) => void }) {
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [domain, setDomain] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const submit = async () => {
    if (!name.trim()) return;
    setSubmitting(true);
    const created = await state.createSite({
      name: name.trim(),
      ...(slug.trim() ? { slug: slug.trim() } : {}),
      ...(domain.trim() ? { domains: [domain.trim()] } : {}),
    });
    setSubmitting(false);
    if (created) {
      setName("");
      setSlug("");
      setDomain("");
      onOpenChange(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>New site</DialogTitle>
        </DialogHeader>
        <Stack gap="lg">
          <Field label="Name" hint="Only you see this.">
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Landing page" autoFocus />
          </Field>
          <Field label="Address label" hint="Optional. Used for the built-in hostname when the installation has a pages domain.">
            <Input value={slug} onChange={(e) => setSlug(e.target.value)} placeholder="landing" />
          </Field>
          <Field label="Custom domain" hint="Optional. Point its DNS at this installation afterwards.">
            <Input value={domain} onChange={(e) => setDomain(e.target.value)} placeholder="www.example.com" />
          </Field>
        </Stack>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={!name.trim() || submitting || state.busy}>
            Create site
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Publish a zip: either a staged presigned upload (large sites) or a base64 body through the API. */
export function ZipDialog({ state, open, onOpenChange }: { state: PublishState; open: boolean; onOpenChange: (open: boolean) => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [message, setMessage] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [uploadError, setUploadError] = useState("");

  const submit = async () => {
    if (!file || !state.site) return;
    setSubmitting(true);
    setUploadError("");
    try {
      // Large archives go straight to object storage; only the ingest call passes through the API.
      const staged = await state.client.zipUploadUrl(state.site.id);
      const upload = await fetch(staged.uploadUrl, { method: "PUT", headers: staged.headers, body: file });
      if (!upload.ok) throw new Error("Upload failed — the archive may exceed the configured size limit");
      const published = await state.client.uploadZipByKey(state.site.id, staged.zipKey, message.trim() || undefined);
      if (published) {
        onOpenChange(false);
        setFile(null);
        setMessage("");
      }
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : String(error));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>Publish a zip</DialogTitle>
        </DialogHeader>
        <Stack gap="lg">
          {uploadError ? <Alert tone="danger">{uploadError}</Alert> : null}
          <Field label="Archive" hint="A whole site as a .zip. A single wrapping folder is stripped; twopager.json at the root sets the serving config.">
            <Input type="file" accept=".zip,application/zip" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </Field>
          <Field label="Message" hint="Optional. Shown next to this version.">
            <Input value={message} onChange={(e) => setMessage(e.target.value)} placeholder="launch" />
          </Field>
        </Stack>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={!file || submitting || state.busy}>
            Upload and publish
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Add one page to the live site: clone → write → publish → activate, in a single call. */
export function PageDialog({ state, open, onOpenChange }: { state: PublishState; open: boolean; onOpenChange: (open: boolean) => void }) {
  const [path, setPath] = useState("index.html");
  const [content, setContent] = useState("");
  const [message, setMessage] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const submit = async () => {
    if (!state.site || !path.trim()) return;
    setSubmitting(true);
    const published = await state.runPublishPages([{ path: path.trim(), content }], message.trim() || undefined);
    setSubmitting(false);
    if (published) {
      onOpenChange(false);
      setContent("");
      setMessage("");
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>Add a page</DialogTitle>
        </DialogHeader>
        <Stack gap="lg">
          <Field label="Path" hint="Relative to the site root, e.g. pricing/index.html.">
            <Input value={path} onChange={(e) => setPath(e.target.value)} placeholder="pricing/index.html" />
          </Field>
          <Field label="HTML" hint="Written into a copy of the live site, then published and activated.">
            <Textarea rows={12} value={content} onChange={(e) => setContent(e.target.value)} placeholder="<h1>Pricing</h1>" />
          </Field>
          <Field label="Message">
            <Input value={message} onChange={(e) => setMessage(e.target.value)} placeholder="add pricing" />
          </Field>
        </Stack>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={!path.trim() || submitting || state.busy}>
            Publish page
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The pages domain + limits. Superadmin-only on the server. */
export function SettingsPanel({ state }: { state: PublishState }) {
  const s = state.settings;
  const [domain, setDomain] = useState(s?.sitesDomain ?? "");
  const [limits, setLimits] = useState({
    maxFiles: s?.maxFiles ?? 5000,
    maxFileMb: s?.maxFileMb ?? 100,
    maxVersionMb: s?.maxVersionMb ?? 500,
    maxZipMb: s?.maxZipMb ?? 64,
  });
  if (!s) return null;
  return (
    <Stack gap="lg" padding="md">
      <Stack gap="xs">
        <Text variant="heading">Addresses</Text>
        <Text variant="muted">
          Sites are reachable on any custom domain attached to them. When a pages domain is set, every site also answers on{" "}
          <Text as="span" variant="mono">
            &lt;label&gt;.{s.sitesDomain || "pages.example.com"}
          </Text>
          .
        </Text>
      </Stack>
      <Field label="Pages domain" hint="Leave empty to serve custom domains only.">
        <Input value={domain} onChange={(e) => setDomain(e.target.value)} placeholder="pages.example.com" />
      </Field>
      <Stack gap="md">
        <Text variant="heading">Limits</Text>
        <Stack direction="row" gap="md" wrap>
          <Field label="Files per version">
            <Input type="number" value={limits.maxFiles} onChange={(e) => setLimits({ ...limits, maxFiles: Number(e.target.value) })} />
          </Field>
          <Field label="Max file (MB)">
            <Input type="number" value={limits.maxFileMb} onChange={(e) => setLimits({ ...limits, maxFileMb: Number(e.target.value) })} />
          </Field>
          <Field label="Max version (MB)">
            <Input type="number" value={limits.maxVersionMb} onChange={(e) => setLimits({ ...limits, maxVersionMb: Number(e.target.value) })} />
          </Field>
          <Field label="Max zip (MB)">
            <Input type="number" value={limits.maxZipMb} onChange={(e) => setLimits({ ...limits, maxZipMb: Number(e.target.value) })} />
          </Field>
        </Stack>
      </Stack>
      <Stack direction="row" gap="sm" justify="end">
        <Badge tone="neutral">cache {s.cache ? `${s.cache.files} files` : "—"}</Badge>
        <Button onClick={() => void state.saveSettings({ sitesDomain: domain.trim(), ...limits })} disabled={state.busy}>
          Save settings
        </Button>
      </Stack>
    </Stack>
  );
}

/** Serving config editor: the common toggles plus raw JSON for rewrites, redirects and headers. */
export function ConfigDialog({ state, open, onOpenChange }: { state: PublishState; open: boolean; onOpenChange: (open: boolean) => void }) {
  const version = state.selectedVersion;
  const [spa, setSpa] = useState(Boolean(version?.config?.spa));
  const [cleanUrls, setCleanUrls] = useState(Boolean(version?.config?.cleanUrls));
  const [trailing, setTrailing] = useState(version?.config?.trailingSlash === undefined ? "both" : version.config.trailingSlash ? "slash" : "noslash");
  const [json, setJson] = useState(JSON.stringify(version?.config ?? {}, null, 2));
  const [submitting, setSubmitting] = useState(false);
  if (!version) return null;

  const submit = async () => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(json || "{}");
    } catch {
      parsed = null;
    }
    if (parsed === null || typeof parsed !== "object") return;
    setSubmitting(true);
    await state.setConfig(version, {
      ...(parsed as object),
      spa,
      cleanUrls,
      trailingSlash: trailing === "both" ? undefined : trailing === "slash",
    });
    setSubmitting(false);
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>Serving config — version {version.number}</DialogTitle>
        </DialogHeader>
        <Stack gap="lg">
          <Stack direction="row" gap="lg" wrap>
            <Field label="Single-page app" hint="Unmatched paths serve index.html.">
              <Select
                value={spa ? "yes" : "no"}
                onValueChange={(v) => setSpa(v === "yes")}
                options={[
                  { value: "no", label: "No" },
                  { value: "yes", label: "Yes" },
                ]}
              />
            </Field>
            <Field label="Clean URLs" hint="/about serves about.html.">
              <Select
                value={cleanUrls ? "yes" : "no"}
                onValueChange={(v) => setCleanUrls(v === "yes")}
                options={[
                  { value: "no", label: "No" },
                  { value: "yes", label: "Yes" },
                ]}
              />
            </Field>
            <Field label="Trailing slash">
              <Select
                value={trailing}
                onValueChange={(v) => setTrailing(v)}
                options={[
                  { value: "both", label: "Both work" },
                  { value: "slash", label: "Redirect to slash" },
                  { value: "noslash", label: "Redirect away from slash" },
                ]}
              />
            </Field>
          </Stack>
          <Field label="Rules" hint="JSON: rewrites, redirects, headers, notFoundPage. Sources are globs (** , * , ? , {a,b} , :name).">
            <Textarea rows={14} value={json} onChange={(e) => setJson(e.target.value)} className="font-mono text-xs" />
          </Field>
        </Stack>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={submitting || state.busy}>
            Save config
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
