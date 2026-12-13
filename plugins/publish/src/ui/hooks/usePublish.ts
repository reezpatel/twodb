import { useCallback, useEffect, useMemo, useState } from "react";
import type { ConsolePluginContext } from "@twodb/plugin-sdk/browser";
import { createPublishClient, listSpaces, type FileSummary, type Settings, type Site, type Version } from "../lib/client";

/** All Publish state in one hook; the views stay presentational. */
export function usePublish(host: ConsolePluginContext) {
  const spaceKey = JSON.stringify(host.spaceIds);
  const client = useMemo(() => createPublishClient(host), [host.pluginId, host.workspaceId, host.userId, spaceKey]);

  const [spaces, setSpaces] = useState<{ id: string; name: string }[]>([]);
  const [spaceId, setSpaceId] = useState("");
  const [sites, setSites] = useState<Site[]>([]);
  const [siteId, setSiteId] = useState<string | null>(null);
  const [site, setSite] = useState<Site | null>(null);
  const [versions, setVersions] = useState<Version[]>([]);
  const [versionId, setVersionId] = useState<string | null>(null);
  const [files, setFiles] = useState<FileSummary[]>([]);
  const [settings, setSettings] = useState<Settings | null>(null);

  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const fail = useCallback((e: unknown) => setError(e instanceof Error ? e.message : String(e)), []);
  const clear = useCallback(() => {
    setError("");
    setNotice("");
  }, []);

  /** One place for the busy/error/notice dance around a mutation. */
  const run = useCallback(
    async <T>(work: () => Promise<T>, success?: string): Promise<T | undefined> => {
      setBusy(true);
      clear();
      try {
        const result = await work();
        if (success) setNotice(success);
        return result;
      } catch (e) {
        fail(e);
        return undefined;
      } finally {
        setBusy(false);
      }
    },
    [clear, fail],
  );

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const list = await listSpaces(host.workspaceId);
        if (!active) return;
        setSpaces(list);
        setSpaceId((current) => current || list[0]?.id || "");
      } catch (e) {
        if (active) fail(e);
      }
    })();
    return () => {
      active = false;
    };
  }, [host.workspaceId, fail]);

  const loadSites = useCallback(
    async (id: string) => {
      if (!id) return;
      setLoading(true);
      try {
        const list = await client.listSites(id);
        setSites(list);
        setSiteId((current) => (current && list.some((s) => s.id === current) ? current : (list[0]?.id ?? null)));
      } catch (e) {
        fail(e);
      } finally {
        setLoading(false);
      }
    },
    [client, fail],
  );

  useEffect(() => {
    void loadSites(spaceId);
  }, [spaceId, loadSites]);

  const loadSite = useCallback(
    async (id: string) => {
      try {
        const [detail, list] = await Promise.all([client.getSite(id), client.listVersions(id)]);
        setSite(detail);
        setVersions(list);
        setVersionId((current) => (current && list.some((v) => v.id === current) ? current : (list[0]?.id ?? null)));
      } catch (e) {
        fail(e);
      }
    },
    [client, fail],
  );

  useEffect(() => {
    if (!siteId) {
      setSite(null);
      setVersions([]);
      setVersionId(null);
      return;
    }
    void loadSite(siteId);
  }, [siteId, loadSite]);

  useEffect(() => {
    void (async () => {
      try {
        setSettings(await client.getSettings());
      } catch {
        // Settings are optional context; a failure must not block the site list.
      }
    })();
  }, [client]);

  const selectedVersion = versions.find((v) => v.id === versionId) ?? null;

  /** The file list is per version and fetched only for the selected one. */
  const loadFiles = useCallback(
    async (version: Version | null) => {
      if (!siteId || !version) {
        setFiles([]);
        return;
      }
      try {
        setFiles(await client.listFiles(siteId, version.id));
      } catch (e) {
        fail(e);
      }
    },
    [client, siteId, fail],
  );

  useEffect(() => {
    void loadFiles(selectedVersion);
  }, [loadFiles, selectedVersion?.id]);

  const refresh = useCallback(async () => {
    await loadSites(spaceId);
    if (siteId) await loadSite(siteId);
  }, [loadSites, loadSite, spaceId, siteId]);

  const actions = {
    selectSpace: (id: string) => {
      clear();
      setSiteId(null);
      setSpaceId(id);
    },
    selectSite: (id: string) => {
      clear();
      setVersionId(null);
      setSiteId(id);
    },
    createSite: (input: { name: string; slug?: string; domains?: string[] }) =>
      run(async () => {
        const created = await client.createSite({ spaceId, ...input });
        await refresh();
        setSiteId(created.id);
        return created;
      }, "Site created"),
    renameSite: (name: string) =>
      !site
        ? Promise.resolve(undefined)
        : run(async () => {
            setSite(await client.renameSite(site.id, name));
            await loadSites(spaceId);
          }, "Site renamed"),
    deleteSite: () =>
      !site
        ? Promise.resolve(undefined)
        : run(async () => {
            await client.deleteSite(site.id);
            setSiteId(null);
            await loadSites(spaceId);
          }, "Site deleted"),
    addDomain: (hostName: string) =>
      !site
        ? Promise.resolve(undefined)
        : run(async () => {
            setSite(await client.addDomain(site.id, hostName));
            await loadSites(spaceId);
          }, "Domain attached"),
    removeDomain: (hostName: string) =>
      !site
        ? Promise.resolve(undefined)
        : run(async () => {
            setSite(await client.removeDomain(site.id, hostName));
            await loadSites(spaceId);
          }, "Domain detached"),

    selectVersion: (id: string) => {
      clear();
      setVersionId(id);
    },
    createVersion: (fromVersionId?: string | null, message?: string) =>
      !site
        ? Promise.resolve(undefined)
        : run(async () => {
            const created = await client.createVersion(site.id, fromVersionId, message);
            await loadSite(site.id);
            setVersionId(created.id);
            return created;
          }, "Draft created"),
    putFiles: (version: Version, uploads: { path: string; content?: string; contentBase64?: string; contentType?: string }[]) =>
      !site
        ? Promise.resolve(undefined)
        : run(
            async () => {
              await client.putFiles(site.id, version.id, uploads);
              await loadSite(site.id);
            },
            `${uploads.length} file${uploads.length === 1 ? "" : "s"} written`,
          ),
    deleteFile: (version: Version, path: string) =>
      !site
        ? Promise.resolve(undefined)
        : run(async () => {
            await client.deleteFile(site.id, version.id, path);
            await loadSite(site.id);
          }, "File removed"),
    setConfig: (version: Version, config: Version["config"]) =>
      !site
        ? Promise.resolve(undefined)
        : run(async () => {
            await client.setConfig(site.id, version.id, config);
            await loadSite(site.id);
          }, "Serving config saved"),
    finalize: (version: Version, activate: boolean) =>
      !site
        ? Promise.resolve(undefined)
        : run(
            async () => {
              await client.finalize(site.id, version.id, activate);
              await loadSite(site.id);
              await loadSites(spaceId);
            },
            activate ? "Published" : "Version finalized",
          ),
    activate: (version: Version) =>
      !site
        ? Promise.resolve(undefined)
        : run(async () => {
            await client.activate(site.id, version.id);
            await loadSite(site.id);
            await loadSites(spaceId);
          }, `Version ${version.number} is live`),
    deleteVersion: (version: Version) =>
      !site
        ? Promise.resolve(undefined)
        : run(async () => {
            await client.deleteVersion(site.id, version.id);
            await loadSite(site.id);
          }, "Version deleted"),
    runPublishPages: (pages: { path: string; content: string }[], message?: string) =>
      !site
        ? Promise.resolve(undefined)
        : run(async () => {
            const published = await client.publishPages(site.id, pages, message);
            await loadSite(site.id);
            await loadSites(spaceId);
            return published;
          }, "Published"),
    uploadZip: (versionMessage: string, zipBase64: string) =>
      !site
        ? Promise.resolve(undefined)
        : run(async () => {
            await client.uploadZip(site.id, zipBase64, versionMessage);
            await loadSite(site.id);
            await loadSites(spaceId);
          }, "Site published from zip"),
    saveSettings: (patch: Partial<Omit<Settings, "siteUrl" | "cache">>) =>
      run(async () => {
        setSettings(await client.updateSettings(patch));
      }, "Settings saved"),
  };

  return {
    client,
    spaces,
    spaceId,
    sites,
    siteId,
    site,
    versions,
    versionId,
    selectedVersion,
    files,
    settings,
    busy,
    loading,
    error,
    notice,
    clear,
    loadFiles,
    ...actions,
  };
}

export type PublishState = ReturnType<typeof usePublish>;
