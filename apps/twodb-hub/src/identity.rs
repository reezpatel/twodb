use rand::RngExt;
use rusqlite::{OptionalExtension, params};
use serde::Serialize;

use crate::{
    error::{HubError, HubResult},
    store::{Event, Store, hash_key, new_id, now},
};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct User {
    pub id: String,
    pub email: String,
    pub is_superadmin: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApiKey {
    pub id: String,
    pub workbench_id: String,
    pub name: String,
    pub prefix: String,
    pub generation: i64,
    pub created_at: String,
    pub last_used_at: Option<String>,
    pub revoked_at: Option<String>,
    pub expires_at: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CreatedApiKey {
    pub key: ApiKey,
    pub api_key: String,
}

fn user_from_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<User> {
    Ok(User {
        id: row.get("id")?,
        email: row.get("email")?,
        is_superadmin: row.get("is_superadmin")?,
    })
}

fn key_from_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<ApiKey> {
    Ok(ApiKey {
        id: row.get("id")?,
        workbench_id: row.get("workbench_id")?,
        name: row.get("name")?,
        prefix: row.get("prefix")?,
        generation: row.get("generation")?,
        created_at: row.get("created_at")?,
        last_used_at: row.get("last_used_at")?,
        revoked_at: row.get("revoked_at")?,
        expires_at: row.get("expires_at")?,
    })
}

impl Store {
    pub fn ensure_development_user(&self) -> HubResult<()> {
        self.connection()?.execute(
            "INSERT OR IGNORE INTO hub_user(id, email, is_superadmin, workbench_limit, created_at) VALUES ('local-super-admin', 'admin@localhost', 1, NULL, ?1)",
            params![now()],
        )?;
        Ok(())
    }

    pub fn set_development_user_email(&self, email: &str) -> HubResult<()> {
        self.connection()?.execute(
            "UPDATE hub_user SET email=?2 WHERE id='local-super-admin'",
            params!["local-super-admin", email],
        )?;
        Ok(())
    }

    pub fn user(&self, id: &str) -> HubResult<User> {
        self.connection()?
            .query_row(
                "SELECT id, email, is_superadmin FROM hub_user WHERE id=?1 AND status='active'",
                params![id],
                user_from_row,
            )
            .optional()?
            .ok_or_else(|| HubError::unauthenticated("This Hub account is unavailable"))
    }

    pub fn session_user(&self, token: &str) -> HubResult<Option<User>> {
        self.connection()?
            .query_row(
                "SELECT u.id, u.email, u.is_superadmin FROM hub_session s JOIN hub_user u ON u.id=s.user_id WHERE s.token_hash=?1 AND s.revoked_at IS NULL AND s.expires_at > ?2 AND u.status='active'",
                params![hash_key(&self.key_secret, token), now()],
                user_from_row,
            )
            .optional()
            .map_err(Into::into)
    }

    pub fn create_user_session(&self, user_id: &str) -> HubResult<String> {
        self.user(user_id)?;
        let token = random_secret("hub_session_");
        let expires_at = expiry(time::Duration::hours(12))?;
        self.connection()?.execute(
            "INSERT INTO hub_session(id, user_id, token_hash, expires_at, created_at) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![new_id("session"), user_id, hash_key(&self.key_secret, &token), expires_at, now()],
        )?;
        Ok(token)
    }

    pub fn require_workbench_owner(&self, user_id: &str, workbench_id: &str) -> HubResult<()> {
        let role: Option<String> = self
            .connection()?
            .query_row(
                "SELECT role FROM hub_workbench_member WHERE workbench_id=?1 AND user_id=?2",
                params![workbench_id, user_id],
                |row| row.get(0),
            )
            .optional()?;
        if role.as_deref() != Some("owner") {
            return Err(HubError::permission_denied(
                "Only the workbench owner can manage API keys",
            ));
        }
        Ok(())
    }

    pub fn user_workbench_role(&self, user_id: &str, workbench_id: &str) -> HubResult<String> {
        self.connection()?
            .query_row(
                "SELECT m.role FROM hub_workbench_member m JOIN hub_workbench w ON w.id=m.workbench_id WHERE m.workbench_id=?1 AND m.user_id=?2 AND w.status='active'",
                params![workbench_id, user_id],
                |row| row.get(0),
            )
            .optional()?
            .ok_or_else(|| HubError::permission_denied("You do not have access to this workbench"))
    }

    pub fn list_api_keys(&self, user_id: &str, workbench_id: &str) -> HubResult<Vec<ApiKey>> {
        self.require_workbench_owner(user_id, workbench_id)?;
        let connection = self.connection()?;
        let mut statement = connection
            .prepare("SELECT * FROM hub_api_key WHERE workbench_id=?1 ORDER BY created_at DESC")?;
        Ok(statement
            .query_map(params![workbench_id], key_from_row)?
            .collect::<Result<Vec<_>, _>>()?)
    }

    pub fn create_api_key(
        &self,
        events: &tokio::sync::broadcast::Sender<Event>,
        user_id: &str,
        workbench_id: &str,
        name: &str,
    ) -> HubResult<CreatedApiKey> {
        self.require_workbench_owner(user_id, workbench_id)?;
        let name = validate_key_name(name)?;
        let mut created = new_api_key(workbench_id, name, 0);
        let mut connection = self.connection()?;
        let transaction =
            connection.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let generation: i64 = transaction.query_row(
            "SELECT COALESCE(MAX(generation), 0) + 1 FROM hub_api_key WHERE workbench_id=?1",
            params![workbench_id],
            |row| row.get(0),
        )?;
        created.key.generation = generation;
        let event = self.write_api_key(&transaction, &created)?;
        transaction.commit()?;
        let _ = events.send(event);
        Ok(created)
    }

    pub(crate) fn write_api_key(
        &self,
        transaction: &rusqlite::Connection,
        created: &CreatedApiKey,
    ) -> HubResult<Event> {
        let key = &created.key;
        transaction.execute(
            "INSERT INTO hub_api_key(id, workbench_id, name, key_hash, prefix, generation, created_at, expires_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![key.id, key.workbench_id, key.name, hash_key(&self.key_secret, &created.api_key), key.prefix, key.generation, key.created_at, key.expires_at],
        ).map_err(|error| match error {
            rusqlite::Error::SqliteFailure(code, _)
                if code.code == rusqlite::ErrorCode::ConstraintViolation =>
            {
                HubError::conflict("An API key with this name already exists")
            }
            other => HubError::from(other),
        })?;
        crate::store::insert_event(
            transaction,
            &key.workbench_id,
            "workbench.key.created",
            None,
            serde_json::json!({"keyId": key.id, "name": key.name, "prefix": key.prefix}),
            &now(),
        )
    }

    pub fn revoke_api_key(
        &self,
        events: &tokio::sync::broadcast::Sender<Event>,
        user_id: &str,
        workbench_id: &str,
        key_id: &str,
    ) -> HubResult<ApiKey> {
        self.require_workbench_owner(user_id, workbench_id)?;
        let mut connection = self.connection()?;
        let transaction = connection.transaction()?;
        let key = transaction
            .query_row(
                "UPDATE hub_api_key SET revoked_at=?3 WHERE id=?1 AND workbench_id=?2 AND revoked_at IS NULL RETURNING *",
                params![key_id, workbench_id, now()],
                key_from_row,
            )
            .optional()?
            .ok_or_else(|| HubError::not_found("API key not found or already revoked"))?;
        let event = crate::store::insert_event(
            &transaction,
            workbench_id,
            "workbench.key.revoked",
            None,
            serde_json::json!({"keyId": key.id, "prefix": key.prefix}),
            &now(),
        )?;
        transaction.commit()?;
        let _ = events.send(event);
        Ok(key)
    }
}

pub(crate) fn new_api_key(workbench_id: &str, name: &str, generation: i64) -> CreatedApiKey {
    let encoded = hex::encode(rand::rng().random::<[u8; 32]>());
    let api_key = format!("twodb_wb_{encoded}");
    CreatedApiKey {
        key: ApiKey {
            id: new_id("key"),
            workbench_id: workbench_id.to_owned(),
            name: name.to_owned(),
            prefix: format!("twodb_wb_{}…", &encoded[..8]),
            generation,
            created_at: now(),
            last_used_at: None,
            revoked_at: None,
            expires_at: None,
        },
        api_key,
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RotatedApiKey {
    pub api_key: String,
    pub key_prefix: String,
    pub generation: i64,
    pub previous_key_expires_at: String,
}

pub fn validate_key_name(name: &str) -> HubResult<&str> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 60 || name.chars().any(char::is_control) {
        return Err(HubError::invalid_input(
            "API key name must contain between 1 and 60 printable characters",
        ));
    }
    Ok(name)
}

pub fn random_secret(prefix: &str) -> String {
    use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
    format!(
        "{prefix}{}",
        URL_SAFE_NO_PAD.encode(rand::RngExt::random::<[u8; 32]>(&mut rand::rng()))
    )
}

pub fn expiry(duration: time::Duration) -> HubResult<String> {
    time::OffsetDateTime::now_utc()
        .saturating_add(duration)
        .format(&time::format_description::well_known::Rfc3339)
        .map_err(HubError::internal_error)
}
