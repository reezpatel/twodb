import { useMemo, useState } from "react";
import {
  Alert,
  AppShell,
  AppShellBody,
  AppShellContent,
  AppShellHeader,
  AppShellMain,
  Badge,
  Button,
  EmptyState,
  Field,
  Input,
  PageHeader,
  Select,
  Sidebar,
  SidebarContent,
  SidebarHeader,
  SidebarSection,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Text,
} from "@twodb/blocks";
import { Globe, Plus, Settings2, Upload } from "lucide-react";
import type { ConsolePluginContext } from "@twodb/plugin-sdk/browser";
import { formatBytes, formatDate } from "../lib/client";
import { usePublish } from "../hooks/usePublish";
import { ConfigDialog, CreateSiteDialog, PageDialog, SettingsPanel, ZipDialog } from "./dialogs";

export function App({ host }: { host: ConsolePluginContext }) {
  const state = usePublish(host);
  const [tab, setTab] = useState("versions");
  const [newSite, setNewSite] = useState(false);
  const [zip, setZip] = useState(false);
  const [page, setPage] = useState(false);
  const [config, setConfig] = useState(false);
  const [domain, setDomain] = useState("");

  const selectedVersion = state.selectedVersion;
  const liveHost = state.site?.hosts[0] ?? null;
  const previewUrl = useMemo(() => {
    if (!state.site || !liveHost) return null;
    const scheme = state.settings?.siteUrl?.startsWith("http:") ? "http" : "https";
    return `${scheme}://${liveHost}`;
  }, [state.site, state.settings?.siteUrl, liveHost]);

  return (
    <AppShell height="viewport">
      <AppShellBody>
        <Sidebar>
          <SidebarHeader>
            <Stack gap="sm" padding="sm">
              <Text variant="heading">Publish</Text>
              <Select value={state.spaceId} onChange={(e) => state.selectSpace(e.target.value)} size="sm" aria-label="Space">
                {state.spaces.map((space) => (
                  <option key={space.id} value={space.id}>
                    {space.name}
                  </option>
                ))}
              </Select>
            </Stack>
          </SidebarHeader>
          <SidebarContent>
            <SidebarSection title="Sites">
              <Stack gap="none">
                {state.sites.map((site) => (
                  <Button
                    key={site.id}
                    variant={site.id === state.siteId ? "selected" : "ghost"}
                    align="start"
                    width="full"
                    size="sm"
                    onClick={() => state.selectSite(site.id)}
                  >
                    <Globe aria-hidden />
                    <Stack gap="none" grow>
                      <Text variant="body" truncate>
                        {site.name}
                      </Text>
                      <Text variant="tiny" truncate>
                        {site.hosts[0] ?? "no address yet"}
                      </Text>
                    </Stack>
                  </Button>
                ))}
                <Button variant="dashed" size="sm" align="start" width="full" onClick={() => setNewSite(true)}>
                  <Plus aria-hidden /> New site
                </Button>
              </Stack>
            </SidebarSection>
          </SidebarContent>
        </Sidebar>

        <AppShellMain>
          <AppShellHeader size="lg" bordered inset="wide">
            <Text variant="heading" grow truncate>
              {state.site?.name ?? "Publish"}
            </Text>
            {state.site ? (
              <Stack direction="row" gap="sm">
                <Button variant="secondary" size="sm" onClick={() => setPage(true)} disabled={state.busy}>
                  Add page
                </Button>
                <Button size="sm" onClick={() => setZip(true)} disabled={state.busy}>
                  <Upload aria-hidden /> Publish zip
                </Button>
              </Stack>
            ) : null}
          </AppShellHeader>

          <AppShellContent>
            <Stack gap="lg" padding="lg">
              {state.error ? (
                <Alert tone="danger" role="alert">
                  {state.error}
                </Alert>
              ) : null}
              {state.notice ? <Alert tone="success">{state.notice}</Alert> : null}

              {!state.site ? (
                <EmptyState
                  icon={<Globe />}
                  title={state.loading ? "Loading…" : "No site yet"}
                  description="A site belongs to a Space and has versions: one is live, the rest are drafts or rollbacks."
                  action={
                    <Button onClick={() => setNewSite(true)}>
                      <Plus aria-hidden /> New site
                    </Button>
                  }
                />
              ) : (
                <>
                  <PageHeader
                    title={state.site.name}
                    description={
                      previewUrl ? (
                        <a href={previewUrl} target="_blank" rel="noreferrer" className="underline decoration-outline underline-offset-2">
                          {previewUrl}
                        </a>
                      ) : (
                        "No address yet — add a domain below."
                      )
                    }
                    actions={
                      <>
                        <Badge tone={state.site.activeVersionNumber ? "success" : "neutral"}>
                          {state.site.activeVersionNumber ? `live · v${state.site.activeVersionNumber}` : "not published"}
                        </Badge>
                        <Button variant="quiet" size="sm" onClick={() => setConfig(true)} disabled={!selectedVersion || selectedVersion.status === "final"}>
                          <Settings2 aria-hidden /> Config
                        </Button>
                      </>
                    }
                  />

                  <Tabs value={tab} onValueChange={setTab}>
                    <TabsList>
                      <TabsTrigger value="versions">Versions</TabsTrigger>
                      <TabsTrigger value="domains">Domains</TabsTrigger>
                      <TabsTrigger value="settings">Settings</TabsTrigger>
                    </TabsList>

                    <TabsContent value="versions">
                      <Stack gap="lg">
                        <Stack direction="row" gap="sm" align="center">
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => void state.createVersion(state.site?.activeVersionId ?? null, "from live")}
                            disabled={state.busy}
                          >
                            New draft from live
                          </Button>
                          <Button variant="quiet" size="sm" onClick={() => void state.createVersion(null, "empty draft")} disabled={state.busy}>
                            New empty draft
                          </Button>
                        </Stack>

                        <Table>
                          <TableHeader>
                            <TableRow>
                              <TableHead>Version</TableHead>
                              <TableHead>Status</TableHead>
                              <TableHead>Files</TableHead>
                              <TableHead>Size</TableHead>
                              <TableHead>Created</TableHead>
                              <TableHead />
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {state.versions.map((version) => (
                              <TableRow
                                key={version.id}
                                data-selected={version.id === state.versionId}
                                className={version.id === state.versionId ? "bg-stone/60" : undefined}
                              >
                                <TableCell>
                                  <Stack gap="none">
                                    <Text variant="body">v{version.number}</Text>
                                    {version.message ? <Text variant="tiny">{version.message}</Text> : null}
                                  </Stack>
                                </TableCell>
                                <TableCell>
                                  <Stack direction="row" gap="xs">
                                    <Badge tone={version.status === "final" ? "info" : "warning"}>{version.status}</Badge>
                                    {version.active ? <Badge tone="success">live</Badge> : null}
                                  </Stack>
                                </TableCell>
                                <TableCell>{version.fileCount}</TableCell>
                                <TableCell>{formatBytes(version.totalBytes)}</TableCell>
                                <TableCell>{formatDate(version.createdAt)}</TableCell>
                                <TableCell>
                                  <Stack direction="row" gap="xs" justify="end">
                                    <Button variant="quiet" size="xs" onClick={() => state.selectVersion(version.id)}>
                                      Files
                                    </Button>
                                    {version.status === "draft" ? (
                                      <>
                                        <Button variant="quiet" size="xs" onClick={() => void state.finalize(version, true)} disabled={state.busy}>
                                          Publish
                                        </Button>
                                        <Button variant="quiet" size="xs" onClick={() => void state.finalize(version, false)} disabled={state.busy}>
                                          Finalize
                                        </Button>
                                      </>
                                    ) : (
                                      <Button variant="quiet" size="xs" onClick={() => void state.activate(version)} disabled={state.busy || version.active}>
                                        Make live
                                      </Button>
                                    )}
                                    <Button variant="quiet" size="xs" onClick={() => void state.deleteVersion(version)} disabled={state.busy || version.active}>
                                      Delete
                                    </Button>
                                  </Stack>
                                </TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>

                        {selectedVersion ? (
                          <Stack gap="sm">
                            <Stack direction="row" gap="sm" align="center" justify="between">
                              <Text variant="heading">
                                Files in v{selectedVersion.number}
                                {selectedVersion.status === "draft" ? " (draft)" : " (finalized)"}
                              </Text>
                              {selectedVersion.status === "draft" ? <DraftUploader state={state} /> : null}
                            </Stack>
                            {state.files.length === 0 ? (
                              <EmptyState size="sm" title="No files" description="Upload a zip, add a page, or write files into this draft." />
                            ) : (
                              <Table>
                                <TableHeader>
                                  <TableRow>
                                    <TableHead>Path</TableHead>
                                    <TableHead>Type</TableHead>
                                    <TableHead>Size</TableHead>
                                    <TableHead />
                                  </TableRow>
                                </TableHeader>
                                <TableBody>
                                  {state.files.map((file) => (
                                    <TableRow key={file.path}>
                                      <TableCell>
                                        <Text variant="mono">{file.path}</Text>
                                      </TableCell>
                                      <TableCell>
                                        <Text variant="tiny">{file.contentType}</Text>
                                      </TableCell>
                                      <TableCell>{formatBytes(file.size)}</TableCell>
                                      <TableCell>
                                        {selectedVersion.status === "draft" ? (
                                          <Button
                                            variant="quiet"
                                            size="xs"
                                            onClick={() => void state.deleteFile(selectedVersion, file.path)}
                                            disabled={state.busy}
                                          >
                                            Remove
                                          </Button>
                                        ) : null}
                                      </TableCell>
                                    </TableRow>
                                  ))}
                                </TableBody>
                              </Table>
                            )}
                          </Stack>
                        ) : null}
                      </Stack>
                    </TabsContent>

                    <TabsContent value="domains">
                      <Stack gap="lg">
                        <Stack direction="row" gap="sm" align="end">
                          <Field label="Custom domain" hint="Point a CNAME or A record at this installation, then attach it here.">
                            <Input value={domain} onChange={(e) => setDomain(e.target.value)} placeholder="www.example.com" />
                          </Field>
                          <Button
                            onClick={() => {
                              if (!domain.trim()) return;
                              void state.addDomain(domain.trim()).then(() => setDomain(""));
                            }}
                            disabled={state.busy || !domain.trim()}
                          >
                            Attach
                          </Button>
                        </Stack>
                        <Table>
                          <TableHeader>
                            <TableRow>
                              <TableHead>Host</TableHead>
                              <TableHead>Kind</TableHead>
                              <TableHead />
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {(state.site?.hosts ?? []).map((hostName) => {
                              const custom = state.site?.domains.includes(hostName) ?? false;
                              return (
                                <TableRow key={hostName}>
                                  <TableCell>
                                    <Text variant="mono">{hostName}</Text>
                                  </TableCell>
                                  <TableCell>
                                    <Badge tone={custom ? "info" : "neutral"}>{custom ? "custom" : "built-in"}</Badge>
                                  </TableCell>
                                  <TableCell>
                                    {custom ? (
                                      <Button variant="quiet" size="xs" onClick={() => void state.removeDomain(hostName)} disabled={state.busy}>
                                        Detach
                                      </Button>
                                    ) : null}
                                  </TableCell>
                                </TableRow>
                              );
                            })}
                          </TableBody>
                        </Table>
                      </Stack>
                    </TabsContent>

                    <TabsContent value="settings">
                      <Stack gap="lg">
                        <SettingsPanel state={state} />
                        <Stack direction="row" gap="sm" justify="end">
                          <Button variant="outlineDanger" size="sm" onClick={() => void state.deleteSite()} disabled={state.busy}>
                            Delete this site
                          </Button>
                        </Stack>
                      </Stack>
                    </TabsContent>
                  </Tabs>
                </>
              )}
            </Stack>
          </AppShellContent>
        </AppShellMain>
      </AppShellBody>

      <CreateSiteDialog state={state} open={newSite} onOpenChange={setNewSite} />
      <ZipDialog state={state} open={zip} onOpenChange={setZip} />
      <PageDialog state={state} open={page} onOpenChange={setPage} />
      <ConfigDialog state={state} open={config} onOpenChange={setConfig} />
    </AppShell>
  );
}

/** Writes one or more files into the selected draft (text or binary, base64-encoded on the way in). */
function DraftUploader({ state }: { state: ReturnType<typeof usePublish> }) {
  const version = state.selectedVersion;
  const [writing, setWriting] = useState(false);
  if (!version) return null;
  return (
    <>
      <input
        id="publish-draft-upload"
        type="file"
        multiple
        hidden
        onChange={async (event) => {
          const picked = [...(event.target.files ?? [])];
          event.target.value = "";
          if (!picked.length) return;
          setWriting(true);
          const uploads = await Promise.all(
            picked.map(async (file) => {
              const buffer = new Uint8Array(await file.arrayBuffer());
              let binary = "";
              for (const byte of buffer) binary += String.fromCharCode(byte);
              return {
                path: (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name,
                contentBase64: btoa(binary),
                contentType: file.type || undefined,
              };
            }),
          );
          await state.putFiles(version, uploads);
          setWriting(false);
        }}
      />
      <Button variant="secondary" size="sm" disabled={writing || state.busy} onClick={() => document.getElementById("publish-draft-upload")?.click()}>
        {writing ? "Writing…" : "Add files"}
      </Button>
    </>
  );
}
