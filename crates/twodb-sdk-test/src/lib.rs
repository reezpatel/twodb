#![doc = include_str!("../README.md")]
use twodb_kernel::{Builder, Kernel, OutsideCall, SignedIn};
use twodb_sdk::{Error, Id, Method, Result, Scope, SpaceId, UserId, WorkspaceId, host::Server};

pub struct TestKernel {
    kernel: Kernel,
    workspace: WorkspaceId,
}

impl TestKernel {
    /// Fails the test if the plugins do not fit together.
    #[track_caller]
    pub fn start(plugins: impl FnOnce(Builder<Server>) -> Builder<Server>) -> Self {
        let kernel = plugins(Kernel::server()).start().unwrap_or_else(|e| panic!("{e}"));
        TestKernel { kernel, workspace: Id::derived("test.workspace", "test") }
    }
    pub fn kernel(&self) -> &Kernel {
        &self.kernel
    }
    pub fn workspace(&self) -> WorkspaceId {
        self.workspace
    }

    /// Calls as an app does: through JSON, and only public methods.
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
pub fn space(name: &str) -> SpaceId {
    Id::derived("test.space", name)
}

#[derive(Clone)]
pub struct Caller<'a> {
    test: &'a TestKernel,
    user: Option<UserId>,
    spaces: Vec<SpaceId>,
    inside: bool,
}

impl Caller<'_> {
    /// Selects a space. Call it again to select several.
    pub fn in_space(mut self, name: &str) -> Self {
        self.spaces.push(space(name));
        self
    }
    /// Calls from inside the server, so internal methods can be tested too.
    pub fn inside(mut self) -> Self {
        self.inside = true;
        self
    }

    /// The error is the one a caller sees, e.g. with code `example.title_empty`.
    pub async fn call<M: Method>(&self, request: M) -> Result<M::Output> {
        let (kernel, workspace, spaces) = (&self.test.kernel, self.test.workspace, self.spaces.clone());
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
