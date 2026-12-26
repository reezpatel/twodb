import { newId } from "@twodb/app-kit/lib";
import * as wire from "./server.ts";
import type {
  AnalyticsDetails, ChannelId, ChannelInfo, ConfigDetails, ConfigValidation, DeploySession,
  DeploySessionDetails, DeployStart, DomainId, DomainInfo, FileSpec, Host, ManifestDocument,
  Page, PromotionResult, PublishSettings, ReleaseConfig, ReleaseDetails, ReleaseId, ReleaseRow,
  ReleaseStatus, SessionId, SiteDetails, SiteId, SiteListItem, SiteRef, SiteRow, SiteStatus,
  SpaceId, UsageDetails,
} from "../types.ts";

/** Planned publish-api contract. Screens use the facade below, never raw RPC names. */
export interface Methods {
  "publish.sites.list": { params: { text?: string; status?: SiteStatus; health?: "failed" | "domain_problem"; space?: SpaceId; cursor?: string; limit?: number }; result: Page<SiteListItem> };
  "publish.sites.create": { params: { space: SpaceId; name: string; slug?: string; operation_id: string }; result: SiteDetails };
  "publish.sites.get": { params: SiteRef; result: SiteDetails };
  "publish.sites.rename": { params: SiteRef & { name: string; expected_revision: number }; result: SiteRow };
  "publish.sites.move_space": { params: SiteRef & { target_space: SpaceId; expected_revision: number }; result: SiteDetails };
  "publish.sites.set_enabled": { params: SiteRef & { enabled: boolean; expected_revision: number }; result: SiteDetails };
  "publish.sites.delete": { params: SiteRef & { name: string; expected_revision: number }; result: SiteDetails };
  "publish.sites.retry_cleanup": { params: SiteRef; result: SiteDetails };
  "publish.sites.suspend": { params: SiteRef & { reason: string }; result: SiteDetails };
  "publish.sites.unsuspend": { params: SiteRef; result: SiteDetails };
  "publish.deploy.start": { params: DeployStart; result: DeploySessionDetails };
  "publish.deploy.put_chunk": { params: SiteRef & { session: SessionId; index: number; sha256: string; files: FileSpec[] }; result: DeploySessionDetails };
  "publish.deploy.close_manifest": { params: SiteRef & { session: SessionId; operation_id: string }; result: DeploySessionDetails };
  "publish.deploy.list": { params: SiteRef & { cursor?: string; limit?: number }; result: Page<DeploySession> };
  "publish.deploy.get": { params: SiteRef & { session: SessionId }; result: DeploySessionDetails };
  "publish.upload.finish": { params: SiteRef & { session: SessionId; path: string; attempt: string }; result: DeploySessionDetails };
  "publish.deploy.abort": { params: SiteRef & { session: SessionId }; result: DeploySessionDetails };
  "publish.deploy.finalize": { params: SiteRef & { session: SessionId; finalize_key: string }; result: ReleaseDetails };
  "publish.releases.retry_prepare": { params: SiteRef & { release: ReleaseId; operation_id: string }; result: ReleaseDetails };
  "publish.releases.list": { params: SiteRef & { status?: ReleaseStatus; cursor?: string; limit?: number }; result: Page<ReleaseRow> };
  "publish.releases.get": { params: SiteRef & { release: ReleaseId; cursor?: string; limit?: number }; result: ReleaseDetails };
  "publish.releases.manifest": { params: SiteRef & { release: ReleaseId }; result: ManifestDocument };
  "publish.releases.delete": { params: SiteRef & { release: ReleaseId; expected_created_at: number; expected_manifest_hash: string }; result: null };
  "publish.channels.list": { params: SiteRef; result: ChannelInfo[] };
  "publish.channels.create": { params: SiteRef & { name: string; expires_at: number; operation_id: string }; result: ChannelInfo };
  "publish.channels.update": { params: SiteRef & { channel: ChannelId; expires_at: number; expected_revision: number }; result: ChannelInfo };
  "publish.channels.promote": { params: SiteRef & { channel: ChannelId; release: ReleaseId; expected_revision: number; operation_id: string }; result: PromotionResult };
  "publish.channels.rollback": { params: SiteRef & { channel: ChannelId; release: ReleaseId; expected_revision: number; operation_id: string }; result: PromotionResult };
  "publish.channels.delete": { params: SiteRef & { channel: ChannelId; expected_revision: number }; result: null };
  "publish.config.get": { params: SiteRef; result: ConfigDetails };
  "publish.config.validate": { params: SiteRef & { config: ReleaseConfig; release?: ReleaseId }; result: ConfigValidation };
  "publish.config.save_draft": { params: SiteRef & { config: ReleaseConfig; expected_revision: number }; result: ConfigDetails };
  "publish.config.apply": { params: SiteRef & { config: ReleaseConfig; expected_revision: number; source_release: ReleaseId; expected_channel_revision: number; operation_id: string }; result: ReleaseDetails };
  "publish.domains.list": { params: SiteRef; result: DomainInfo[] };
  "publish.domains.add": { params: SiteRef & { hostname: string; operation_id: string; redirect_to?: DomainId }; result: DomainInfo };
  "publish.domains.verify": { params: SiteRef & { domain: DomainId }; result: DomainInfo };
  "publish.domains.retry": { params: SiteRef & { domain: DomainId }; result: DomainInfo };
  "publish.domains.set_primary": { params: SiteRef & { domain: DomainId; redirect_to: DomainId | null }; result: DomainInfo };
  "publish.domains.remove": { params: SiteRef & { domain: DomainId }; result: null };
  "publish.usage.get": { params: SiteRef & { series?: "daily" | "monthly" }; result: UsageDetails };
  "publish.analytics.get": { params: SiteRef & { from: number; to: number; channels?: boolean }; result: AnalyticsDetails };
  "publish.settings.get": { params: Record<string, never>; result: PublishSettings };
  "publish.settings.update": { params: { settings: PublishSettings }; result: PublishSettings };
}

