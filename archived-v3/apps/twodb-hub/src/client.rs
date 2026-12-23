//! Client-side Turso connection for TwoDB applications.
//!
//! SQL always executes against the local database. This module does not expose
//! remote SQL over Hub RPC; synchronization uses the authenticated Turso routes.

use std::path::Path;

use turso::sync::{Builder, Database, DatabaseSyncStats};

pub struct HubDatabase {
    database: Database,
}

impl HubDatabase {
    /// Open a synchronized application database. Token resolution happens before
    /// each sync request, so a key rotation can update this callback's secret
    /// without recreating the local file.
    pub async fn open<F, Fut>(
        local_path: impl AsRef<Path>,
        sync_url: impl Into<String>,
        workbench_api_key: F,
    ) -> Result<Self, turso::Error>
    where
        F: Fn() -> Fut + Send + Sync + 'static,
        Fut: std::future::Future<Output = Result<String, turso::Error>> + Send + 'static,
    {
        let path = local_path
            .as_ref()
            .to_str()
            .ok_or_else(|| turso::Error::Misuse("Hub database path must be valid UTF-8".into()))?;
        let database = Builder::new_remote(path)
            .with_remote_url(sync_url)
            .with_auth_token_fn(workbench_api_key)
            .with_client_name("twodb-hub-client")
            .build()
            .await?;
        Ok(Self { database })
    }

    /// Local SQL connection. Queries and migrations use ordinary Turso SQL.
    pub async fn connect(&self) -> Result<turso::Connection, turso::Error> {
        self.database.connect().await
    }

    pub async fn push(&self) -> Result<(), turso::Error> {
        self.database.push().await
    }
    pub async fn pull(&self) -> Result<bool, turso::Error> {
        self.database.pull().await
    }
    pub async fn checkpoint(&self) -> Result<(), turso::Error> {
        self.database.checkpoint().await
    }
    pub async fn stats(&self) -> Result<DatabaseSyncStats, turso::Error> {
        self.database.stats().await
    }
}

pub fn application_sync_url(hub_public_url: &str, internal_database_name: &str) -> String {
    format!(
        "{}/api/v1/sync/databases/{}",
        hub_public_url.trim_end_matches('/'),
        internal_database_name
    )
}
