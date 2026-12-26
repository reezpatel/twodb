import { HostError, newId, type Space, type SpaceId } from "@twodb/app-kit/lib";
import type { Methods } from "./client.ts";
import { coreConfig, wireConfig, type ServerSite, type ServerSiteDetails, type ServerUpload, type ServerRelease, type ServerChannel, type ServerDomain, type ServerUsage } from "./server.ts";
import {
  DEFAULT_CONFIG,
  type AnalyticsDetails,
  type ChannelInfo,
  type ConfigDetails,
  type DeploySession,
  type DeploySessionDetails,
  type DomainInfo,
  type FileSpec,
  type Host,
  type ReleaseDetails,
  type ReleaseFile,
  type ReleaseRow,
  type SessionId,
  type SiteDetails,
  type SiteId,
  type SiteRef,
  type SiteSummary,
  type UsageDetails,
  type Page,
  type PromotionResult,
} from "../types.ts";

const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const hash = (n: number | string) => (typeof n === "number" ? n.toString(16) : n).padStart(2, "0").repeat(32);
const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
const wait = (ms = 35) => new Promise((resolve) => setTimeout(resolve, ms));

interface MockState {
  sites: Map<SiteId, SiteDetails>;
  releases: Map<SiteId, ReleaseDetails[]>;
  sessions: Map<SessionId, DeploySessionDetails & { specs: FileSpec[]; chunks: Map<number, FileSpec[]> }>;
  uploaded: Map<SessionId, Map<string, Uint8Array>>;
  settings: Methods["publish.settings.get"]["result"];
}

