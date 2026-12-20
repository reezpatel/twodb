-- User ownership, independent workbench keys, and Hub's outbound OIDC provider.

CREATE TABLE hub_user (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    is_superadmin INTEGER NOT NULL DEFAULT 0 CHECK(is_superadmin IN (0, 1)),
    workbench_limit INTEGER CHECK(workbench_limit IS NULL OR workbench_limit >= 0),
    status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'disabled')),
    created_at TEXT NOT NULL
) STRICT;

INSERT OR IGNORE INTO hub_user(id, email, is_superadmin, workbench_limit, created_at)
SELECT owner_user_id,
       CASE WHEN owner_user_id='local-super-admin' THEN 'admin@localhost' ELSE 'legacy-' || owner_user_id || '@unverified.local' END,
       CASE WHEN owner_user_id='local-super-admin' THEN 1 ELSE 0 END,
       CASE WHEN owner_user_id='local-super-admin' THEN NULL ELSE 10 END,
       MIN(created_at)
FROM hub_workbench
GROUP BY owner_user_id;

INSERT OR IGNORE INTO hub_user(id, email, is_superadmin, workbench_limit, created_at)
SELECT user_id, 'legacy-' || user_id || '@unverified.local', 0, 10, MIN(created_at)
FROM hub_workbench_member
GROUP BY user_id;

INSERT OR IGNORE INTO hub_user(id, email, is_superadmin, workbench_limit, created_at)
SELECT user_id, 'legacy-' || user_id || '@unverified.local', 0, 10, MIN(created_at)
FROM hub_session
GROUP BY user_id;

CREATE TABLE hub_api_key (
    id TEXT PRIMARY KEY,
    workbench_id TEXT NOT NULL REFERENCES hub_workbench(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    key_hash TEXT NOT NULL UNIQUE,
    prefix TEXT NOT NULL,
    generation INTEGER NOT NULL DEFAULT 1 CHECK(generation > 0),
    created_at TEXT NOT NULL,
    last_used_at TEXT,
    revoked_at TEXT,
    expires_at TEXT,
    UNIQUE(workbench_id, name)
) STRICT;
CREATE INDEX hub_api_key_active ON hub_api_key(workbench_id, revoked_at, expires_at);

INSERT INTO hub_api_key(id, workbench_id, name, key_hash, prefix, generation, created_at)
SELECT 'key_' || lower(hex(randomblob(16))), workbench_id, 'Initial key', key_hash, prefix, generation, created_at
FROM hub_workbench_key;

INSERT INTO hub_api_key(id, workbench_id, name, key_hash, prefix, generation, created_at, expires_at)
SELECT 'key_' || lower(hex(randomblob(16))), k.workbench_id, 'Previous key', k.key_hash,
       (SELECT prefix FROM hub_workbench_key WHERE workbench_id=k.workbench_id),
       k.generation, w.created_at, k.expires_at
FROM hub_workbench_key_overlap k
JOIN hub_workbench w ON w.id=k.workbench_id;

CREATE TABLE hub_oidc_client (
    id TEXT PRIMARY KEY,
    owner_user_id TEXT NOT NULL REFERENCES hub_user(id),
    name TEXT NOT NULL,
    client_id TEXT NOT NULL UNIQUE,
    secret_hash TEXT,
    redirect_uris_json TEXT NOT NULL,
    logo_uri TEXT,
    client_type TEXT NOT NULL CHECK(client_type IN ('public', 'confidential')),
    status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'revoked')),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
) STRICT;
CREATE INDEX hub_oidc_client_owner ON hub_oidc_client(owner_user_id, status);

CREATE TABLE hub_oidc_consent (
    user_id TEXT NOT NULL REFERENCES hub_user(id) ON DELETE CASCADE,
    client_id TEXT NOT NULL REFERENCES hub_oidc_client(client_id) ON DELETE CASCADE,
    workbench_id TEXT NOT NULL REFERENCES hub_workbench(id) ON DELETE CASCADE,
    scopes TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    revoked_at TEXT,
    PRIMARY KEY(user_id, client_id, workbench_id)
) STRICT;

CREATE TABLE hub_oidc_authorization_code (
    id TEXT PRIMARY KEY,
    code_hash TEXT NOT NULL UNIQUE,
    client_id TEXT NOT NULL REFERENCES hub_oidc_client(client_id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES hub_user(id) ON DELETE CASCADE,
    workbench_id TEXT NOT NULL REFERENCES hub_workbench(id) ON DELETE CASCADE,
    redirect_uri TEXT NOT NULL,
    scopes TEXT NOT NULL,
    code_challenge TEXT NOT NULL,
    nonce TEXT,
    expires_at TEXT NOT NULL,
    consumed_at TEXT,
    created_at TEXT NOT NULL
) STRICT;
CREATE INDEX hub_oidc_code_expiry ON hub_oidc_authorization_code(expires_at, consumed_at);

CREATE TABLE hub_oidc_access_token (
    id TEXT PRIMARY KEY,
    token_hash TEXT NOT NULL UNIQUE,
    client_id TEXT NOT NULL REFERENCES hub_oidc_client(client_id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES hub_user(id) ON DELETE CASCADE,
    workbench_id TEXT NOT NULL REFERENCES hub_workbench(id) ON DELETE CASCADE,
    scopes TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    revoked_at TEXT,
    created_at TEXT NOT NULL
) STRICT;
CREATE INDEX hub_oidc_access_user ON hub_oidc_access_token(user_id, client_id, expires_at);

CREATE TABLE hub_oidc_refresh_token (
    id TEXT PRIMARY KEY,
    token_hash TEXT NOT NULL UNIQUE,
    parent_id TEXT,
    client_id TEXT NOT NULL REFERENCES hub_oidc_client(client_id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES hub_user(id) ON DELETE CASCADE,
    workbench_id TEXT NOT NULL REFERENCES hub_workbench(id) ON DELETE CASCADE,
    scopes TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    rotated_at TEXT,
    revoked_at TEXT,
    created_at TEXT NOT NULL
) STRICT;
CREATE INDEX hub_oidc_refresh_user ON hub_oidc_refresh_token(user_id, client_id, expires_at);

ALTER TABLE hub_ws_ticket ADD COLUMN credential_kind TEXT NOT NULL DEFAULT 'api_key';
ALTER TABLE hub_ws_ticket ADD COLUMN token_hash TEXT;
ALTER TABLE hub_ws_ticket ADD COLUMN user_id TEXT REFERENCES hub_user(id) ON DELETE CASCADE;

CREATE TABLE hub_oidc_signing_key (
    id TEXT PRIMARY KEY,
    private_key_pkcs8_pem TEXT NOT NULL,
    public_key_pkcs8_pem TEXT NOT NULL,
    created_at TEXT NOT NULL
) STRICT;
