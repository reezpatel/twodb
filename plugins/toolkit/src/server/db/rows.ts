/** Row shapes of toolkit's plugin database. `enabled`/`scope_all` are booleans in Postgres; rows read
 *  through @effect/sql come back as booleans — helpers accept `number | boolean` to stay compatible
 *  with the legacy app's number-typed rows. */

export interface McpServerRow {
  id: string;
  workspace_id: string;
  name: string;
  url: string;
  /** auto | http | sse */
  transport: string;
  headers_json: string;
  enabled: number | boolean;
  scope_mode: string;
  scope_all: number | boolean;
  scope_ids_json: string;
  agent_ids_json: string;
  created_at: string;
  updated_at: string;
}

export interface ConnectorInstanceRow {
  id: string;
  workspace_id: string;
  template_id: string;
  name: string;
  /** JSON object of fieldKey → value; secret fields encrypted by the host (AES-GCM envelope). */
  config_json: string;
  enabled: number | boolean;
  scope_mode: string;
  scope_all: number | boolean;
  scope_ids_json: string;
  agent_ids_json: string;
  health_status: string | null;
  health_error: string | null;
  health_checked_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface EventQueueRow {
  id: string;
  workspace_id: string;
  instance_id: string;
  name: string;
  created_by: string | null;
  created_at: string;
}

export interface EventQueueItemRow {
  id: string;
  queue_id: string;
  workspace_id: string;
  event: string;
  payload_json: string;
  status: string;
  created_at: string;
  delivered_at: string | null;
  attempts: number;
  lease_token: string | null;
  lease_expires_at: string | null;
}

export interface BroadcastRow {
  id: string;
  workspace_id: string;
  instance_id: string;
  event: string;
  payload_json: string;
  created_at: string;
}

export interface ConnectorStateRow {
  instance_id: string;
  workspace_id: string;
  state_json: string;
  updated_at: string;
}

export interface TwodbToolAccessRow {
  workspace_id: string;
  scope_type: string;
  scope_id: string;
  tools_json: string;
  updated_at: string;
}

