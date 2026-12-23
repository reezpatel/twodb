use std::sync::{Arc, Mutex, MutexGuard};

use rusqlite::{Connection, params};
use serde::Serialize;
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::error::{HubError, HubResult};

pub const DEFAULT_DATABASE_COUNT_LIMIT: i64 = 10;
pub const DEFAULT_DATABASE_BYTES_LIMIT: i64 = 100 * 1024 * 1024;
pub const DEFAULT_PHYSICAL_DATABASE_BYTES_LIMIT: i64 = 250 * 1024 * 1024;
pub const DEFAULT_STORAGE_BYTES_LIMIT: i64 = 1024 * 1024 * 1024;
pub const DEFAULT_MAX_OBJECT_BYTES: i64 = 100 * 1024 * 1024;

#[derive(Clone)]
pub struct Store {
    pub(crate) connection: Arc<Mutex<Connection>>,
    pub(crate) key_secret: Arc<[u8]>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Workbench {
    pub id: String,
    pub slug: String,
    pub display_name: String,
    pub owner_user_id: String,
    pub role: String,
    pub database_count_limit: Option<i64>,
    pub database_bytes_limit: Option<i64>,
    pub physical_database_bytes_limit: Option<i64>,
    pub storage_bytes_limit: Option<i64>,
    pub max_object_bytes: Option<i64>,
    pub status: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Resource {
    pub id: String,
    pub workbench_id: String,
    pub resource: String,
    pub logical_name: String,
    pub internal_name: String,
    pub app_schema_version: i64,
    pub status: String,
    pub database_bytes: i64,
    pub physical_bytes: i64,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Usage {
    pub database_count: i64,
    pub database_bytes: i64,
    pub physical_database_bytes: i64,
    pub storage_bytes: i64,
    pub database_count_limit: Option<i64>,
    pub database_bytes_limit: Option<i64>,
    pub physical_database_bytes_limit: Option<i64>,
    pub storage_bytes_limit: Option<i64>,
    pub max_object_bytes: Option<i64>,
}

#[derive(Debug)]
pub struct Principal {
    pub workbench_id: String,
    pub generation: i64,
    pub credential: CredentialKind,
    pub token_hash: Option<String>,
    pub user_id: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CredentialKind {
    ApiKey,
    UserSession,
    OidcAccessToken,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Event {
    pub cursor: i64,
    pub workbench_id: String,
    pub kind: String,
    pub resource_id: Option<String>,
    pub payload: serde_json::Value,
    pub created_at: String,
}

#[derive(Debug, Default)]
pub struct NewWorkbench {
    pub display_name: Option<String>,
    pub owner_user_id: Option<String>,
    pub owner_is_superadmin: bool,
    pub database_count_limit: Option<i64>,
    pub database_bytes_limit: Option<i64>,
    pub physical_database_bytes_limit: Option<i64>,
    pub storage_bytes_limit: Option<i64>,
    pub max_object_bytes: Option<i64>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CreatedWorkbench {
    pub workbench: Workbench,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RotatedKey {
    pub api_key: String,
    pub key_prefix: String,
    pub generation: i64,
    pub previous_key_expires_at: String,
}

pub fn now() -> String {
    time::OffsetDateTime::now_utc()
        .format(&time::format_description::well_known::Rfc3339)
        .expect("RFC3339 formatting is infallible")
}

pub fn new_id(prefix: &str) -> String {
    format!("{prefix}_{}", Uuid::new_v4().simple())
}

pub fn hash_key(secret: &[u8], key: &str) -> String {
    let mut digest = Sha256::new();
    digest.update(secret);
    digest.update([0]);
    digest.update(key.as_bytes());
    hex::encode(digest.finalize())
}

pub fn generate_api_key() -> (String, String, String) {
    let mut bytes = [0u8; 32];
    use rand::RngExt;
    rand::rng().fill(&mut bytes);
    let encoded = hex::encode(bytes);
    let key = format!("twodb_wb_{encoded}");
    (key, format!("twodb_wb_{}…", &encoded[..8]), encoded)
}

fn workbench_from_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<Workbench> {
    Ok(Workbench {
        id: row.get("id")?,
        slug: row.get("slug")?,
        display_name: row.get("display_name")?,
        owner_user_id: row.get("owner_user_id")?,
        role: row.get("role")?,
        database_count_limit: row.get("database_count_limit")?,
        database_bytes_limit: row.get("database_bytes_limit")?,
        physical_database_bytes_limit: row.get("physical_database_bytes_limit")?,
        storage_bytes_limit: row.get("storage_bytes_limit")?,
        max_object_bytes: row.get("max_object_bytes")?,
        status: row.get("status")?,
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
    })
}

fn resource_from_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<Resource> {
    Ok(Resource {
        id: row.get("id")?,
        workbench_id: row.get("workbench_id")?,
        resource: row.get("resource")?,
        logical_name: row.get("logical_name")?,
        internal_name: row.get("internal_name")?,
        app_schema_version: row.get("app_schema_version")?,
        status: row.get("status")?,
        database_bytes: row.get("database_bytes")?,
        physical_bytes: row.get("physical_bytes")?,
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
    })
}

impl Store {
    pub fn open(path: &std::path::Path, key_secret: Vec<u8>) -> HubResult<Self> {
        if key_secret.len() < 32 {
            return Err(HubError::configuration(
                "HUB_KEY_SECRET must contain at least 32 bytes of entropy",
            ));
        }
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let mut connection = Connection::open(path)?;
        connection.busy_timeout(std::time::Duration::from_secs(5))?;
        connection.execute_batch(
            "PRAGMA foreign_keys = ON;
             PRAGMA journal_mode = WAL;
             PRAGMA synchronous = NORMAL;
             PRAGMA trusted_schema = OFF;",
        )?;
        // The version table and first migration must commit together. In particular,
        // BEGIN IMMEDIATE also serializes simultaneous first starts of the container.
        let transaction =
            connection.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        transaction.execute_batch(
            "CREATE TABLE IF NOT EXISTS hub_schema_migration (
                version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL
            ) STRICT",
        )?;
        let migrated = transaction.query_row(
            "SELECT COUNT(*) > 0 FROM hub_schema_migration WHERE version=1",
            [],
            |row| row.get::<_, bool>(0),
        )?;
        if !migrated {
            transaction.execute_batch(include_str!("../migrations/0001_initial.sql"))?;
            transaction.execute(
                "INSERT INTO hub_schema_migration(version, applied_at) VALUES (1, ?1)",
                params![now()],
            )?;
        }
        transaction.commit()?;
        let transaction =
            connection.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let migrated = transaction.query_row(
            "SELECT COUNT(*) > 0 FROM hub_schema_migration WHERE version=2",
            [],
            |row| row.get::<_, bool>(0),
        )?;
        if !migrated {
            transaction.execute_batch(include_str!("../migrations/0002_oidc.sql"))?;
            transaction.execute(
                "INSERT INTO hub_schema_migration(version, applied_at) VALUES (2, ?1)",
                params![now()],
            )?;
        }
        transaction.commit()?;
        let bootstrap = Self {
            connection: Arc::new(Mutex::new(connection)),
            key_secret: key_secret.into(),
        };
        bootstrap.ensure_development_user()?;
        Ok(bootstrap)
    }

    #[cfg(test)]
    pub fn open_for_test() -> Self {
        let connection = Connection::open_in_memory().expect("in-memory SQLite");
        connection.execute_batch("PRAGMA foreign_keys=ON;").unwrap();
        connection
            .execute_batch(include_str!("../migrations/0001_initial.sql"))
            .unwrap();
        connection
            .execute_batch(include_str!("../migrations/0002_oidc.sql"))
            .unwrap();
        let store = Self {
            connection: Arc::new(Mutex::new(connection)),
            key_secret: vec![7; 32].into(),
        };
        store.ensure_development_user().unwrap();
        store
    }

    pub(crate) fn connection(&self) -> HubResult<MutexGuard<'_, Connection>> {
        self.connection
            .lock()
            .map_err(|_| HubError::internal("Control-plane lock is unavailable"))
    }

    pub fn health_check(&self) -> HubResult<()> {
        self.connection()?.query_row("SELECT 1", [], |_| Ok(()))?;
        Ok(())
    }

    pub fn create_workbench(
        &self,
        events: &tokio::sync::broadcast::Sender<Event>,
        input: NewWorkbench,
    ) -> HubResult<CreatedWorkbench> {
        let NewWorkbench {
            display_name,
            owner_user_id,
            owner_is_superadmin,
            database_count_limit,
            database_bytes_limit,
            physical_database_bytes_limit,
            storage_bytes_limit,
            max_object_bytes,
        } = input;
        let display_name = display_name
            .map(|name| name.trim().to_owned())
            .filter(|name| !name.is_empty());
        if display_name
            .as_ref()
            .is_some_and(|name| name.chars().count() > 80)
        {
            return Err(HubError::invalid_input(
                "Workbench name must contain at most 80 characters",
            ));
        }
        for limit in [
            database_count_limit,
            database_bytes_limit,
            physical_database_bytes_limit,
            storage_bytes_limit,
            max_object_bytes,
        ]
        .into_iter()
        .flatten()
        {
            if limit < 0 {
                return Err(HubError::invalid_input("Quota limits cannot be negative"));
            }
        }
        if owner_is_superadmin
            && [
                database_count_limit,
                database_bytes_limit,
                physical_database_bytes_limit,
                storage_bytes_limit,
                max_object_bytes,
            ]
            .into_iter()
            .any(|value| value.is_some())
        {
            return Err(HubError::invalid_input(
                "Super-admin workbenches use unlimited quotas; omit quota fields",
            ));
        }
        let owner_user_id = owner_user_id.unwrap_or_else(|| new_id("local"));
        let id = new_id("wb").replace('_', "-");
        let slug = format!("workspace-{}", &Uuid::new_v4().simple().to_string()[..8]);
        let created_at = now();
        let mut connection = self.connection()?;
        let transaction =
            connection.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let limit: Option<i64> = transaction.query_row(
            "SELECT workbench_limit FROM hub_user WHERE id=?1 AND status='active'",
            params![owner_user_id],
            |row| row.get(0),
        )?;
        if let Some(limit) = limit {
            let owned: i64 = transaction.query_row(
                "SELECT COUNT(*) FROM hub_workbench WHERE owner_user_id=?1 AND status != 'deleting'",
                params![owner_user_id],
                |row| row.get(0),
            )?;
            if owned >= limit {
                return Err(HubError::new(
                    "workbench_limit_exceeded",
                    "This account has reached its workbench limit",
                    false,
                ));
            }
        }
        let workbench = {
            let statement = transaction.prepare(
                "INSERT INTO hub_workbench(
                    id, slug, display_name, owner_user_id, database_count_limit, database_bytes_limit,
                    physical_database_bytes_limit, storage_bytes_limit, max_object_bytes, status, created_at, updated_at
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 'active', ?10, ?10)
                 RETURNING *, 'owner' AS role",
            );
            let mut statement = statement?;
            statement.query_row(
                params![
                    id,
                    slug,
                    display_name.unwrap_or_else(|| slug.clone()),
                    owner_user_id,
                    if owner_is_superadmin {
                        None
                    } else {
                        Some(database_count_limit.unwrap_or(DEFAULT_DATABASE_COUNT_LIMIT))
                    },
                    if owner_is_superadmin {
                        None
                    } else {
                        Some(database_bytes_limit.unwrap_or(DEFAULT_DATABASE_BYTES_LIMIT))
                    },
                    if owner_is_superadmin {
                        None
                    } else {
                        Some(
                            physical_database_bytes_limit
                                .unwrap_or(DEFAULT_PHYSICAL_DATABASE_BYTES_LIMIT),
                        )
                    },
                    if owner_is_superadmin {
                        None
                    } else {
                        Some(storage_bytes_limit.unwrap_or(DEFAULT_STORAGE_BYTES_LIMIT))
                    },
                    if owner_is_superadmin {
                        None
                    } else {
                        Some(max_object_bytes.unwrap_or(DEFAULT_MAX_OBJECT_BYTES))
                    },
                    created_at,
                ],
                workbench_from_row,
            )?
        };
        transaction.execute(
            "INSERT INTO hub_workbench_member(workbench_id, user_id, role, created_at) VALUES (?1, ?2, 'owner', ?3)",
            params![workbench.id, workbench.owner_user_id, created_at],
        )?;
        let event = insert_event(
            &transaction,
            &workbench.id,
            "workbench.created",
            None,
            serde_json::json!({"workbenchId": workbench.id}),
            &created_at,
        )?;
        transaction.commit()?;
        let _ = events.send(event);
        Ok(CreatedWorkbench { workbench })
    }

    pub fn list_workbenches(&self, user_id: &str) -> HubResult<Vec<Workbench>> {
        let connection = self.connection()?;
        let mut statement = connection.prepare(
            "SELECT w.*, m.role FROM hub_workbench w JOIN hub_workbench_member m ON m.workbench_id=w.id WHERE m.user_id=?1 AND w.status != 'deleting' ORDER BY w.created_at DESC",
        )?;
        let rows = statement
            .query_map(params![user_id], workbench_from_row)?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    pub fn get_workbench(&self, id: &str) -> HubResult<Workbench> {
        let connection = self.connection()?;
        connection.query_row("SELECT *, 'owner' AS role FROM hub_workbench WHERE id = ?1 AND status != 'deleting'", params![id], workbench_from_row)
            .map_err(|error| match error { rusqlite::Error::QueryReturnedNoRows => HubError::not_found("Workbench not found"), other => other.into() })
    }

    pub fn update_workbench(
        &self,
        events: &tokio::sync::broadcast::Sender<Event>,
        id: &str,
        user_id: &str,
        display_name: Option<String>,
        quotas: Quotas,
    ) -> HubResult<Workbench> {
        for limit in [
            quotas.database_count_limit,
            quotas.database_bytes_limit,
            quotas.physical_database_bytes_limit,
            quotas.storage_bytes_limit,
            quotas.max_object_bytes,
        ]
        .into_iter()
        .flatten()
        {
            if limit < 0 {
                return Err(HubError::invalid_input("Quota limits cannot be negative"));
            }
        }
        let mut connection = self.connection()?;
        let transaction = connection.transaction()?;
        let role: Option<String> = transaction
            .query_row(
                "SELECT role FROM hub_workbench_member WHERE workbench_id=?1 AND user_id=?2",
                params![id, user_id],
                |row| row.get(0),
            )
            .optional()?;
        if role.is_none() {
            return Err(HubError::not_found("Workbench not found"));
        }
        let mut current = transaction
            .query_row(
                "SELECT *, 'owner' AS role FROM hub_workbench WHERE id = ?1 AND status = 'active'",
                params![id],
                workbench_from_row,
            )
            .map_err(|error| match error {
                rusqlite::Error::QueryReturnedNoRows => HubError::not_found("Workbench not found"),
                other => HubError::from(other),
            })?;
        if let Some(name) = display_name {
            let name = name.trim();
            if name.is_empty() || name.chars().count() > 80 {
                return Err(HubError::invalid_input(
                    "Workbench name must contain between 1 and 80 characters",
                ));
            }
            current.display_name = name.to_owned();
        }
        current.database_count_limit = quotas.database_count_limit.or(current.database_count_limit);
        current.database_bytes_limit = quotas.database_bytes_limit.or(current.database_bytes_limit);
        current.physical_database_bytes_limit = quotas
            .physical_database_bytes_limit
            .or(current.physical_database_bytes_limit);
        current.storage_bytes_limit = quotas.storage_bytes_limit.or(current.storage_bytes_limit);
        current.max_object_bytes = quotas.max_object_bytes.or(current.max_object_bytes);
        let timestamp = now();
        transaction.execute(
            "UPDATE hub_workbench SET display_name=?2, database_count_limit=?3, database_bytes_limit=?4,
             physical_database_bytes_limit=?5, storage_bytes_limit=?6, max_object_bytes=?7, updated_at=?8 WHERE id=?1",
            params![id, current.display_name, current.database_count_limit, current.database_bytes_limit, current.physical_database_bytes_limit, current.storage_bytes_limit, current.max_object_bytes, timestamp],
        )?;
        let event = insert_event(
            &transaction,
            id,
            "workbench.updated",
            None,
            serde_json::json!({"workbenchId": id}),
            &timestamp,
        )?;
        transaction.commit()?;
        drop(connection);
        let _ = events.send(event);
        self.get_workbench(id)
    }

    pub fn rotate_key(
        &self,
        events: &tokio::sync::broadcast::Sender<Event>,
        user_id: &str,
        workbench_id: &str,
        key_id: Option<&str>,
        name: Option<&str>,
        overlap_seconds: i64,
    ) -> HubResult<crate::identity::RotatedApiKey> {
        self.require_workbench_owner(user_id, workbench_id)?;
        if !(0..=86_400).contains(&overlap_seconds) {
            return Err(HubError::invalid_input(
                "Key overlap must be between 0 and 86400 seconds",
            ));
        }
        let name = name.map(crate::identity::validate_key_name).transpose()?;
        let previous_key_expires_at =
            crate::identity::expiry(time::Duration::seconds(overlap_seconds))?;
        let mut connection = self.connection()?;
        let transaction =
            connection.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let selected = match key_id {
            Some(id) => id.to_owned(),
            None => transaction
                .query_row(
                    "SELECT id FROM hub_api_key WHERE workbench_id=?1 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > ?2) ORDER BY generation DESC, created_at DESC LIMIT 1",
                    params![workbench_id, now()],
                    |row| row.get(0),
                )
                .optional()?
                .ok_or_else(|| HubError::not_found("No active API key exists; create one first"))?,
        };
        transaction
            .query_row(
                "SELECT id FROM hub_api_key WHERE id=?1 AND workbench_id=?2 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > ?3)",
                params![selected, workbench_id, now()],
                |row| row.get::<_, String>(0),
            )
            .optional()?
            .ok_or_else(|| HubError::not_found("API key not found, revoked or expired"))?;
        let generation: i64 = transaction.query_row(
            "SELECT COALESCE(MAX(generation), 0) + 1 FROM hub_api_key WHERE workbench_id=?1",
            params![workbench_id],
            |row| row.get(0),
        )?;
        let replacement_name = name
            .map(str::to_owned)
            .unwrap_or_else(|| format!("Replacement {generation}"));
        let created = crate::identity::new_api_key(workbench_id, &replacement_name, generation);
        let event = self.write_api_key(&transaction, &created)?;
        let expired = transaction.execute(
            "UPDATE hub_api_key SET expires_at=?3 WHERE id=?1 AND workbench_id=?2 AND revoked_at IS NULL",
            params![selected, workbench_id, previous_key_expires_at],
        )?;
        if expired != 1 {
            return Err(HubError::conflict(
                "The selected API key changed; retry the rotation",
            ));
        }
        transaction.commit()?;
        let _ = events.send(event);
        Ok(crate::identity::RotatedApiKey {
            api_key: created.api_key,
            key_prefix: created.key.prefix,
            generation,
            previous_key_expires_at,
        })
    }

    pub fn authenticate(&self, presented: &str) -> HubResult<Principal> {
        if !presented.starts_with("twodb_wb_") || presented.len() != 73 {
            return Err(HubError::unauthenticated(
                "A valid workbench API key is required",
            ));
        }
        let hash = hash_key(&self.key_secret, presented);
        let mut connection = self.connection()?;
        let transaction = connection.transaction()?;
        let principal = transaction.query_row(
            "UPDATE hub_api_key SET last_used_at=?2 WHERE key_hash=?1 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > ?2) AND EXISTS (SELECT 1 FROM hub_workbench WHERE id=workbench_id AND status='active') RETURNING workbench_id, generation",
            params![hash, now()],
            |row| Ok(Principal { workbench_id: row.get(0)?, generation: row.get(1)?, credential: CredentialKind::ApiKey, token_hash: Some(hash.clone()), user_id: None }),
        ).optional()?;
        transaction.commit()?;
        principal.ok_or_else(|| {
            HubError::unauthenticated("The workbench API key is invalid, revoked or expired")
        })
    }

    pub fn create_resource(
        &self,
        principal: &Principal,
        workbench_id: &str,
        resource: &str,
        schema_version: i64,
    ) -> HubResult<Resource> {
        validate_workbench_id(workbench_id)?;
        if principal.workbench_id != workbench_id {
            return Err(HubError::permission_denied(
                "The API key cannot access this workbench",
            ));
        }
        validate_resource_name(resource)?;
        if schema_version < 1 {
            return Err(HubError::invalid_input("schemaVersion must be at least 1"));
        }
        let logical_name = format!("twodb-{workbench_id}-{resource}.db");
        let internal_name = logical_name.replace(".db", "-db");
        let timestamp = now();
        let mut connection = self.connection()?;
        let transaction =
            connection.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        authorize_principal(&transaction, principal, workbench_id)?;
        let workbench = transaction
            .query_row(
                "SELECT database_count_limit FROM hub_workbench WHERE id=?1 AND status='active'",
                params![workbench_id],
                |row| row.get::<_, Option<i64>>(0),
            )
            .map_err(|error| match error {
                rusqlite::Error::QueryReturnedNoRows => HubError::not_found("Workbench not found"),
                other => HubError::from(other),
            })?;
        if let Some(limit) = workbench {
            let count: i64 = transaction.query_row(
                "SELECT COUNT(*) FROM hub_resource WHERE workbench_id=?1 AND status != 'deleting'",
                params![workbench_id],
                |row| row.get(0),
            )?;
            if count >= limit {
                return Err(HubError::new(
                    "database_count_exceeded",
                    "This workbench has reached its database count limit",
                    false,
                ));
            }
        }
        let resource_row = transaction.query_row(
            "INSERT INTO hub_resource(id, workbench_id, resource, logical_name, internal_name, app_schema_version, status, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'provisioning', ?7, ?7) RETURNING *",
            params![new_id("res"), workbench_id, resource, logical_name, internal_name, schema_version, timestamp], resource_from_row,
        ).map_err(|error| if is_unique_violation(&error) { HubError::conflict("This application resource already exists") } else { error.into() })?;
        insert_event(
            &transaction,
            workbench_id,
            "resource.created",
            Some(&resource_row.id),
            serde_json::json!({"resource": resource}),
            &timestamp,
        )?;
        transaction.commit()?;
        Ok(resource_row)
    }

    pub fn mark_resource_ready_and_publish(
        &self,
        resource_id: &str,
        events: &tokio::sync::broadcast::Sender<Event>,
    ) -> HubResult<Resource> {
        let mut connection = self.connection()?;
        let transaction = connection.transaction()?;
        let resource = transaction.query_row("UPDATE hub_resource SET status='active', updated_at=?2 WHERE id=?1 AND status='provisioning' RETURNING *", params![resource_id, now()], resource_from_row)?;
        let event = insert_event(
            &transaction,
            &resource.workbench_id,
            "resource.updated",
            Some(resource_id),
            serde_json::json!({"status": "active"}),
            &now(),
        )?;
        transaction.commit()?;
        let _ = events.send(event);
        Ok(resource)
    }

    pub fn list_resources(
        &self,
        principal: &Principal,
        workbench_id: &str,
    ) -> HubResult<Vec<Resource>> {
        self.authorize_workbench(principal, workbench_id)?;
        let connection = self.connection()?;
        let mut statement = connection.prepare("SELECT * FROM hub_resource WHERE workbench_id=?1 AND status != 'deleting' ORDER BY created_at DESC")?;
        Ok(statement
            .query_map(params![workbench_id], resource_from_row)?
            .collect::<Result<Vec<_>, _>>()?)
    }

    pub fn resource_by_internal_name(
        &self,
        principal: &Principal,
        name: &str,
    ) -> HubResult<Resource> {
        if !valid_internal_name(name) {
            return Err(HubError::not_found("Database not found"));
        }
        let connection = self.connection()?;
        let resource = connection
            .query_row(
                "SELECT * FROM hub_resource WHERE internal_name=?1 AND status='active'",
                params![name],
                resource_from_row,
            )
            .map_err(|error| match error {
                rusqlite::Error::QueryReturnedNoRows => HubError::not_found("Database not found"),
                other => HubError::from(other),
            })?;
        if resource.workbench_id != principal.workbench_id {
            return Err(HubError::permission_denied(
                "This credential cannot access the database",
            ));
        }
        authorize_principal(&connection, principal, &resource.workbench_id)?;
        Ok(resource)
    }

    pub fn authorize_workbench(
        &self,
        principal: &Principal,
        workbench_id: &str,
    ) -> HubResult<Workbench> {
        let connection = self.connection()?;
        authorize_principal(&connection, principal, workbench_id)?;
        connection
            .query_row(
                "SELECT *, 'owner' AS role FROM hub_workbench WHERE id=?1",
                params![workbench_id],
                workbench_from_row,
            )
            .map_err(Into::into)
    }

    pub fn delete_resource(
        &self,
        principal: &Principal,
        resource_id: &str,
        events: &tokio::sync::broadcast::Sender<Event>,
    ) -> HubResult<Resource> {
        let mut connection = self.connection()?;
        let transaction =
            connection.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        authorize_principal(&transaction, principal, &principal.workbench_id)?;
        let resource = transaction
            .query_row(
                "SELECT * FROM hub_resource WHERE id=?1 AND workbench_id=?2 AND status='active'",
                params![resource_id, principal.workbench_id],
                resource_from_row,
            )
            .map_err(|error| match error {
                rusqlite::Error::QueryReturnedNoRows => HubError::not_found("Resource not found"),
                other => HubError::from(other),
            })?;
        transaction.execute(
            "UPDATE hub_resource SET status='deleting', updated_at=?2 WHERE id=?1",
            params![resource_id, now()],
        )?;
        let event = insert_event(
            &transaction,
            &resource.workbench_id,
            "resource.deleted",
            Some(resource_id),
            serde_json::json!({"status": "deleting"}),
            &now(),
        )?;
        transaction.commit()?;
        let _ = events.send(event);
        Ok(resource)
    }

    pub fn usage(&self, principal: &Principal, workbench_id: &str) -> HubResult<Usage> {
        let workbench = self.authorize_workbench(principal, workbench_id)?;
        let connection = self.connection()?;
        let (count, database, physical): (i64, i64, i64) = connection.query_row(
            "SELECT COUNT(*), COALESCE(SUM(database_bytes),0), COALESCE(SUM(physical_bytes),0) FROM hub_resource WHERE workbench_id=?1 AND status != 'deleting'", params![workbench_id], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )?;
        Ok(Usage {
            database_count: count,
            database_bytes: database,
            physical_database_bytes: physical,
            storage_bytes: 0,
            database_count_limit: workbench.database_count_limit,
            database_bytes_limit: workbench.database_bytes_limit,
            physical_database_bytes_limit: workbench.physical_database_bytes_limit,
            storage_bytes_limit: workbench.storage_bytes_limit,
            max_object_bytes: workbench.max_object_bytes,
        })
    }

    pub fn events_after(
        &self,
        principal: &Principal,
        workbench_id: &str,
        cursor: i64,
        limit: i64,
    ) -> HubResult<Vec<Event>> {
        self.authorize_workbench(principal, workbench_id)?;
        let connection = self.connection()?;
        let mut statement = connection.prepare("SELECT * FROM hub_event WHERE workbench_id=?1 AND cursor>?2 ORDER BY cursor ASC LIMIT ?3")?;
        let events = statement
            .query_map(params![workbench_id, cursor, limit.clamp(1, 500)], |row| {
                let payload: String = row.get("payload_json")?;
                Ok(Event {
                    cursor: row.get("cursor")?,
                    workbench_id: row.get("workbench_id")?,
                    kind: row.get("kind")?,
                    resource_id: row.get("resource_id")?,
                    payload: serde_json::from_str(&payload).unwrap_or(serde_json::Value::Null),
                    created_at: row.get("created_at")?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(events)
    }

    pub fn create_session(&self) -> HubResult<String> {
        let token = format!(
            "hub_session_{}",
            hex::encode(rand::RngExt::random::<[u8; 32]>(&mut rand::rng()))
        );
        let expires_at = time::OffsetDateTime::now_utc()
            .saturating_add(time::Duration::hours(12))
            .format(&time::format_description::well_known::Rfc3339)
            .map_err(HubError::internal_error)?;
        self.connection()?.execute("INSERT INTO hub_session(id, user_id, token_hash, expires_at, created_at) VALUES (?1, 'local-super-admin', ?2, ?3, ?4)", params![new_id("session"), hash_key(&self.key_secret, &token), expires_at, now()])?;
        Ok(token)
    }

    pub fn session_valid(&self, token: &str) -> HubResult<bool> {
        let valid = self.connection()?.query_row("SELECT 1 FROM hub_session WHERE token_hash=?1 AND revoked_at IS NULL AND expires_at > ?2", params![hash_key(&self.key_secret, token), now()], |_| Ok(true)).optional()?.unwrap_or(false);
        Ok(valid)
    }

    pub fn revoke_session(&self, token: &str) -> HubResult<()> {
        self.connection()?.execute(
            "UPDATE hub_session SET revoked_at=?2 WHERE token_hash=?1",
            params![hash_key(&self.key_secret, token), now()],
        )?;
        Ok(())
    }

    pub fn issue_ws_ticket(&self, principal: &Principal, workbench_id: &str) -> HubResult<String> {
        self.authorize_workbench(principal, workbench_id)?;
        let mut rng = rand::rng();
        let ticket = format!(
            "ws_{}",
            hex::encode(rand::RngExt::random::<[u8; 32]>(&mut rng))
        );
        let expires_at = time::OffsetDateTime::now_utc()
            .saturating_add(time::Duration::seconds(30))
            .format(&time::format_description::well_known::Rfc3339)
            .map_err(HubError::internal_error)?;
        let connection = self.connection()?;
        connection.execute(
            "DELETE FROM hub_ws_ticket WHERE expires_at < ?1",
            params![now()],
        )?;
        let credential = match principal.credential {
            CredentialKind::ApiKey => "api_key",
            CredentialKind::UserSession => "user_session",
            CredentialKind::OidcAccessToken => "oidc_access_token",
        };
        connection.execute("INSERT INTO hub_ws_ticket(ticket_hash, workbench_id, generation, expires_at, credential_kind, token_hash, user_id) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)", params![hash_key(&self.key_secret, &ticket), workbench_id, principal.generation, expires_at, credential, principal.token_hash, principal.user_id])?;
        Ok(ticket)
    }

    pub fn consume_ws_ticket(&self, ticket: &str) -> HubResult<Principal> {
        let mut connection = self.connection()?;
        let transaction = connection.transaction()?;
        let principal = transaction.query_row(
            "UPDATE hub_ws_ticket SET consumed_at=?2 WHERE ticket_hash=?1 AND consumed_at IS NULL AND expires_at > ?2 RETURNING workbench_id, generation, credential_kind, token_hash, user_id",
            params![hash_key(&self.key_secret, ticket), now()], |row| {
            let kind: String = row.get(2)?;
            Ok(Principal {
                workbench_id: row.get(0)?, generation: row.get(1)?,
                credential: match kind.as_str() {
                    "user_session" => CredentialKind::UserSession,
                    "oidc_access_token" => CredentialKind::OidcAccessToken,
                    "api_key" => CredentialKind::ApiKey,
                    _ => return Err(rusqlite::Error::InvalidQuery),
                },
                token_hash: row.get(3)?,
                user_id: row.get(4)?,
            })
        },
        ).optional()?.ok_or_else(|| HubError::unauthenticated("WebSocket ticket is invalid, used or expired"))?;
        transaction.commit()?;
        Ok(principal)
    }
}

fn authorize_principal(
    connection: &Connection,
    principal: &Principal,
    workbench_id: &str,
) -> HubResult<()> {
    if principal.workbench_id != workbench_id {
        return Err(HubError::permission_denied(
            "This credential cannot access the workbench",
        ));
    }
    let timestamp = now();
    match principal.credential {
        CredentialKind::ApiKey => {
            let Some(hash) = &principal.token_hash else {
                return Err(HubError::unauthenticated("The API key binding is missing"));
            };
            connection.query_row(
                "SELECT 1 FROM hub_api_key k JOIN hub_workbench w ON w.id=k.workbench_id AND w.status='active' WHERE k.workbench_id=?1 AND k.key_hash=?2 AND k.revoked_at IS NULL AND (k.expires_at IS NULL OR k.expires_at > ?3)",
                params![workbench_id, hash, timestamp],
                |_| Ok(()),
            )
        }
        CredentialKind::OidcAccessToken => {
            let Some(hash) = &principal.token_hash else {
                return Err(HubError::unauthenticated("The OIDC token binding is missing"));
            };
            connection.query_row(
                "SELECT 1 FROM hub_oidc_access_token t JOIN hub_oidc_consent o ON o.user_id=t.user_id AND o.client_id=t.client_id AND o.workbench_id=t.workbench_id JOIN hub_workbench_member m ON m.workbench_id=t.workbench_id AND m.user_id=t.user_id JOIN hub_workbench w ON w.id=t.workbench_id JOIN hub_oidc_client c ON c.client_id=t.client_id JOIN hub_user u ON u.id=t.user_id WHERE t.token_hash=?1 AND t.workbench_id=?2 AND t.revoked_at IS NULL AND t.expires_at > ?3 AND o.revoked_at IS NULL AND w.status='active' AND c.status='active' AND u.status='active' AND instr(' ' || t.scopes || ' ', ' workbench ') > 0",
                params![hash, workbench_id, timestamp],
                |_| Ok(()),
            )
        }
        CredentialKind::UserSession => {
            let (Some(hash), Some(user_id)) = (&principal.token_hash, &principal.user_id) else {
                return Err(HubError::unauthenticated("The Hub session binding is missing"));
            };
            connection.query_row(
                "SELECT 1 FROM hub_session s JOIN hub_user u ON u.id=s.user_id AND u.status='active' JOIN hub_workbench_member m ON m.user_id=u.id AND m.workbench_id=?3 JOIN hub_workbench w ON w.id=m.workbench_id AND w.status='active' WHERE s.token_hash=?1 AND s.user_id=?2 AND s.revoked_at IS NULL AND s.expires_at > ?4",
                params![hash, user_id, workbench_id, timestamp],
                |_| Ok(()),
            )
        }
    }
    .optional()?
    .ok_or_else(|| {
        HubError::permission_denied("The credential or workbench grant is no longer active")
    })?;
    Ok(())
}

#[derive(Debug, Clone, Copy, Default)]
pub struct Quotas {
    pub database_count_limit: Option<i64>,
    pub database_bytes_limit: Option<i64>,
    pub physical_database_bytes_limit: Option<i64>,
    pub storage_bytes_limit: Option<i64>,
    pub max_object_bytes: Option<i64>,
}

pub(crate) fn insert_event(
    connection: &Connection,
    workbench_id: &str,
    kind: &str,
    resource_id: Option<&str>,
    payload: serde_json::Value,
    created_at: &str,
) -> HubResult<Event> {
    connection.execute("INSERT INTO hub_event(workbench_id, kind, resource_id, payload_json, created_at) VALUES (?1, ?2, ?3, ?4, ?5)", params![workbench_id, kind, resource_id, payload.to_string(), created_at])?;
    Ok(Event {
        cursor: connection.last_insert_rowid(),
        workbench_id: workbench_id.into(),
        kind: kind.into(),
        resource_id: resource_id.map(Into::into),
        payload,
        created_at: created_at.into(),
    })
}

pub fn validate_resource_name(resource: &str) -> HubResult<()> {
    if resource.is_empty()
        || resource.len() > 48
        || !resource
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        || resource.starts_with('-')
        || resource.ends_with('-')
        || resource.contains("--")
    {
        return Err(HubError::invalid_input(
            "Resource must be 1–48 lowercase letters, digits or single hyphens, and start/end with a letter or digit",
        ));
    }
    Ok(())
}

pub fn validate_workbench_id(id: &str) -> HubResult<()> {
    if id.len() != 35
        || !id.starts_with("wb-")
        || !id[3..].bytes().all(|b| b.is_ascii_hexdigit() || b == b'-')
    {
        return Err(HubError::invalid_input("Invalid workbench ID"));
    }
    Ok(())
}

fn valid_internal_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 128
        && name
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-' || b == b'_')
}

fn is_unique_violation(error: &rusqlite::Error) -> bool {
    matches!(error, rusqlite::Error::SqliteFailure(code, _) if code.code == rusqlite::ErrorCode::ConstraintViolation)
}

use rusqlite::OptionalExtension;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn persistent_store_reopens_and_ws_tickets_are_single_use() {
        let directory = tempfile::tempdir().unwrap();
        let store = Store::open(&directory.path().join("hub.sqlite3"), vec![7; 32]).unwrap();
        let events = tokio::sync::broadcast::channel(16).0;
        let created = store
            .create_workbench(
                &events,
                NewWorkbench {
                    owner_user_id: Some("local-super-admin".into()),
                    ..Default::default()
                },
            )
            .unwrap();
        let api_key = store
            .create_api_key(
                &events,
                "local-super-admin",
                &created.workbench.id,
                "Test key",
            )
            .unwrap()
            .api_key;
        let principal = store.authenticate(&api_key).unwrap();
        let ticket = store
            .issue_ws_ticket(&principal, &created.workbench.id)
            .unwrap();
        assert_eq!(
            store.consume_ws_ticket(&ticket).unwrap().workbench_id,
            created.workbench.id
        );
        assert!(store.consume_ws_ticket(&ticket).is_err());
        drop(store);
        let reopened = Store::open(&directory.path().join("hub.sqlite3"), vec![7; 32]).unwrap();
        assert_eq!(
            reopened
                .list_workbenches("local-super-admin")
                .unwrap()
                .len(),
            1
        );
        assert_eq!(
            reopened.authenticate(&api_key).unwrap().workbench_id,
            created.workbench.id
        );
    }

    #[test]
    fn development_session_is_random_and_revocable() {
        let store = Store::open_for_test();
        let session = store.create_session().unwrap();
        assert!(store.session_valid(&session).unwrap());
        assert_ne!(session, store.create_session().unwrap());
        store.revoke_session(&session).unwrap();
        assert!(!store.session_valid(&session).unwrap());
    }

    fn setup() -> (Store, CreatedWorkbench) {
        let store = Store::open_for_test();
        let events = tokio::sync::broadcast::channel(16).0;
        let created = store
            .create_workbench(
                &events,
                NewWorkbench {
                    display_name: Some("Mail".into()),
                    owner_user_id: Some("local-super-admin".into()),
                    ..Default::default()
                },
            )
            .unwrap();
        (store, created)
    }

    #[test]
    fn workbench_creates_logical_resource_names_and_events() {
        let (store, created) = setup();
        let events = tokio::sync::broadcast::channel(16).0;
        let api_key = store
            .create_api_key(
                &events,
                "local-super-admin",
                &created.workbench.id,
                "Test key",
            )
            .unwrap()
            .api_key;
        let principal = store.authenticate(&api_key).unwrap();
        let resource = store
            .create_resource(&principal, &created.workbench.id, "mail", 1)
            .unwrap();
        assert_eq!(
            resource.logical_name,
            format!("twodb-{}-mail.db", created.workbench.id)
        );
        assert!(!resource.internal_name.contains('.'));
        store
            .mark_resource_ready_and_publish(&resource.id, &tokio::sync::broadcast::channel(8).0)
            .unwrap();
        assert_eq!(
            store
                .list_resources(&principal, &created.workbench.id)
                .unwrap()
                .len(),
            1
        );
        assert_eq!(
            store
                .events_after(&principal, &created.workbench.id, 0, 100)
                .unwrap()
                .len(),
            4
        );
        assert_eq!(
            store
                .usage(&principal, &created.workbench.id)
                .unwrap()
                .database_count,
            1
        );
    }

    #[test]
    fn key_is_scoped_and_rotation_has_bounded_overlap() {
        let (store, created) = setup();
        let events = tokio::sync::broadcast::channel(16).0;
        let other = store
            .create_workbench(
                &events,
                NewWorkbench {
                    owner_user_id: Some("local-super-admin".into()),
                    ..Default::default()
                },
            )
            .unwrap();
        let api_key = store
            .create_api_key(
                &events,
                "local-super-admin",
                &created.workbench.id,
                "Test key",
            )
            .unwrap()
            .api_key;
        let principal = store.authenticate(&api_key).unwrap();
        assert!(
            store
                .create_resource(&principal, &other.workbench.id, "mail", 1)
                .is_err()
        );
        let rotated = store
            .rotate_key(
                &events,
                "local-super-admin",
                &created.workbench.id,
                None,
                Some("Replacement"),
                60,
            )
            .unwrap();
        assert_eq!(rotated.generation, 2);
        assert!(store.authenticate(&api_key).is_ok());
        assert_eq!(
            store.authenticate(&rotated.api_key).unwrap().workbench_id,
            created.workbench.id
        );
        let immediate = store
            .rotate_key(
                &events,
                "local-super-admin",
                &created.workbench.id,
                None,
                Some("Immediate replacement"),
                0,
            )
            .unwrap();
        assert!(store.authenticate(&rotated.api_key).is_err());
        assert!(store.authenticate(&immediate.api_key).is_ok());
    }

    #[test]
    fn independently_named_keys_revoke_separately() {
        let (store, created) = setup();
        let events = tokio::sync::broadcast::channel(16).0;
        let first = store
            .create_api_key(
                &events,
                "local-super-admin",
                &created.workbench.id,
                "Android",
            )
            .unwrap();
        let second = store
            .create_api_key(&events, "local-super-admin", &created.workbench.id, "CI")
            .unwrap();
        assert!(store.authenticate(&first.api_key).is_ok());
        assert!(store.authenticate(&second.api_key).is_ok());
        let duplicate = store.create_api_key(
            &events,
            "local-super-admin",
            &created.workbench.id,
            "Android",
        );
        assert_eq!(
            duplicate.unwrap_err().status_code(),
            axum::http::StatusCode::CONFLICT
        );
        store
            .revoke_api_key(
                &events,
                "local-super-admin",
                &created.workbench.id,
                &first.key.id,
            )
            .unwrap();
        assert!(store.authenticate(&first.api_key).is_err());
        assert!(store.authenticate(&second.api_key).is_ok());
        assert!(
            store
                .create_api_key(&events, "other-user", &created.workbench.id, "Stolen")
                .is_err()
        );
    }

    #[test]
    fn tickets_revalidate_exact_key_and_browser_session() {
        let (store, created) = setup();
        let events = tokio::sync::broadcast::channel(16).0;
        let first = store
            .create_api_key(&events, "local-super-admin", &created.workbench.id, "First")
            .unwrap();
        let second = store
            .create_api_key(
                &events,
                "local-super-admin",
                &created.workbench.id,
                "Second",
            )
            .unwrap();
        let ticket = store
            .issue_ws_ticket(
                &store.authenticate(&second.api_key).unwrap(),
                &created.workbench.id,
            )
            .unwrap();
        let principal = store.consume_ws_ticket(&ticket).unwrap();
        store
            .rotate_key(
                &events,
                "local-super-admin",
                &created.workbench.id,
                Some(&first.key.id),
                Some("First replacement"),
                300,
            )
            .unwrap();
        store
            .revoke_api_key(
                &events,
                "local-super-admin",
                &created.workbench.id,
                &second.key.id,
            )
            .unwrap();
        assert!(
            store
                .authorize_workbench(&principal, &created.workbench.id)
                .is_err()
        );
        let active = store.authenticate(&first.api_key).unwrap();
        assert!(
            store
                .authorize_workbench(&active, &created.workbench.id)
                .is_ok()
        );

        let session = store.create_user_session("local-super-admin").unwrap();
        let user = store.session_user(&session).unwrap().unwrap();
        let principal = Principal {
            workbench_id: created.workbench.id.clone(),
            generation: 0,
            credential: CredentialKind::UserSession,
            token_hash: Some(hash_key(&store.key_secret, &session)),
            user_id: Some(user.id),
        };
        let ticket = store
            .issue_ws_ticket(&principal, &created.workbench.id)
            .unwrap();
        let principal = store.consume_ws_ticket(&ticket).unwrap();
        store.revoke_session(&session).unwrap();
        assert!(
            store
                .authorize_workbench(&principal, &created.workbench.id)
                .is_err()
        );
    }

    #[test]
    fn database_count_is_enforced_atomically() {
        let (store, created) = setup();
        let events = tokio::sync::broadcast::channel(16).0;
        store
            .update_workbench(
                &events,
                &created.workbench.id,
                "local-super-admin",
                None,
                Quotas {
                    database_count_limit: Some(1),
                    ..Default::default()
                },
            )
            .unwrap();
        let api_key = store
            .create_api_key(
                &events,
                "local-super-admin",
                &created.workbench.id,
                "Test key",
            )
            .unwrap()
            .api_key;
        let principal = store.authenticate(&api_key).unwrap();
        store
            .create_resource(&principal, &created.workbench.id, "mail", 1)
            .unwrap();
        let error = store
            .create_resource(&principal, &created.workbench.id, "notes", 1)
            .unwrap_err();
        assert_eq!(error.code(), "database_count_exceeded");
    }

    #[test]
    fn resource_name_is_not_a_path() {
        for name in [
            "",
            "Mail",
            "../mail",
            "mail.db",
            "-mail",
            "mail--db",
            "mail/db",
            "this-resource-name-is-longer-than-the-forty-eight-character-limit",
        ] {
            assert!(validate_resource_name(name).is_err(), "accepted {name}");
        }
        assert!(validate_resource_name("mail-android").is_ok());
    }

    #[test]
    fn superadmin_workbench_is_unlimited() {
        let store = Store::open_for_test();
        let events = tokio::sync::broadcast::channel(16).0;
        let created = store
            .create_workbench(
                &events,
                NewWorkbench {
                    owner_user_id: Some("local-super-admin".into()),
                    owner_is_superadmin: true,
                    ..Default::default()
                },
            )
            .unwrap();
        assert_eq!(created.workbench.database_count_limit, None);
        assert_eq!(created.workbench.storage_bytes_limit, None);
    }
}