/** A stateful, memory-only Publish server for component development and tests. */
export function createMockHost(_workspace: string, spaces: Space[], options: { latency?: number } = {}): Host {
  const state = seed(spaces);
  const delay = () => wait(options.latency ?? 35);
  const ref = (value: SiteRef) => {
    const found = state.sites.get(value.site);
    if (!found || found.site.space !== value.space || !spaces.some((s) => s.id === value.space)) {
      throw new HostError("publish.site_not_in_scope", "Select this site's space before opening it.");
    }
    return found;
  };
  const sessionDetails = (value: SiteRef, id: SessionId) => {
    ref(value);
    const session = state.sessions.get(id);
    if (!session || session.session.site_id !== value.site) throw new HostError("publish.session_not_found", "This upload session is no longer available.");
    return session;
  };
  const releaseDetails = (value: SiteRef, id: string) => {
    ref(value);
    const release = state.releases.get(value.site)?.find((item) => item.release.id === id);
    if (!release) throw new HostError("publish.release_not_found", "This release is no longer retained.");
    if (release.release.status === "preparing" && Date.now() - release.release.created_at > 300) {
      release.release.status = "ready";
      release.release.ready_at = Date.now();
      release.release.prepared_files = release.release.file_count;
      release.prepare_progress = 1;
    }
    return release;
  };

  const viewCall = (async (method: string, raw: unknown, scoped?: SpaceId | SpaceId[]) => {
    await delay();
    if (method.startsWith("publish.")) {
      // The web host applies scope. The mock enforces single-site scope itself.
      if (method !== "publish.sites.list" && method !== "publish.overview" && method !== "publish.sites.create" && method !== "publish.settings.get" && method !== "publish.settings.update") {
        const p = raw as SiteRef;
        const required = p.space ?? (typeof p.site === "string" ? state.sites.get(p.site)?.site.space : undefined);
        if (scoped && (!required || ![scoped].flat().includes(required))) throw new HostError("publish.space_not_selected", "Select this site's space before opening it.");
      }
    }
    switch (method) {
      case "publish.overview": {
        const sites = [...state.sites.values()].filter((s) => spaces.some((space) => space.id === s.site.space));
        return { sites: sites.map(rawSite), base_domain: state.settings.base_domain, can_manage_domains: true, limits: state.settings.limits, storage_bytes: sites.reduce((n, s) => n + s.storage_bytes, 0), requests_30d: 0, response_bytes_30d: 0 };
      }
      case "publish.sites.list": {
        const p = raw as Methods["publish.sites.list"]["params"];
        const text = p.text?.trim().toLowerCase() ?? "";
        const items = [...state.sites.values()].filter((row) => {
          if (!spaces.some((s) => s.id === row.site.space)) return false;
          if (p.space && row.site.space !== p.space) return false;
          if (p.status && row.site.status !== p.status) return false;
          if (p.health === "failed" && !row.failed_deploys) return false;
          if (p.health === "domain_problem" && !row.domain_problem) return false;
          return !text || `${row.site.name} ${row.site.default_hostname} ${row.hosts.map((h) => h.hostname).join(" ")}`.toLowerCase().includes(text);
        }).map(clone);
        return { items, next: null };
      }
      case "publish.sites.create": {
        const p = raw as Methods["publish.sites.create"]["params"];
        if (!p.name.trim()) throw new HostError("publish.invalid_name", "Enter a site name.");
        const id = newId<"SiteRow">();
        const slug = p.slug?.trim() || p.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "site";
        const base = state.settings.base_domain ?? "sites.example.test";
        if ([...state.sites.values()].some((s) => s.site.slug === slug)) throw new HostError("publish.slug_claimed", "That site address is already claimed.");
        const now = Date.now();
        const space = spaces.find((s) => s.id === p.space);
        if (!space) throw new HostError("publish.space_not_selected", "Choose one selected destination space.");
        const live = channel(id, "live", `${slug}.${base}`, null, null, now);
        const details: SiteDetails = {
          site: { id, space: p.space, name: p.name.trim(), slug, default_hostname: `${slug}.${base}`, status: "active", suspended: false, draft_config: clone(DEFAULT_CONFIG), route_revision: 0, next_release_number: 1, config_revision: 1, retention: { keep: false, retain_until: null }, created_by: newId<"User">(), created_at: now, updated_at: now, deleting_error: null },
          space_name: space.name,
          live,
          live_release: null,
          last_release: null,
          release_count: 0,
          storage_bytes: 0,
          month_egress_bytes: 0,
          failed_deploys: 0,
          domain_problem: false,
          hosts: [{ hostname: live.hostname, url: live.url, kind: "live", active: false }],
          releases: [], channels: [live], domains: [], pending_operations: [], route_revision: 0, config_revision: 1,
        };
        state.sites.set(id, details);
        state.releases.set(id, []);
        return clone(details);
      }
      case "publish.sites.get": {
        const p = raw as { site: SiteId; space?: SpaceId };
        const found = state.sites.get(p.site);
        if (!found || (p.space && found.site.space !== p.space) || !spaces.some((s) => s.id === found.site.space)) throw new HostError("publish.site_not_in_scope", "Select this site's space before opening it.");
        const releases = state.releases.get(found.site.id) ?? [];
        found.releases = releases.map((item) => item.release);
        syncSite(found);
        return clone(found);
      }
      case "publish.sites.rename": {
        const p = raw as Methods["publish.sites.rename"]["params"];
        const found = ref(p);
        revision(p.expected_revision, found.site.route_revision);
        found.site.name = p.name.trim();
        found.site.updated_at = Date.now();
        return clone(found.site);
      }
      case "publish.sites.move_space": {
        const p = raw as Methods["publish.sites.move_space"]["params"];
        const found = ref(p);
        revision(p.expected_revision, found.site.route_revision);
        const target = spaces.find((s) => s.id === p.target_space);
        if (!target) throw new HostError("publish.space_not_selected", "Select both source and destination spaces to move this site.");
        found.site.space = p.target_space;
        found.space_name = target.name;
        found.site.updated_at = Date.now();
        return clone(found);
      }
      case "publish.sites.set_enabled": {
        const p = raw as Methods["publish.sites.set_enabled"]["params"];
        const found = ref(p);
        revision(p.expected_revision, found.site.route_revision);
        found.site.status = p.enabled ? "active" : "disabled";
        found.site.route_revision += 1;
        found.route_revision = found.site.route_revision;
        found.hosts.forEach((h) => { h.active = p.enabled && !!found.live?.release_id; });
        return clone(found);
      }
      case "publish.sites.delete": {
        const p = raw as Methods["publish.sites.delete"]["params"];
        const found = ref(p);
        revision(p.expected_revision, found.site.route_revision);
        if (p.name !== found.site.name) throw new HostError("publish.name_mismatch", "Type the site name exactly.");
        found.site.status = "deleting";
        found.pending_operations = [{ id: newId(), kind: "delete", label: "Removing routes and scheduling storage cleanup", state: "running", updated_at: Date.now() }];
        found.hosts.forEach((h) => { h.active = false; });
        return clone(found);
      }
      case "publish.sites.retry_cleanup": {
        const found = ref(raw as SiteRef);
        found.site.deleting_error = null;
        found.pending_operations = [];
        state.sites.delete(found.site.id);
        return clone(found);
      }
      case "publish.sites.suspend": {
        const found = ref(raw as SiteRef);
        found.site.suspended = true;
        return clone(found);
      }
      case "publish.sites.unsuspend": {
        const found = ref(raw as SiteRef);
        found.site.suspended = false;
        return clone(found);
      }
      case "publish.deploy.start": {
        const p = raw as Methods["publish.deploy.start"]["params"];
        const found = ref(p);
        const existing = [...state.sessions.values()].find((s) => s.session.site_id === p.site && s.session.start_operation_id === p.operation_id);
        if (existing) return clone(existing);
        const files = p.files ?? [];
        if (!p.manifest && !files.length) throw new HostError("publish.empty_manifest", "Choose at least one file.");
        const id = newId<"UploadSessionRow">();
        const now = Date.now();
        const complete = !p.manifest;
        const session: DeploySession = {
          id, site_id: p.site, kind: p.kind, state: "collecting", start_operation_id: p.operation_id, created_at: now, updated_at: now,
          expires_at: now + DAY, absolute_expires_at: now + 7 * DAY, manifest_complete: complete,
          manifest_hash: p.manifest?.hash ?? manifestDigest(files), file_count: p.manifest?.file_count ?? files.length,
          original_bytes: p.manifest?.original_bytes ?? files.reduce((sum, file) => sum + file.size, 0), uploaded_files: 0, uploaded_bytes: 0,
          release_id: null, message: p.message ?? "", target_channel: p.target_channel ?? null, promote: p.promote ?? false, promotion_applied: false, last_error: null,
        };
        const details = { session, specs: files, chunks: new Map<number, FileSpec[]>(), missing: complete ? instructions(files, id) : [], files: files.map((f) => ({ ...f, state: "pending" as const, attempt: "mock-attempt-1", last_error: null })) };
        state.sessions.set(id, details);
        state.uploaded.set(id, new Map());
        found.pending_operations = [{ id, kind: "deploy", label: `Uploading ${session.file_count} files`, state: "running", updated_at: now }];
        return publicSession(details);
      }
      case "publish.deploy.put_chunk": {
        const p = raw as Methods["publish.deploy.put_chunk"]["params"];
        const found = sessionDetails(p, p.session);
        found.chunks.set(p.index, p.files);
        return publicSession(found);
      }
      case "publish.deploy.close_manifest": {
        const p = raw as Methods["publish.deploy.close_manifest"]["params"];
        const found = sessionDetails(p, p.session);
        found.specs = [...found.chunks.entries()].sort(([a], [b]) => a - b).flatMap(([, files]) => files);
        found.session.manifest_complete = true;
        found.files = found.specs.map((f) => ({ ...f, state: "pending" as const, attempt: "mock-attempt-1", last_error: null }));
        found.missing = instructions(found.specs, found.session.id);
        return publicSession(found);
      }
      case "publish.deploy.list": {
        const p = raw as SiteRef;
        ref(p);
        return { items: [...state.sessions.values()].filter((s) => s.session.site_id === p.site).map((s) => clone(s.session)), next: null };
      }
      case "publish.deploy.get": {
        const p = raw as Methods["publish.deploy.get"]["params"];
        return publicSession(sessionDetails(p, p.session));
      }
      case "publish.upload.finish": {
        const p = raw as Methods["publish.upload.finish"]["params"];
        const found = sessionDetails(p, p.session);
        const file = found.files.find((f) => f.path === p.path);
        const spec = found.specs.find((f) => f.path === p.path);
        if (!file || !spec) throw new HostError("publish.file_not_in_manifest", "This file does not belong to the upload manifest.");
        file.state = "ready";
        file.attempt = p.attempt;
        file.last_error = null;
        found.missing = found.missing.filter((f) => f.path !== p.path);
        found.session.uploaded_files = found.files.filter((f) => f.state === "ready").length;
        found.session.uploaded_bytes = found.specs.filter((s) => found.files.find((f) => f.path === s.path)?.state === "ready").reduce((sum, s) => sum + s.size, 0);
        found.session.updated_at = Date.now();
        return publicSession(found);
      }
      case "publish.deploy.abort": {
        const p = raw as Methods["publish.deploy.abort"]["params"];
        const found = sessionDetails(p, p.session);
        found.session.state = "abandoned";
        found.session.last_error = "Cancelled locally; no channel was changed.";
        return publicSession(found);
      }
      case "publish.deploy.finalize": {
        const p = raw as Methods["publish.deploy.finalize"]["params"];
        const site = ref(p);
        const found = sessionDetails(p, p.session);
        if (found.session.release_id) return clone(releaseDetails(p, found.session.release_id));
        if (found.files.some((f) => f.state !== "ready")) throw new HostError("publish.upload_incomplete", "Finish every missing file before finalizing.");
        found.session.state = "finalized";
        const release = makeRelease(site, found.specs, found.session.kind, found.session.message, "preparing");
        const details = detailsForRelease(site, release, found.specs);
        state.releases.get(p.site)?.unshift(details);
        site.releases = (state.releases.get(p.site) ?? []).map((item) => item.release);
        found.session.release_id = release.id;
        site.pending_operations = [{ id: release.id, kind: "prepare", label: `Preparing release #${release.number}`, state: "running", updated_at: Date.now() }];
        syncSite(site);
        return clone(details);
      }
      case "publish.releases.list": {
        const p = raw as Methods["publish.releases.list"]["params"];
        ref(p);
        return { items: (state.releases.get(p.site) ?? []).filter((r) => !p.status || r.release.status === p.status).map((r) => clone(r.release)), next: null };
      }
      case "publish.releases.get": {
        const p = raw as Methods["publish.releases.get"]["params"];
        const details = releaseDetails(p, p.release);
        if (details.release.status === "ready") ref(p).pending_operations = [];
        ref(p).releases = (state.releases.get(p.site) ?? []).map((item) => item.release);
        syncSite(ref(p));
        return clone(details);
      }
      case "publish.releases.files": {
        const p = raw as Methods["publish.releases.get"]["params"] & { after?: string | null; count?: number };
        const details = releaseDetails(p, p.release);
        let items = details.files.items;
        if (p.after) items = items.filter((file) => file.path > p.after!);
        return clone(items.slice(0, p.count ?? 500));
      }
      case "publish.releases.manifest": {
        const p = raw as Methods["publish.releases.manifest"]["params"];
        const details = releaseDetails(p, p.release);
        return { release: details.release.id, manifest_hash: details.release.manifest_hash, files: details.files.items.map(({ path, sha256, size, content_type }) => ({ path, sha256, size, content_type })), download_url: null };
      }
      case "publish.releases.retry_prepare": {
        const p = raw as Methods["publish.releases.retry_prepare"]["params"];
        const details = releaseDetails(p, p.release);
        details.release.status = "preparing";
        details.release.last_error = null;
        details.release.created_at = Date.now();
        details.release.prepare_attempts += 1;
        details.release.prepared_files = 0;
        return clone(details);
      }
      case "publish.releases.delete": {
        const p = raw as Methods["publish.releases.delete"]["params"];
        const details = releaseDetails(p, p.release);
        if (details.channels.length || details.release.retention.keep) throw new HostError("publish.release_retained", "A channel or retention rule protects this release.");
        state.releases.set(p.site, (state.releases.get(p.site) ?? []).filter((r) => r.release.id !== p.release));
        syncSite(ref(p));
        return null;
      }
      case "publish.channels.list": return clone(ref(raw as SiteRef).channels);
      case "publish.channels.create": {
        const p = raw as Methods["publish.channels.create"]["params"];
        const site = ref(p);
        if (p.name === "live" || site.channels.some((c) => c.name === p.name)) throw new HostError("publish.channel_claimed", "Choose another preview name.");
        const preview = channel(p.site, p.name, `${p.name}--${site.site.slug}.${state.settings.base_domain}`, null, p.expires_at, Date.now());
        site.channels.push(preview);
        return clone(preview);
      }
      case "publish.channels.update": {
        const p = raw as Methods["publish.channels.update"]["params"];
        const found = channelOf(ref(p), p.channel);
        revision(p.expected_revision, found.revision);
        found.expires_at = p.expires_at;
        found.preview_grace_until = p.expires_at + DAY;
        found.revision += 1;
        found.updated_at = Date.now();
        return clone(found);
      }
      case "publish.channels.promote":
      case "publish.channels.rollback": {
        const p = raw as Methods["publish.channels.promote"]["params"];
        const site = ref(p);
        const found = channelOf(site, p.channel);
        revision(p.expected_revision, found.revision);
        const release = releaseDetails(p, p.release);
        if (release.release.status !== "ready") throw new HostError("publish.release_not_ready", "Only a ready release can be promoted.");
        const previous = found.release_id;
        found.release_id = release.release.id;
        found.release_number = release.release.number;
        found.revision += 1;
        found.updated_at = Date.now();
        found.last_operation_key = p.operation_id;
        site.site.route_revision += 1;
        site.route_revision = site.site.route_revision;
        site.releases = (state.releases.get(p.site) ?? []).map((item) => item.release);
        syncSite(site);
        return { channel: clone(found), release: clone(release.release), previous_release_id: previous, route_revision: site.site.route_revision, rollback: method.endsWith("rollback") };
      }
      case "publish.channels.delete": {
        const p = raw as Methods["publish.channels.delete"]["params"];
        const site = ref(p);
        const found = channelOf(site, p.channel);
        if (found.kind === "live") throw new HostError("publish.live_required", "The live channel cannot be deleted.");
        revision(p.expected_revision, found.revision);
        site.channels = site.channels.filter((c) => c.id !== p.channel);
        return null;
      }
      case "publish.config.get": {
        const site = ref(raw as SiteRef);
        return configOf(site);
      }
      case "publish.config.validate": {
        const p = raw as Methods["publish.config.validate"]["params"];
        return validateConfig(p.config);
      }
      case "publish.config.save_draft": {
        const p = raw as Methods["publish.config.save_draft"]["params"];
        const site = ref(p);
        revision(p.expected_revision, site.site.config_revision);
        const validation = validateConfig(p.config);
        if (!validation.valid) throw new HostError("publish.invalid_config", "Fix configuration errors before saving.");
        site.site.draft_config = clone(p.config);
        site.site.config_revision += 1;
        site.config_revision = site.site.config_revision;
        return configOf(site);
      }
      case "publish.config.apply": {
        const p = raw as Methods["publish.config.apply"]["params"];
        const site = ref(p);
        revision(p.expected_revision, site.site.config_revision);
        const live = site.live;
        if (!live || live.release_id !== p.source_release) throw new HostError("publish.channel_changed", "Live changed. Reload before applying this draft.");
        revision(p.expected_channel_revision, live.revision);
        const source = releaseDetails(p, p.source_release);
        site.site.draft_config = clone(p.config);
        site.site.config_revision += 1;
        site.config_revision = site.site.config_revision;
        const release = makeRelease(site, source.files.items, "config", `Apply configuration to release #${source.release.number}`, "preparing");
        release.config = clone(p.config);
        release.source_release_id = source.release.id;
        const details = detailsForRelease(site, release, source.files.items);
        state.releases.get(p.site)?.unshift(details);
        site.releases = (state.releases.get(p.site) ?? []).map((item) => item.release);
        syncSite(site);
        return clone(details);
      }
      case "publish.domains.list": return clone(ref(raw as SiteRef).domains);
      case "publish.domains.add": {
        const p = raw as Methods["publish.domains.add"]["params"];
        const site = ref(p);
        const domain = makeDomain(p.site, p.hostname, site.channels[0]?.hostname ?? site.site.default_hostname);
        site.domains.push(domain);
        return clone(domain);
      }
      case "publish.domains.verify": {
        const p = raw as Methods["publish.domains.verify"]["params"];
        const site = ref(p);
        const domain = domainOf(site, p.domain);
        domain.status = "verifying";
        domain.verification.ownership_verified = true;
        domain.verification.route_verified = true;
        domain.last_checked_at = Date.now();
        domain.certificate_state = "active";
        domain.certificate_expires_at = Date.now() + 89 * DAY;
        domain.status = "active";
        domain.last_error = null;
        site.hosts.push({ hostname: domain.hostname, url: domain.url, kind: "custom", active: true });
        site.domain_problem = false;
        return clone(domain);
      }
      case "publish.domains.retry": {
        const p = raw as Methods["publish.domains.retry"]["params"];
        const domain = domainOf(ref(p), p.domain);
        domain.status = "verifying";
        domain.certificate_state = "issuing";
        domain.attempts += 1;
        domain.last_error = null;
        return clone(domain);
      }
      case "publish.domains.set_primary": {
        const p = raw as Methods["publish.domains.set_primary"]["params"];
        const domain = domainOf(ref(p), p.domain);
        domain.redirect_to_domain_id = p.redirect_to;
        return clone(domain);
      }
      case "publish.domains.remove": {
        const p = raw as Methods["publish.domains.remove"]["params"];
        const site = ref(p);
        const domain = domainOf(site, p.domain);
        site.domains = site.domains.filter((d) => d.id !== p.domain);
        site.hosts = site.hosts.filter((h) => h.hostname !== domain.hostname);
        return null;
      }
      case "publish.usage.get": {
        const site = ref(raw as SiteRef);
        return clone(usage(site));
      }
      case "publish.analytics.get": {
        const p = raw as Methods["publish.analytics.get"]["params"];
        ref(p);
        return clone(analytics(p.from, p.to, ref(p)));
      }
      case "publish.settings.get": return clone(state.settings);
      case "publish.settings.update": {
        const p = raw as Methods["publish.settings.update"]["params"];
        state.settings = clone(p.settings);
        return clone(state.settings);
      }
      default: throw new HostError("method.not_found", `Mock method is not implemented: ${method}`);
    }
  }) as Host["call"];

  const call = (async (method: string, raw: unknown, scoped?: SpaceId | SpaceId[]): Promise<any> => {
    // Translate UI-form mock requests to raw method names/fields before the existing state machine.
    const map: Record<string,string> = {"publish.sites.move":"publish.sites.move_space","publish.domains.retry":"publish.domains.retry","publish.domains.set_primary":"publish.domains.set_primary"};
    let input=raw as Record<string,unknown>;
    if (method === "publish.releases.list") {
      const p = input as unknown as { site: SiteId; after: string | null; count: number };
      const rows = (state.releases.get(p.site) ?? []).map((r) => r.release).sort((a, b) => b.number - a.number);
      const filtered = p.after ? rows.filter((r) => r.number < Number(p.after)) : rows;
      return filtered.slice(0, p.count).map(rawRelease);
    }
    if (method === "publish.releases.files") {
      const p = input as unknown as { site: SiteId; release: string; after: string | null; count: number };
      const details = releaseDetails({ site: p.site, space: state.sites.get(p.site)?.site.space ?? "" as SpaceId }, p.release);
      let items = details.files.items;
      if (p.after) items = items.filter((file) => file.path > p.after!);
      return clone(items.slice(0, p.count));
    }
    if (method === "publish.releases.get") {
      const p = input as unknown as { site: SiteId; release: string };
      const details = releaseDetails({ site: p.site, space: state.sites.get(p.site)?.site.space ?? "" as SpaceId }, p.release);
      return { release: rawRelease(details.release), files: details.files.items.slice(0, 200) };
    }
    if (method === "publish.usage.get") return rawUsage(usage(ref({ ...input, space: input.space ?? state.sites.get(input.site as SiteId)?.site.space } as SiteRef)));
    if (method === "publish.overview") {
      const sites = [...state.sites.values()].filter((s) => spaces.some((space) => space.id === s.site.space));
      return { sites: sites.map(rawSite), base_domain: state.settings.base_domain, can_manage_domains: true, limits: state.settings.limits, storage_bytes: sites.reduce((n, s) => n + s.storage_bytes, 0), requests_30d: sites.reduce((n, s) => n + s.month_egress_bytes, 0), response_bytes_30d: sites.reduce((n, s) => n + s.month_egress_bytes, 0) };
    }
    if (method === "publish.sites.move") input={...input,space:(input as unknown as SiteRef).space??state.sites.get(input.site as SiteId)?.site.space};
    if (["publish.deploy.start","publish.deploy.put_chunk","publish.deploy.close_manifest","publish.deploy.get","publish.upload.finish","publish.deploy.abort","publish.deploy.finalize","publish.releases.list","publish.releases.get","publish.releases.files","publish.releases.delete","publish.releases.retry_prepare","publish.channels.list","publish.channels.create","publish.channels.update","publish.channels.promote","publish.channels.delete","publish.config.get","publish.config.validate","publish.config.save_draft","publish.config.apply","publish.domains.list","publish.domains.add","publish.domains.verify","publish.domains.retry","publish.domains.set_primary","publish.domains.remove","publish.sites.rename","publish.sites.move","publish.sites.set_enabled","publish.sites.delete","publish.sites.retry_cleanup","publish.usage.get"].includes(method)) {
      input={...input,space:input.space??state.sites.get(input.site as SiteId)?.site.space};
      if (method === "publish.deploy.start") input={...input,target_channel:input.channel??undefined,files:input.files as FileSpec[]};
      if (method === "publish.deploy.put_chunk") input={...input,session:input.upload,sha256:input.hash};
      if (["publish.deploy.close_manifest","publish.deploy.get","publish.deploy.abort","publish.deploy.finalize"].includes(method)) input={...input,session:input.upload};
      if (method === "publish.upload.finish") input={...input,session:input.upload,attempt:input.attempt};
      if (["publish.releases.get","publish.releases.delete","publish.releases.retry_prepare","publish.releases.files"].includes(method)) input={...input,release:input.release};
      if (method === "publish.releases.list") input={...input,status:undefined};
      if (method === "publish.channels.promote") input={...input,operation_id:input.operation_id};
      if (["publish.config.validate","publish.config.save_draft","publish.config.apply"].includes(method)) input={...input,config:coreConfig(input.config as never),expected_revision:input.expected_revision??input.expected_config_revision};
      if (method === "publish.domains.retry") input={...input,domain:input.domain};
    }
    const result=await (viewCall as (method: string, raw: unknown, scoped?: SpaceId | SpaceId[]) => Promise<unknown>)(map[method]??method,input,scoped);
    if (method === "publish.sites.get") return rawDetails(result as SiteDetails);
    if (method === "publish.sites.create") return rawDetails(result as SiteDetails);
    if (method === "publish.sites.rename") return rawSite({...state.sites.get((result as SiteDetails).site?.id??input.site as SiteId)!});
    if (method === "publish.sites.move") return rawSite(result as SiteDetails);
    if (method === "publish.sites.set_enabled") return rawSite(result as SiteDetails);
    if (method === "publish.sites.delete") return null;
    if (method === "publish.sites.retry_cleanup") return rawDetails(result as SiteDetails);
    if (method === "publish.sites.suspend") return rawSite(result as SiteDetails);
    if (["publish.deploy.start","publish.deploy.close_manifest","publish.deploy.get","publish.upload.finish"].includes(method)) return rawSession(result as DeploySessionDetails);
    if (method === "publish.deploy.list") return (result as Page<DeploySession>).items.map((u)=>rawSession({session:u,missing:[],files:[]}));
    if (method === "publish.deploy.finalize"||method === "publish.releases.retry_prepare") return rawRelease((result as ReleaseDetails).release);
    if (method === "publish.releases.list") return (result as Page<ReleaseRow>).items.map(rawRelease);
    if (method === "publish.releases.get") {const r=result as ReleaseDetails;return {release:rawRelease(r.release),files:r.files.items};}
    if (method === "publish.releases.files") return result;
    if (method === "publish.channels.list") return (result as ChannelInfo[]).map(rawChannel);
    if (["publish.channels.create","publish.channels.update"].includes(method)) return rawChannel(result as ChannelInfo);
    if (method === "publish.channels.promote") return rawChannel((result as PromotionResult).channel);
    if (method === "publish.config.get"||method === "publish.config.save_draft") return rawConfig(result as ConfigDetails);
    if (method === "publish.config.apply") return rawRelease((result as ReleaseDetails).release);
    if (method === "publish.domains.list") return (result as DomainInfo[]).map(rawDomain);
    if (["publish.domains.add","publish.domains.verify","publish.domains.retry","publish.domains.set_primary"].includes(method)) return rawDomain(result as DomainInfo);
    if (method === "publish.usage.get") return rawUsage(result as UsageDetails);
    if (method === "publish.settings.get") return {base_domain:state.settings.base_domain,limits:state.settings.limits};
    if (method === "publish.settings.update") return {base_domain:state.settings.base_domain,limits:state.settings.limits};
    return result;
  });

  return {
    call,
    canWorkOffline: false,
    stream: async () => { throw new HostError("offline", "The development mock does not provide streams."); },
    onChange: () => () => {},
    openFile: (url) => { if (typeof window !== "undefined") window.open(url, "_blank", "noopener,noreferrer"); },
    readFile: async () => new Blob(["Publish mock file"], { type: "text/plain" }),
    sendFile: async (_to, file, progress, stop) => {
      for (let part = 0; part <= 4; part += 1) {
        if (stop?.aborted) throw new HostError("cancelled", "Upload cancelled.");
        await wait(45);
        progress(part / 4);
      }
      if (!file) throw new HostError("file.missing", "Select the file again.");
    },
    openPage: (address, instead) => {
      if (typeof window === "undefined" || !/^https?:\/\//.test(address)) return;
      if (instead) window.location.assign(address);
      else window.open(address, "_blank", "noopener,noreferrer");
    },
  };
}

function revision(expected: number, actual: number) {
  if (expected !== actual) throw new HostError("publish.revision_conflict", "This changed elsewhere. Reload and try again.");
}


/** Raw Rust-shaped responses. `createPublishClient` converts these exactly as it does production. */
function rawSite(site: SiteDetails): ServerSite {
  const s = site.site;
  return { id: s.id, space: s.space, name: s.name, slug: s.slug, default_url: `https://${s.default_hostname}`, status: s.status, suspended: s.suspended, draft_config: wireConfig(s.draft_config), live_release: site.live_release?.id ?? null, live_number: site.live_release?.number ?? null, release_count: site.release_count, storage_bytes: site.storage_bytes, next_release_number: s.next_release_number, deleting_error: s.deleting_error, route_revision: s.route_revision, config_revision: s.config_revision, created_by: s.created_by, created_at: s.created_at, updated_at: s.updated_at };
}
function rawChannel(c: ChannelInfo): ServerChannel { return { id: c.id, site: c.site_id, name: c.name, kind: c.kind, url: c.url, hostname: c.hostname, release: c.release_id, release_number: c.release_number, revision: c.revision, expires_at: c.expires_at, grace_until: c.preview_grace_until, created_by: c.created_by, created_at: c.created_at, updated_at: c.updated_at }; }
function rawRelease(r: ReleaseRow): ServerRelease { return { id: r.id, site: r.site_id, number: r.number, status: r.status, source: r.source, source_release: r.source_release_id, message: r.message, config: wireConfig(r.config), config_hash: r.config_hash, manifest_hash: r.manifest_hash, file_count: r.file_count, original_bytes: r.original_bytes, gzip_bytes: r.gzip_bytes, brotli_bytes: r.brotli_bytes, created_by: r.created_by, created_at: r.created_at, ready_at: r.ready_at, failed_at: r.failed_at, error: r.last_error, prepare_attempts: r.prepare_attempts, channels: [], protected: r.retention.keep, promotion_applied: false, promotion_error: null, prepared_files: r.prepared_files, created_by_name: r.created_by_name, api_key_name: r.api_key_name }; }
function rawDomain(d: DomainInfo): ServerDomain { return { id: d.id, site: d.site_id, hostname: d.hostname, status: d.status, certificate_state: d.certificate_state, certificate_expires_at: d.certificate_expires_at, txt_name: d.verification.txt_name, txt_value: d.verification.txt_value, cname_target: d.verification.cname_value ?? "", ownership_verified: d.verification.ownership_verified, route_verified: d.verification.route_verified, redirect_to: d.redirect_to_domain_id, pending_expires_at: d.pending_claim_expires_at, last_checked_at: d.last_checked_at, next_attempt_at: d.next_attempt_at, attempts: d.attempts, last_error: d.last_error, created_by: d.created_by, created_at: d.created_at }; }
function rawDetails(s: SiteDetails): ServerSiteDetails { return { site: rawSite(s), channels: s.channels.map(rawChannel), domains: s.domains.map(rawDomain), recent_releases: s.releases.map(rawRelease), uploads: [] }; }
function rawSession(s: DeploySessionDetails): ServerUpload { const u=s.session;return { id:u.id,site:u.site_id,kind:u.kind,state:u.state,operation_id:u.start_operation_id,manifest_complete:u.manifest_complete,manifest_hash:u.manifest_hash,file_count:u.file_count,original_bytes:u.original_bytes,uploaded_files:u.uploaded_files,uploaded_bytes:u.uploaded_bytes,files:s.files.map(f=>({path:f.path,sha256:f.sha256,size:f.size,content_type:f.content_type??"application/octet-stream",state:f.state,attempt:String(f.attempt)})),missing:s.missing.map(m=>({path:m.path,sha256:m.sha256,size:m.size,attempt:String(m.attempt),link:m.upload})),release:u.release_id,error:u.last_error,message:u.message,channel:u.target_channel,promote:u.promote,created_at:u.created_at,updated_at:u.updated_at,expires_at:u.expires_at}; }
function rawUsage(u: UsageDetails): ServerUsage { return { site: null, storage_bytes:u.storage_bytes,unique_object_bytes:u.storage_bytes,original_bytes:u.original_bytes,gzip_bytes:u.gzip_bytes,brotli_bytes:u.brotli_bytes,reserved_bytes:u.reserved_bytes,release_count:u.release_count,month_response_bytes:u.month_egress_bytes,month_request_count:u.month_requests,request_count:u.month_requests,response_bytes:u.month_egress_bytes,deploy_upload_bytes:0,approximate:false,points:u.series.map(p=>({bucket:p.at,requests:p.requests,response_bytes:p.response_bytes,status_2xx:p.requests,status_3xx:0,status_4xx:0,status_5xx:0,cache_hits:0})),channels:[] }; }
function rawConfig(c: ConfigDetails) { return { draft:wireConfig(c.draft),live:c.live?wireConfig(c.live):null,live_release:c.live_release?.id??null,config_revision:c.config_revision }; }
function publicSession(value: MockState["sessions"] extends Map<string, infer T> ? T : never): DeploySessionDetails {
  return clone({ session: value.session, missing: value.missing, files: value.files });
}

function manifestDigest(files: FileSpec[]) {
  let value = 2166136261;
  for (const char of files.map((f) => `${f.path}:${f.sha256}:${f.size}`).join("|")) value = Math.imul(value ^ char.charCodeAt(0), 16777619);
  return (value >>> 0).toString(16).padStart(8, "0").repeat(8);
}

function instructions(files: FileSpec[], session: SessionId) {
  return files.map((file) => ({ path: file.path, sha256: file.sha256, size: file.size, attempt: "mock-attempt-1", expires_at: Date.now() + HOUR, upload: { url: `mock-upload://${session}/${encodeURIComponent(file.path)}`, headers: [] as [string, string][] } }));
}

function channel(site_id: SiteId, name: string, hostname: string, release: ReleaseRow | null, expires_at: number | null, now: number): ChannelInfo {
  return { id: newId<"ChannelRow">(), site_id, name, kind: name === "live" ? "live" : "preview", hostname, url: `https://${hostname}`, release_id: release?.id ?? null, release_number: release?.number ?? null, revision: 0, expires_at, preview_grace_until: expires_at === null ? null : expires_at + DAY, last_actor: release?.created_by ?? null, last_actor_name: release?.created_by_name ?? null, last_operation_key: null, created_by: newId<"User">(), created_by_name: "Avery Stone", created_at: now - 20 * DAY, updated_at: now - HOUR };
}

function seed(spaces: Space[]): MockState {
  const now = Date.now();
  const one = spaces[0] ?? { id: newId<"Space">(), name: "Product" };
  const two = spaces[1] ?? one;
  const base = "publish.example.com";
  const settings: MockState["settings"] = { base_domain: base, max_sites: 100, max_files_per_deploy: 20_000, max_file_bytes: 100 * 1024 * 1024, max_deploy_bytes: 1024 * 1024 * 1024, max_previews_per_site: 20, max_domains_per_site: 10, preview_expiry_options_seconds: [3600, 86400, 7 * 86400, 30 * 86400], storage_quota_bytes: 50 * 1024 ** 3, monthly_egress_quota_bytes: 500 * 1024 ** 3, limits: { sites: 100, files_per_release: 20_000, file_bytes: 100 * 1024 * 1024, release_bytes: 1024 * 1024 * 1024, channels: 20, active_uploads: 5, workspace_bytes: 50 * 1024 ** 3 } };
  const sites = new Map<SiteId, SiteDetails>();
  const releases = new Map<SiteId, ReleaseDetails[]>();
  const definitions = [
    { name: "Northstar", slug: "northstar", space: one, files: 148, bytes: 18_420_110, egress: 84_200_000_000, releases: 12, domain: true },
    { name: "Field notes", slug: "field-notes", space: one, files: 42, bytes: 4_192_080, egress: 2_840_000_000, releases: 5, domain: false },
    { name: "Studio portfolio", slug: "studio", space: two, files: 264, bytes: 81_420_980, egress: 28_600_000_000, releases: 8, domain: true },
    { name: "Launch preview", slug: "launch", space: two, files: 0, bytes: 0, egress: 0, releases: 0, domain: false },
  ];
  for (const [index, definition] of definitions.entries()) {
    const id = `01PUBLISH${String(index + 1).padStart(18, "0")}` as SiteId;
    const created = now - (index + 4) * 30 * DAY;
    const site: SiteDetails["site"] = { id, space: definition.space.id, name: definition.name, slug: definition.slug, default_hostname: `${definition.slug}.${base}`, status: index === 3 ? "disabled" : "active", suspended: false, draft_config: clone(DEFAULT_CONFIG), route_revision: definition.releases + 2, next_release_number: definition.releases + 1, config_revision: 3, retention: { keep: false, retain_until: null }, created_by: newId<"User">(), created_at: created, updated_at: now - index * HOUR, deleting_error: null };
    site.draft_config.not_found = "/404.html";
    const live = channel(id, "live", site.default_hostname, null, null, now);
    const details: SiteDetails = { site, space_name: definition.space.name, live, live_release: null, last_release: null, release_count: definition.releases, storage_bytes: definition.bytes * 1.8, month_egress_bytes: definition.egress, failed_deploys: index === 1 ? 1 : 0, domain_problem: index === 2, hosts: [{ hostname: site.default_hostname, url: `https://${site.default_hostname}`, kind: "live", active: definition.releases > 0 && site.status === "active" }], releases: [], channels: [live], domains: [], pending_operations: [], route_revision: site.route_revision, config_revision: site.config_revision };
    const list: ReleaseDetails[] = [];
    for (let n = definition.releases; n >= Math.max(1, definition.releases - 3); n -= 1) {
      const status = index === 1 && n === definition.releases ? "failed" : index === 0 && n === definition.releases - 2 ? "preparing" : "ready";
      const specs = sampleFiles(definition.files || 1, definition.bytes || 1200);
      const release = makeRelease(details, specs, index % 2 ? "zip" : "folder", n === definition.releases ? "Latest production build" : `Content and asset update ${n}`, status, n, now - (definition.releases - n + 1) * 2 * DAY);
      const item = detailsForRelease(details, release, specs);
      list.push(item);
    }
    const latestReady = list.find((r) => r.release.status === "ready")?.release ?? null;
    live.release_id = latestReady?.id ?? null;
    live.release_number = latestReady?.number ?? null;
    if (index === 0) {
      const preview = channel(id, "design-review", `design-review--${site.slug}.${base}`, latestReady, now + 3 * DAY + 4 * HOUR, now - 4 * DAY);
      preview.created_by_name = "Mika Chen";
      details.channels.push(preview);
      const domain = makeDomain(id, "www.northstar.dev", site.default_hostname);
      domain.status = "active";
      domain.certificate_state = "active";
      domain.verification.ownership_verified = true;
      domain.verification.route_verified = true;
      domain.certificate_expires_at = now + 72 * DAY;
      details.domains.push(domain);
      details.hosts.push({ hostname: domain.hostname, url: domain.url, kind: "custom", active: true });
    } else if (index === 2) {
      const domain = makeDomain(id, "studio.example.org", site.default_hostname);
      domain.status = "failed";
      domain.certificate_state = "failed";
      domain.last_error = "The CNAME currently points to another service. Update it, then retry verification.";
      domain.verification.ownership_verified = true;
      details.domains.push(domain);
    }
    details.releases = list.map((r) => r.release);
    releases.set(id, list);
    syncSite(details);
    sites.set(id, details);
  }
  return { sites, releases, sessions: new Map(), uploaded: new Map(), settings };
}

function sampleFiles(count: number, bytes: number): FileSpec[] {
  const names = ["/index.html", "/assets/index-Bx72pQ.js", "/assets/index-C91aLm.css", "/favicon.svg", "/404.html", "/images/hero.avif", "/robots.txt"];
  const size = Math.max(1, Math.floor(bytes / Math.max(1, count)));
  return Array.from({ length: Math.max(1, count) }, (_, i) => ({ path: names[i] ?? `/assets/chunk-${String(i).padStart(4, "0")}.js`, sha256: hash(i + 17), size: i === 0 ? Math.max(size, bytes - size * (count - 1)) : size, content_type: names[i]?.endsWith(".html") || i === 0 ? "text/html" : names[i]?.endsWith(".css") ? "text/css" : "application/javascript" }));
}

function makeRelease(site: SiteSummary, specs: FileSpec[], source: ReleaseRow["source"], message: string, status: ReleaseRow["status"], number?: number, at = Date.now()): ReleaseRow {
  const n = number ?? site.site.next_release_number++;
  const id = newId<"ReleaseRow">();
  const bytes = specs.reduce((sum, f) => sum + f.size, 0);
  return { id, site_id: site.site.id, number: n, status, source, source_release_id: null, message, config: clone(site.site.draft_config), config_hash: manifestDigest([{ path: "/config", sha256: hash(n), size: n }]), manifest_hash: manifestDigest(specs), file_count: specs.length, original_bytes: bytes, gzip_bytes: Math.round(bytes * 0.38), brotli_bytes: Math.round(bytes * 0.31), created_by: newId<"User">(), created_by_name: "Avery Stone", api_key_name: null, created_at: at, ready_at: status === "ready" ? at + 8_000 : null, failed_at: status === "failed" ? at + 4_000 : null, last_error: status === "failed" ? "Brotli preparation ran out of time. Retry preparation; the uploaded files are intact." : null, prepare_attempts: status === "failed" ? 2 : 1, prepare_deadline: at + DAY, prepared_files: status === "ready" ? specs.length : status === "preparing" ? Math.floor(specs.length * 0.62) : specs.length, reserved_bytes: status === "preparing" ? Math.round(bytes * 0.3) : 0, retention: { keep: n === 1, retain_until: null } };
}

function detailsForRelease(site: SiteDetails, release: ReleaseRow, specs: FileSpec[]): ReleaseDetails {
  const files: ReleaseFile[] = specs.map((file) => ({ ...file, content_type: file.content_type || "application/octet-stream", compression_done: release.status !== "preparing", gzip_size: Math.round(file.size * 0.4), brotli_size: Math.round(file.size * 0.33) }));
  const channels = site.channels.filter((c) => c.release_id === release.id);
  return { release, files: { items: files, next: null }, channels: clone(channels), live: site.live ? clone(site.live) : null, prepare_progress: release.file_count ? release.prepared_files / release.file_count : 0 };
}

function syncSite(site: SiteDetails) {
  site.live = site.channels.find((c) => c.kind === "live") ?? null;
  site.live_release = site.releases.find((r) => r.id === site.live?.release_id) ?? null;
  site.last_release = site.releases[0] ?? null;
  site.release_count = site.releases.length;
  site.storage_bytes = site.releases.reduce((sum, r) => sum + r.original_bytes, 0);
  site.failed_deploys = site.releases.filter((r) => r.status === "failed").length;
  site.hosts = site.hosts.map((h) => h.kind === "live" ? { ...h, active: site.site.status === "active" && !!site.live_release } : h);
}

function makeDomain(site_id: SiteId, hostname: string, target: string): DomainInfo {
  return { id: newId<"DomainRow">(), site_id, hostname: hostname.toLowerCase(), url: `https://${hostname.toLowerCase()}`, status: "pending", redirect_to_domain_id: null, pending_claim_expires_at: Date.now() + DAY, verification: { txt_name: `_twodb-publish.${hostname.toLowerCase()}`, txt_value: `twodb-publish-verify=${newId().toLowerCase()}`, cname_name: hostname.toLowerCase(), cname_value: target, a_values: [], aaaa_values: [], ownership_verified: false, route_verified: false }, certificate_state: "pending", certificate_expires_at: null, attempts: 0, last_checked_at: null, next_attempt_at: null, last_error: null, created_by: newId<"User">(), created_at: Date.now() };
}

function channelOf(site: SiteDetails, id: string) {
  const found = site.channels.find((c) => c.id === id);
  if (!found) throw new HostError("publish.channel_not_found", "This channel no longer exists.");
  return found;
}
function domainOf(site: SiteDetails, id: string) {
  const found = site.domains.find((d) => d.id === id);
  if (!found) throw new HostError("publish.domain_not_found", "This domain no longer exists.");
  return found;
}
function configOf(site: SiteDetails): ConfigDetails {
  const liveRelease = site.releases.find((r) => r.id === site.live?.release_id) ?? null;
  return { draft: clone(site.site.draft_config), live: liveRelease ? clone(liveRelease.config) : null, live_release: liveRelease ? clone(liveRelease) : null, live_channel: site.live ? clone(site.live) : null, config_revision: site.site.config_revision, validation: validateConfig(site.site.draft_config) };
}
function validateConfig(config: Methods["publish.config.validate"]["params"]["config"]) {
  const issues = [...config.redirects.map((r) => ({ rule: r, prefix: "redirects" })), ...config.rewrites.map((r) => ({ rule: r, prefix: "rewrites" }))].flatMap(({ rule, prefix }) => {
    const rows = [];
    if (!rule.source.startsWith("/") || rule.source.includes("..")) rows.push({ path: `${prefix}.${rule.id}.source`, code: "invalid_path", message: "Use a safe path beginning with /.", severity: "error" as const });
    if (prefix === "rewrites" && !rule.destination.startsWith("/")) rows.push({ path: `${prefix}.${rule.id}.destination`, code: "external_rewrite", message: "Internal rewrites must target a path on this site.", severity: "error" as const });
    if (rule.source === rule.destination) rows.push({ path: `${prefix}.${rule.id}.destination`, code: "loop", message: "Source and destination must differ.", severity: "error" as const });
    return rows;
  });
  return { valid: !issues.some((i) => i.severity === "error"), issues, normalized: clone(config) };
}
function usage(site: SiteDetails): UsageDetails {
  const now = Date.now();
  return { storage_bytes: site.storage_bytes, original_bytes: site.releases.reduce((sum, r) => sum + r.original_bytes, 0), gzip_bytes: Math.round(site.storage_bytes * 0.4), brotli_bytes: Math.round(site.storage_bytes * 0.32), reserved_bytes: 0, release_count: site.release_count, current_period: new Date(now).toISOString().slice(0, 7), month_egress_bytes: site.month_egress_bytes, month_requests: Math.round(site.month_egress_bytes / 42_000), series: Array.from({ length: 30 }, (_, i) => ({ period: new Date(now - (29 - i) * DAY).toISOString().slice(0, 10), at: now - (29 - i) * DAY, requests: 18_000 + ((i * 7919) % 24_000), response_bytes: 620_000_000 + ((i * 91_731_901) % 1_800_000_000), deploy_upload_bytes: i % 6 === 0 ? 18_200_000 : 0, dedupe_saved_bytes: i % 6 === 0 ? 9_400_000 : 0, complete: i < 29 })) };
}
function analytics(from: number, to: number, site: SiteDetails): AnalyticsDetails {
  const duration = to - from;
  const step = duration <= 2 * DAY ? HOUR : DAY;
  const count = Math.max(1, Math.ceil(duration / step));
  const series = Array.from({ length: count }, (_, i) => {
    const requests = 300 + ((i * 977 + site.site.name.length * 113) % 2600);
    const status_5xx = i % 13 === 0 ? 3 : 0;
    const status_4xx = Math.round(requests * 0.018);
    const status_3xx = Math.round(requests * 0.04);
    return { at: from + i * step, requests, response_bytes: requests * (21_000 + (i % 5) * 1200), status_2xx: requests - status_3xx - status_4xx - status_5xx, status_3xx, status_4xx, status_5xx, cache_hits: Math.round(requests * 0.87), complete: from + (i + 1) * step < Date.now() - 5 * 60_000 };
  });
  const totals = series.reduce((all, p) => ({ requests: all.requests + p.requests, response_bytes: all.response_bytes + p.response_bytes, status_2xx: all.status_2xx + p.status_2xx, status_3xx: all.status_3xx + p.status_3xx, status_4xx: all.status_4xx + p.status_4xx, status_5xx: all.status_5xx + p.status_5xx, cache_hits: all.cache_hits + p.cache_hits }), { requests: 0, response_bytes: 0, status_2xx: 0, status_3xx: 0, status_4xx: 0, status_5xx: 0, cache_hits: 0 });
  return { from, to, timezone: "UTC", granularity: step === HOUR ? "hour" : "day", totals, series, channels: site.channels.filter((c) => c.release_id).map((c, i) => ({ channel: c.id, name: c.name, requests: Math.round(totals.requests * (i ? 0.08 : 0.92)), response_bytes: Math.round(totals.response_bytes * (i ? 0.08 : 0.92)) })), aggregation_delayed: series.some((p) => !p.complete) };
}