type Params<K extends keyof Methods> = Methods[K]["params"];

/** Typed production facade. Screens never depend on a raw RPC response shape. */
export function createPublishClient(host: Pick<Host, "call">, spaces: { id: SpaceId; name: string }[] = []) {
  const call = wire.serverCall(host);
  const chunkDone = (ref: SiteRef, session: SessionId) => call("publish.deploy.get", { site: ref.site, upload: session }, ref.space).then(wire.session);
  const one = (ref: SiteRef) => ref.space;
  const view = (ref: SiteRef) => call("publish.sites.get", { site: ref.site }, one(ref)).then((row) => wire.details(row, spaces));
  const releaseView = (ref: SiteRef, id: ReleaseId, cursor: string | null = null) => wire.releaseDetails(call, ref, id, cursor);
  return {
    call: host.call.bind(host),
    sites: {
      list: (params: Params<"publish.sites.list"> = {}) => wire.allSites(call, params, spaces),
      create: async (params: Params<"publish.sites.create">) => view({ site: (await call("publish.sites.create", params, params.space)).site.id, space: params.space }),
      get: view,
      rename: (params: Params<"publish.sites.rename">) => call("publish.sites.rename", { site: params.site, name: params.name, expected_revision: params.expected_revision }, one(params)).then((s) => view({ site: s.id, space: params.space }).then((d) => d.site)),
      moveSpace: async (params: Params<"publish.sites.move_space">) => { const s = await call("publish.sites.move", { site: params.site, source_space: params.space, target_space: params.target_space, expected_revision: params.expected_revision }, [params.space, params.target_space]); return view({ site: s.id, space: params.target_space }); },
      setEnabled: async (params: Params<"publish.sites.set_enabled">) => { await call("publish.sites.set_enabled", { site: params.site, enabled: params.enabled, expected_revision: params.expected_revision }, one(params)); return view(params); },
      delete: async (params: Params<"publish.sites.delete">) => { await call("publish.sites.delete", { site: params.site, name: params.name, expected_revision: params.expected_revision }, one(params)); },
      retryCleanup: (ref: SiteRef) => call("publish.sites.retry_cleanup", { site: ref.site }, one(ref)).then((row) => wire.details(row, spaces)),
    },
    deploy: {
      start: (params: DeployStart) => call("publish.deploy.start", wire.startParams(params), one(params)).then(wire.session),
      putChunk: async (params: Params<"publish.deploy.put_chunk">) => { await call("publish.deploy.put_chunk", { site: params.site, upload: params.session, index: params.index, hash: params.sha256, files: params.files }, one(params)); return chunkDone(params, params.session); },
      closeManifest: (params: Params<"publish.deploy.close_manifest">) => call("publish.deploy.close_manifest", { site: params.site, upload: params.session }, one(params)).then(wire.session),
      list: async (ref: SiteRef) => { const all = await call("publish.deploy.list", { site: ref.site }, one(ref)); const items = all.map(wire.session).sort((a, b) => b.session.created_at - a.session.created_at); return { items, next: null }; },
      get: (ref: SiteRef, session: SessionId) => call("publish.deploy.get", { site: ref.site, upload: session }, one(ref)).then(wire.session),
      finish: (params: Params<"publish.upload.finish">) => call("publish.upload.finish", { site: params.site, upload: params.session, path: params.path, attempt: params.attempt }, one(params)).then(wire.session),
      abort: async (ref: SiteRef, session: SessionId) => { await call("publish.deploy.abort", { site: ref.site, upload: session }, one(ref)); },
      finalize: async (params: Params<"publish.deploy.finalize">) => { const r = await call("publish.deploy.finalize", { site: params.site, upload: params.session, finalize_key: params.finalize_key }, one(params)); return releaseView(params, r.id); },
    },
    releases: {
      list: async (ref: SiteRef, status?: ReleaseStatus, cursor?: string, limit = 100) => {
        const wanted = Math.min(200, Math.max(1, limit));
        const items: ReleaseRow[] = [];
        let after = cursor ?? null;
        while (items.length < wanted) {
          const rows = await call("publish.releases.list", { site: ref.site, after, count: 200 }, one(ref));
          items.push(...rows.filter((r) => !status || r.status === status).map(wire.release));
          after = rows.length === 200 ? rows.at(-1)?.number.toString() ?? null : null;
          if (!after) break;
        }
        return { items: items.slice(0, wanted), next: items.length > wanted ? items[wanted]!.number.toString() : after };
      },
      get: (ref: SiteRef, release: ReleaseId, cursor?: string | null) => releaseView(ref, release, cursor),
      manifest: (ref: SiteRef, release: ReleaseId) => wire.manifest(call, ref, release),
      retryPrepare: async (params: Params<"publish.releases.retry_prepare">) => { const r = await call("publish.releases.retry_prepare", { site: params.site, release: params.release }, one(params)); return releaseView(params, r.id); },
      delete: async (params: Params<"publish.releases.delete">) => { await call("publish.releases.delete", { site: params.site, release: params.release, expected_created_at: params.expected_created_at, expected_manifest_hash: params.expected_manifest_hash }, one(params)); },
    },
    channels: {
      list: (ref: SiteRef) => call("publish.channels.list", { site: ref.site }, one(ref)).then((rows) => rows.map(wire.channel)),
      create: (params: Params<"publish.channels.create">) => call("publish.channels.create", { site: params.site, operation_id: params.operation_id, name: params.name, expires_at: params.expires_at }, one(params)).then(wire.channel),
      update: (params: Params<"publish.channels.update">) => call("publish.channels.update", { site: params.site, channel: params.channel, expires_at: params.expires_at, expected_revision: params.expected_revision }, one(params)).then(wire.channel),
      promote: (params: Params<"publish.channels.promote">, rollback = false) => call("publish.channels.promote", { site: params.site, channel: params.channel, release: params.release, expected_revision: params.expected_revision, operation_id: params.operation_id, rollback }, one(params)).then(wire.channel),
      rollback: (params: Params<"publish.channels.rollback">) => call("publish.channels.promote", { site: params.site, channel: params.channel, release: params.release, expected_revision: params.expected_revision, operation_id: params.operation_id, rollback: true }, one(params)).then(wire.channel),
      delete: (params: Params<"publish.channels.delete">) => call("publish.channels.delete", { site: params.site, channel: params.channel, expected_revision: params.expected_revision }, one(params)).then(() => null),
    },
    config: {
      get: (ref: SiteRef) => wire.configDetails(call, ref),
      validate: (params: Params<"publish.config.validate">) => call("publish.config.validate", { site: params.site, config: wire.wireConfig(params.config), release: params.release ?? null }, one(params)).then((v) => wire.validation(v, params.config)),
      saveDraft: async (params: Params<"publish.config.save_draft">) => { await call("publish.config.save_draft", { site: params.site, config: wire.wireConfig(params.config), expected_revision: params.expected_revision }, one(params)); return wire.configDetails(call, params); },
      apply: async (params: Params<"publish.config.apply">) => { const r = await call("publish.config.apply", { site: params.site, config: wire.wireConfig(params.config), expected_config_revision: params.expected_revision, source_release: params.source_release, expected_channel_revision: params.expected_channel_revision, operation_id: params.operation_id }, one(params)); return releaseView(params, r.id); },
    },
    domains: {
      list: (ref: SiteRef) => call("publish.domains.list", { site: ref.site }, one(ref)).then((rows) => rows.map(wire.domain)),
      add: (params: Params<"publish.domains.add">) => call("publish.domains.add", { site: params.site, hostname: params.hostname, operation_id: params.operation_id }, one(params)).then(wire.domain),
      verify: (ref: SiteRef, domain: DomainId) => call("publish.domains.verify", { site: ref.site, domain }, one(ref)).then(wire.domain),
      retry: (ref: SiteRef, domain: DomainId) => call("publish.domains.retry", { site: ref.site, domain, operation_id: newId() }, one(ref)).then(wire.domain),
      setPrimary: (ref: SiteRef, domain: DomainId, redirect_to: DomainId | null) => call("publish.domains.set_primary", { site: ref.site, domain, redirect_to }, one(ref)).then(wire.domain),
      remove: (ref: SiteRef, domain: DomainId) => call("publish.domains.remove", { site: ref.site, domain }, one(ref)).then(() => null),
    },
    usage: {
      get: async (ref: SiteRef) => wire.usage(await call("publish.usage.get", { site: ref.site, days: 90 }, one(ref)), 0, Date.now()).details,
      analytics: async (ref: SiteRef, from: number, to: number) => wire.usage(await call("publish.usage.get", { site: ref.site, days: Math.min(90, Math.max(1, Math.ceil((to - from) / 86_400_000))) }, one(ref)), from, to).analytics,
    },
    settings: {
      get: () => call("publish.settings.get", {}).then(wire.settings),
      update: async (settings: PublishSettings) => wire.settings(await call("publish.settings.update", { base_domain: settings.base_domain, limits: settings.limits })),
    },
  };
}

export type PublishClient = ReturnType<typeof createPublishClient>;
export type { SiteId };
