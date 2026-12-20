-- hub_schema_migration is created by the version gate before this script runs.

CREATE TABLE hub_workbench (
    id TEXT PRIMARY KEY,
    slug TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL,
    owner_user_id TEXT NOT NULL,
    database_count_limit INTEGER,
    database_bytes_limit INTEGER,
    physical_database_bytes_limit INTEGER,
    storage_bytes_limit INTEGER,
    max_object_bytes INTEGER,
    status TEXT NOT NULL CHECK(status IN ('active', 'suspended', 'deleting')),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    CHECK(database_count_limit IS NULL OR database_count_limit >= 0),
    CHECK(database_bytes_limit IS NULL OR database_bytes_limit >= 0),
    CHECK(physical_database_bytes_limit IS NULL OR physical_database_bytes_limit >= 0),
    CHECK(storage_bytes_limit IS NULL OR storage_bytes_limit >= 0),
    CHECK(max_object_bytes IS NULL OR max_object_bytes >= 0)
) STRICT;

CREATE TABLE hub_workbench_member (
    workbench_id TEXT NOT NULL REFERENCES hub_workbench(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('owner', 'member')),
    created_at TEXT NOT NULL,
    PRIMARY KEY(workbench_id, user_id)
) STRICT;

CREATE TABLE hub_workbench_key (
    workbench_id TEXT PRIMARY KEY REFERENCES hub_workbench(id) ON DELETE CASCADE,
    key_hash TEXT NOT NULL UNIQUE,
    prefix TEXT NOT NULL,
    generation INTEGER NOT NULL DEFAULT 1 CHECK(generation > 0),
    created_at TEXT NOT NULL
) STRICT;

CREATE TABLE hub_workbench_key_overlap (
    key_hash TEXT PRIMARY KEY,
    workbench_id TEXT NOT NULL REFERENCES hub_workbench(id) ON DELETE CASCADE,
    generation INTEGER NOT NULL,
    expires_at TEXT NOT NULL
) STRICT;

CREATE TABLE hub_resource (
    id TEXT PRIMARY KEY,
    workbench_id TEXT NOT NULL REFERENCES hub_workbench(id) ON DELETE CASCADE,
    resource TEXT NOT NULL,
    logical_name TEXT NOT NULL UNIQUE,
    internal_name TEXT NOT NULL UNIQUE,
    app_schema_version INTEGER NOT NULL CHECK(app_schema_version > 0),
    status TEXT NOT NULL CHECK(status IN ('provisioning', 'active', 'deleting', 'failed')),
    database_bytes INTEGER NOT NULL DEFAULT 0 CHECK(database_bytes >= 0),
    physical_bytes INTEGER NOT NULL DEFAULT 0 CHECK(physical_bytes >= 0),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(workbench_id, resource)
) STRICT;

CREATE TABLE hub_event (
    cursor INTEGER PRIMARY KEY AUTOINCREMENT,
    workbench_id TEXT NOT NULL REFERENCES hub_workbench(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    resource_id TEXT,
    payload_json TEXT NOT NULL,
    created_at TEXT NOT NULL
) STRICT;

CREATE INDEX hub_resource_workbench_status ON hub_resource(workbench_id, status);
CREATE INDEX hub_event_workbench_cursor ON hub_event(workbench_id, cursor);
CREATE INDEX hub_key_overlap_expiry ON hub_workbench_key_overlap(expires_at);

CREATE TABLE hub_ws_ticket (
    ticket_hash TEXT PRIMARY KEY,
    workbench_id TEXT NOT NULL REFERENCES hub_workbench(id) ON DELETE CASCADE,
    generation INTEGER NOT NULL,
    expires_at TEXT NOT NULL,
    consumed_at TEXT
) STRICT;
CREATE INDEX hub_ws_ticket_expiry ON hub_ws_ticket(expires_at);

CREATE TABLE hub_session (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TEXT NOT NULL,
    revoked_at TEXT,
    created_at TEXT NOT NULL
) STRICT;
CREATE INDEX hub_session_token ON hub_session(token_hash, expires_at);
