#![doc = include_str!("../README.md")]
mod memory;

pub use memory::MemoryFiles;
use tempfile::TempDir;
use twodb_kernel::{Builder, Kernel, MasterKey, OutsideCall, SignedIn};
use twodb_sdk::{Error, Id, Method, Result, Scope, SpaceId, UserId, host::Server};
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
        let kernel = plugins(Kernel::server().master_key(MasterKey::new([7; 32])).files(files.clone())).start(folder.path()).unwrap_or_else(|e| panic!("{e}"));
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

    /// Calls as an app does: through JSON, and only public methods. The user becomes a member.
    pub fn as_user(&self, name: &str) -> Caller<'_> {
        Caller { test: self, user: Some(user(name)), spaces: vec![], inside: false }
    }
    /// Calls as the server does for its own work, without a user.
    pub fn as_system(&self) -> Caller<'_> {
        Caller { test: self, user: None, spaces: vec![], inside: true }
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

    /// The error is the one a caller sees, e.g. with code `example.title_empty`.
    pub async fn call<M: Method>(&self, request: M) -> Result<M::Output> {
        let TestKernel { kernel, workspace: w, .. } = self.test;
        let mut spaces = vec![];
        for name in &self.spaces {
            spaces.push(self.test.space(name).await);
        }
        if let Some(user) = self.user {
            w.add_member(self::user(OWNER), user).await?;
        }
        let workspace = w.id();
        match self.user {
            Some(user) if !self.inside => {
                let params = serde_json::to_value(request).map_err(Error::internal)?;
                let reply = kernel.call_from_outside(OutsideCall { signed_in: SignedIn::User(user), workspace, spaces, method: M::NAME, params }).await?;
                serde_json::from_value(reply).map_err(Error::internal)
            }
            user => Ok(kernel.call_inside(Scope { workspace, user, spaces, trace: Id::new() }, request).await?),
        }
    }
}
