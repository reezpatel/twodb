//! Work that has to be done from time to time.
use crate::Kernel;
use twodb_sdk::{
    Error,
    runtime::{Storage, image_versions},
};
use std::time::Duration;
use twodb_workspace::Workspace;

const DAY: i64 = 24 * 60 * 60;
/// Deleted files stay this long, so a backup of the database still has all its files.
const KEEP_DAYS: i64 = 30;

impl Kernel {
    /// Finishes deleting spaces, removes files that were deleted 30 days ago, and forgets uploads that
    /// never arrived, old jobs, and changes that all devices have had 30 days to fetch. [`run`](Self::run) calls it every hour. A problem in one workspace goes to the log and does
    /// not stop the others.
    pub async fn clean_up(&self) {
        self.clean_up_at(self.now() / 1000).await
    }

    #[doc(hidden)]
    pub async fn clean_up_at(&self, now: i64) {
        for id in self.workspaces.list() {
            let result = async {
                let w = self.workspaces.get(id)?;
                w.finish_deleting().await?;
                w.forget_jobs(now * 1000).await?;
                w.trim_history(Duration::from_secs((KEEP_DAYS * DAY) as u64)).await?;
                match &self.storage {
                    Some(s) => clean_files(&w, &**s, now).await,
                    None => Ok(()),
                }
            };
            if let Err(e) = result.await {
                tracing::error!(workspace = %id, detail = e.detail, "clean-up failed: {e}");
            }
        }
        if let Some(s) = &self.storage
            && let Err(e) = self.clean_gone(&**s, now).await
        {
            tracing::error!(detail = e.detail, "clean-up of deleted workspaces failed: {e}");
        }
    }

    async fn clean_gone(&self, storage: &dyn Storage, now: i64) -> Result<(), Error> {
        for id in self.workspaces.gone(now - KEEP_DAYS * DAY).map_err(Error::internal)? {
            loop {
                let keys = storage.list(&format!("{id}/")).await?;
                if keys.is_empty() {
                    break;
                }
                for key in keys {
                    storage.delete(&key).await?;
                }
            }
            self.workspaces.forget_gone(id).map_err(Error::internal)?;
        }
        Ok(())
    }
}

async fn clean_files(w: &Workspace, storage: &dyn Storage, now: i64) -> Result<(), Error> {
    // A large upload may still be running after its link has ended.
    let ended = now - DAY;
    loop {
        let open = w.open_uploads(ended).await?;
        if open.is_empty() {
            break;
        }
        for f in open {
            let key = format!("{}/{}/{}", w.id(), f.plugin, f.id);
            let size = storage.size(&key).await?;
            let arrived = size == Some(f.size);
            if size.is_some() && !arrived {
                storage.delete(&key).await?;
            }
            w.close_upload(f, ended, arrived).await?;
        }
    }
    loop {
        let deleted = w.take_deleted_files(now - KEEP_DAYS * DAY).await?;
        if deleted.is_empty() {
            return Ok(());
        }
        for f in deleted {
            let key = format!("{}/{}/{}", w.id(), f.plugin, f.id);
            if f.image {
                for version in image_versions(&key) {
                    storage.delete(&version).await?;
                }
            }
            storage.delete(&key).await?;
            w.forget_file(f.id).await?;
        }
    }
}
