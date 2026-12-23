import type { Generated, Kysely } from "kysely";

export interface ConsoleDb {
  console_config: { key: string; value_json: string; updated_at: string };
  console_user: { id: string; name: string; is_superadmin: number; created_at: string };
  workspace: { id: string; name: string; created_at: string };
  space: { id: string; workspace_id: string; name: string; created_at: string };
  workspace_member: { workspace_id: string; user_id: string; role: "owner" | "admin" | "member"; created_at: string };
  installed_plugin: {
    id: string;
    installation_id: string;
    name: string;
    version: string;
    source: string;
    artifact_digest: string;
    trust: "internal" | "external";
    manifest_json: string;
    permissions_json: string;
    status: string;
    desired_state: "running" | "stopped";
    desired_version: string;
    previous_version: string | null;
    active_generation: number;
    pg_role: string | null;
    pg_schema: string | null;
    pg_connection_string: string | null;
    data_key: string | null;
    created_at: string;
    updated_at: string;
    artifact_root: string | null;
    signature_key_id: string | null;
    provenance_json: string | null;
    restart_count: number;
    last_exit_code: number | null;
    last_exit_signal: string | null;
    last_started_at: string | null;
    /** 1 for the one plugin that holds the console's public catch-all claim; enforced by a partial unique index. */
    public_host: Generated<number>;
  };
  plugin_release: {
    id: string;
    plugin_id: string;
    generation: number;
    version: string;
    digest: string;
    source: string;
    artifact_root: string;
    manifest_json: string;
    permissions_json: string;
    signature_key_id: string | null;
    provenance_json: string;
    status: string;
    schema_version: number;
    created_at: string;
    activated_at: string | null;
  };
  delegated_grant: {
    id: string;
    workspace_id: string;
    source_plugin_id: string;
    target_plugin_id: string;
    method: string;
    on_behalf_of_user: number;
    created_by: string;
    created_at: string;
    revoked_at: string | null;
  };
  shared_preference: {
    scope: "workspace" | "user";
    workspace_id: string;
    user_id: string | null;
    key: string;
    value_json: string;
    revision: number;
    writer_plugin_id: string;
    updated_at: string;
  };
  notification: {
    id: string;
    user_id: string;
    workspace_id: string;
    plugin_id: string;
    kind: string;
    title: string;
    body: string;
    deep_link: string;
    read_at: string | null;
    created_at: string;
  };
  /** Wrapped data-encryption keys. The KEK derives from AUTH_SECRET (or TWODB_KEYRING_SECRET); only the newest `active` key encrypts. */
  keyring_key: { id: string; version: number; wrapped_key: string; status: "active" | "retired"; created_at: string; retired_at: string | null };
  /** Encrypted secrets: plugin-scoped (workspace_id '') or workspace-scoped, per plugin. */
  plugin_secret: {
    plugin_id: string;
    workspace_id: string;
    name: string;
    ciphertext: string;
    key_version: number;
    revision: number;
    updated_at: string;
  };
  /** Workspace API keys for the HTTP gateway. Only a SHA-256 hash of the secret is stored. */
  api_key: {
    id: string;
    workspace_id: string;
    name: string;
    prefix: string;
    key_hash: string;
    space_ids_json: string;
    plugin_ids_json: string;
    created_by: string;
    created_at: string;
    last_used_at: string | null;
    expires_at: string | null;
    revoked_at: string | null;
  };
  /** Short-lived, single-use PKCE grants for the Inkeep browser extension. Only hashes of codes/challenges are stored. */
  extension_auth_grant: {
    id: string;
    code_hash: string;
    challenge_hash: string;
    redirect_uri: string;
    workspace_id: string;
    user_id: string;
    client_name: string;
    /** Requested, consent-bound installed plugin ids; never changed by the exchange caller. */
    plugin_ids_json: string;
    created_at: string;
    expires_at: string;
    consumed_at: string | null;
  };
  audit_event: { id: string; actor_user_id: string | null; plugin_id: string | null; action: string; metadata_json: string; created_at: string };
  /** Console shell preferences (e.g. sidebar favourites), owned by the console itself rather than a plugin.
   *  Scoped to a user inside a workspace so they follow the user across devices. */
  console_preference: { user_id: string; workspace_id: string; key: string; value_json: string; updated_at: string };
}

export type ConsoleDatabase = Kysely<ConsoleDb>;
