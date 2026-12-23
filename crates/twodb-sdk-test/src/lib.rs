#![doc = include_str!("../README.md")]
mod memory;

pub use memory::MemoryFiles;
use tempfile::TempDir;
use twodb_kernel::{Builder, Kernel, MasterKey, OutsideCall, SignedIn};
use twodb_sdk::{ApiKeyId, Error, Event, Id, Method, Result, Scope, SpaceId, StreamMethod, UserId, host::Server};
use twodb_workspace::Workspace;

const OWNER: &str = "the owner";

/// A kernel with one workspace, in a folder that is removed after the test.
pub struct TestKernel {
    kernel: Kernel,
    workspace: Workspace,
    files: MemoryFiles,
    _folder: TempDir,
}

impl TestKernel {
    /// Fails the test if the plugins do not fit together.
    pub async fn start(plugins: impl FnOnce(Builder<Server>) -> Builder<Server>) -> Self {
        let files = MemoryFiles::default();
        let folder = tempfile::tempdir().expect("a temporary folder");
        let kernel = plugins(Kernel::server().master_key(MasterKey::new([7; 32])).files(files.clone()).record_events()).start(folder.path()).unwrap_or_else(|e| panic!("{e}"));
        let workspace = kernel.workspaces().create("Test", user(OWNER)).await.expect("a workspace");
        TestKernel { kernel, workspace, files, _folder: folder }
    }
    pub fn kernel(&self) -> &Kernel {
        &self.kernel
    }
    /// The files, which are kept in memory. Uploads and downloads as an app does them.
    pub fn files(&self) -> &MemoryFiles {
        &self.files
    }
    pub fn workspace(&self) -> &Workspace {
        &self.workspace
    }
    /// The space with this name. It is created if it does not exist.
    pub async fn space(&self, name: &str) -> SpaceId {
        let found = self.workspace.spaces().await.expect("the spaces").into_iter().find(|s| s.name == name);
        match found {
            Some(s) => s.id,
            None => self.workspace.create_space(user(OWNER), name).await.expect("a space"),
        }
    }

    /// Runs all jobs, events and schedules that are due, and those they start. Gives back the name of each
    /// and what went wrong. Without this, nothing runs in the background.
    pub async fn run_jobs(&self) -> Vec<(String, Option<String>)> {
        self.kernel.run_due_jobs().await
    }
    /// Lets time pass for jobs, schedules and the clean-up.
    pub fn wait(&self, time: std::time::Duration) {
        self.kernel.move_time(time)
    }
    /// All events of this type so far, also if no plugin listens.
    pub async fn emitted<E: Event>(&self) -> Vec<E> {
        let read = |c: &twodb_sdk::runtime::Connection| {
            let mut q = c.prepare("SELECT payload FROM _kernel_job WHERE plugin = ?1 AND name = ?2 ORDER BY id").map_err(Error::internal)?;
            let rows = q.query_map([twodb_kernel::RECORDER, E::NAME], |r| r.get::<_, String>(0)).map_err(Error::internal)?;
            rows.map(|p| serde_json::from_str(&p.map_err(Error::internal)?).map_err(Error::internal)).collect::<Result<_>>()
        };
        self.workspace.transaction(read).await.expect("the events")
    }

    /// Calls as an app does: through JSON, and only public methods. The user becomes a member.
    pub fn as_user(&self, name: &str) -> Caller<'_> {
        Caller { test: self, user: Some(user(name)), spaces: vec![], inside: false, how: SignedIn::User }
    }
    /// The same for the owner of the workspace.
    pub fn as_owner(&self) -> Caller<'_> {
        self.as_user(OWNER)
    }
    /// Calls as the server does for its own work, without a user.
    pub fn as_system(&self) -> Caller<'_> {
        Caller { test: self, user: None, spaces: vec![], inside: true, how: SignedIn::User }
    }
}

/// The same name always gives the same id.
pub fn user(name: &str) -> UserId {
    Id::derived("test.user", name)
}

#[derive(Clone)]
pub struct Caller<'a> {
    test: &'a TestKernel,
    user: Option<UserId>,
    spaces: Vec<String>,
    inside: bool,
    how: fn(UserId) -> SignedIn,
}

impl Caller<'_> {
    /// Selects a space. Call it again to select several.
    pub fn in_space(mut self, name: &str) -> Self {
        self.spaces.push(name.into());
        self
    }
    /// Calls from inside the server, so internal methods can be tested too.
    pub fn inside(mut self) -> Self {
        self.inside = true;
        self
    }

    /// As a super admin who has just signed in.
    pub fn super_admin(mut self) -> Self {
        self.how = SignedIn::SuperAdmin;
        self
    }
    /// As a script with an API key of this user.
    pub fn api_key(mut self) -> Self {
        self.how = |user| SignedIn::ApiKey { key: ApiKeyId::derived("test.key", &user.to_string()), user };
        self
    }

    /// The error is the one a caller sees, e.g. with code `example.title_empty`.
    pub async fn call<M: Method>(&self, request: M) -> Result<M::Output> {
        let (kernel, workspace) = (&self.test.kernel, self.test.workspace.id());
        let spaces = self.enter().await?;
        match self.user {
            Some(user) if !self.inside => {
                let params = serde_json::to_value(request).map_err(Error::internal)?;
                let reply = kernel.call_from_outside(OutsideCall { signed_in: (self.how)(user), workspace, spaces, method: M::NAME, params }).await?;
                serde_json::from_value(reply).map_err(Error::internal)
            }
            user => Ok(kernel.call_inside(Scope { workspace, user, spaces, trace: Id::new() }, request).await?),
        }
    }

    /// For a method with `stream`: all pieces, and how it ended.
    pub async fn stream<M: StreamMethod>(&self, request: M) -> (Vec<M::Item>, Result<()>) {
        let (kernel, workspace) = (&self.test.kernel, self.test.workspace.id());
        let mut pieces = vec![];
        let work = async {
            let spaces = self.enter().await?;
            match self.user {
                Some(user) if !self.inside => {
                    let params = serde_json::to_value(request).map_err(Error::internal)?;
                    let (to, mut from) = tokio::sync::mpsc::channel(1);
                    let call = OutsideCall { signed_in: (self.how)(user), workspace, spaces, method: M::NAME, params };
                    let read = async {
                        while let Some(piece) = from.recv().await {
                            pieces.push(serde_json::from_value(piece).map_err(Error::internal)?);
                        }
                        Ok(())
                    };
                    let (done, read) = tokio::join!(kernel.stream_from_outside(call, to), read);
                    done.and(read)
                }
                user => {
                    let mut all = kernel.stream_inside(Scope { workspace, user, spaces, trace: Id::new() }, request).await?;
                    while let Some(piece) = all.next().await {
                        pieces.push(piece?);
                    }
                    Ok(())
                }
            }
        };
        let done = work.await;
        (pieces, done)
    }

    async fn enter(&self) -> Result<Vec<SpaceId>> {
        let mut spaces = vec![];
        for name in &self.spaces {
            spaces.push(self.test.space(name).await);
        }
        if let Some(user) = self.user {
            self.test.workspace.add_member(self::user(OWNER), user).await?;
        }
        Ok(spaces)
    }
}
