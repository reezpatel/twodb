use crate::{
    CallError, Db, EncryptedKv, Error, Files, Has, Kv, Member, Method, Pieces, PluginInfo, Principal, Requires, Result, Scope,
    ServerEncryptedKv, ServerKv, SpaceId, StreamMethod, TraceId, UserId, capability,
    runtime::{Context, open},
};
use std::{marker::PhantomData, sync::Arc};

/// Everything plugin `P` can use while it answers one call.
pub struct Cx<P> {
    pub(crate) context: Context,
    plugin: PhantomData<P>,
}

impl<P> Clone for Cx<P> {
    fn clone(&self) -> Self {
        Cx { context: self.context.clone(), plugin: PhantomData }
    }
}

impl<P: PluginInfo> Cx<P> {
    #[doc(hidden)]
    pub fn new(context: Context) -> Self {
        Cx { context, plugin: PhantomData }
    }

    /// The user this work is done for, also when another plugin made the call.
    /// An error if the server started the work by itself.
    pub fn user(&self) -> Result<UserId> {
        self.context.scope.user.ok_or_else(|| Error::new("user_required", "This needs a signed-in user."))
    }
    /// Who made this call: the user, an API key, or another plugin.
    pub fn caller(&self) -> &Principal {
        &self.context.caller
    }
    /// The origin established by the host. A UI-provided capability flag is never authority.
    pub fn caller_origin(&self) -> crate::runtime::Origin {
        self.context.origin
    }
    pub fn scope(&self) -> &Scope {
        &self.context.scope
    }

    /// The workspace owner, resolved by the host rather than by a browser-provided role.
    pub async fn workspace_owner(&self) -> Result<UserId> {
        self.context.host.workspace_owner(self.context.scope.workspace).await
    }

    /// The same context with fewer spaces, e.g. to call a method that takes only one.
    pub fn in_spaces(&self, spaces: &[SpaceId]) -> Result<Self> {
        if spaces.iter().any(|s| !self.context.scope.spaces.contains(s)) {
            return Err(Error::new("scope.space_not_selected", "The user did not select this space."));
        }
        let mut cx = self.clone();
        cx.context.scope.spaces = spaces.to_vec();
        Ok(cx)
    }

    /// Works for a user who is not there, e.g. in a schedule. From here on everything has exactly the access of this user:
    /// tables, calls of other plugins, and jobs. **Take the user only from something that this user has agreed to**, never
    /// from a request.
    ///
    /// `user_inactive` if they are not a member any more. Methods with `interactive_only` or `only` stay closed. `trace`
    /// marks everything that follows; give the same one again when the work goes on. `reason` is for the log.
    pub async fn as_user(&self, user: UserId, spaces: &[SpaceId], trace: TraceId, reason: &'static str) -> Result<Self>
    where
        P: Has<capability::ActAsUser>,
    {
        let c = &self.context;
        c.host.check_user(c.scope.workspace, user, spaces.to_vec()).await?;
        tracing::info!(plugin = P::MANIFEST.id, %user, workspace = %c.scope.workspace, %trace, from = %c.scope.trace, reason, "acts for a user");
        let scope = Scope { workspace: c.scope.workspace, user: Some(user), spaces: spaces.to_vec(), trace };
        let context = Context {
            host: c.host.clone(),
            caller: Principal::Plugin(P::MANIFEST.id),
            scope,
            ignore_spaces: P::MANIFEST.spaces == crate::Spaces::None,
            about: None,
            job: None,
            origin: crate::runtime::Origin::Other,
            admin_method: false,
            out: None,
            news: Default::default(),
            agent: None,
            depth: c.depth,
        };
        Ok(Cx::new(context))
    }

    /// Goes on without the user of this call, with only what the server itself may do. Its jobs are not given up if this user leaves the
    /// workspace.
    pub fn as_server(&self) -> Self
    where
        P: Has<capability::ActAsUser>,
    {
        let c = &self.context;
        let context = Context {
            caller: Principal::Plugin(P::MANIFEST.id),
            scope: Scope { user: None, ..c.scope.clone() },
            ignore_spaces: true,
            origin: crate::runtime::Origin::Other,
            admin_method: false,
            out: None,
            news: Default::default(),
            ..c.clone()
        };
        Cx::new(context)
    }

    /// In a job, or while reacting to an event: a number that stays the same if the work is repeated, and that no other work of
    /// this workspace has. For doing something only once.
    pub fn work_number(&self) -> Option<i64> {
        self.context.job
    }

    /// Whether this server has the plugin and it is switched on. For those in `optional`.
    pub fn has_plugin(&self, id: &str) -> bool {
        self.context.host.is_plugin_on(id)
    }

    /// Everybody in the workspace. In a transaction, use [`Tx::members`](crate::Tx::members) and
    /// [`Tx::is_member`](crate::Tx::is_member).
    pub async fn members(&self) -> Result<Vec<Member>> {
        Db::<P>::new(self.context.clone()).tx(|tx| tx.members()).await
    }

    /// The tables of this plugin.
    pub fn db(&self) -> Db<P>
    where
        P: Has<capability::Db>,
    {
        Db::new(self.context.clone())
    }

    /// Raw content-addressed objects below this plugin's workspace prefix.
    pub fn bucket(&self) -> crate::Bucket
    where
        P: Has<capability::BlobBucket>,
    {
        crate::Bucket::new(self.context.clone(), P::MANIFEST.id)
    }

    /// Small values that need no table, such as settings and sync positions. Each plugin has its own
    /// keys in each workspace. The store does not know who may see a value.
    pub fn kv(&self) -> Kv<P>
    where
        P: Has<capability::Kv>,
    {
        Kv(Db::new(self.context.clone()))
    }
    /// The same for passwords, tokens and API keys. Values are encrypted, keys are not.
    pub fn encrypted_kv(&self) -> EncryptedKv<P>
    where
        P: Has<capability::KvEncrypted>,
    {
        EncryptedKv(Db::new(self.context.clone()))
    }

    /// Values shared by all workspaces, so never put data of one workspace here. Every method of this
    /// plugin can read them. Only a method with `only = "super_admin"` can change them.
    pub fn server_kv(&self) -> ServerKv<P>
    where
        P: Has<capability::KvServer>,
    {
        ServerKv(self.clone())
    }
    /// The same, encrypted.
    pub fn server_encrypted_kv(&self) -> ServerEncryptedKv<P>
    where
        P: Has<capability::KvServer>,
    {
        ServerEncryptedKv(self.clone())
    }

    /// The files that belong to rows of this plugin.
    pub fn files(&self) -> Files<P>
    where
        P: Has<capability::Blob>,
    {
        Files::new(self.context.clone())
    }

    /// Installation-level DNS and certificate management. Credentials never enter workspace rows.
    pub fn domains(&self) -> &twodb_domains::ServerDomains
    where
        P: Has<capability::Domains>,
    {
        self.context.host.domains()
    }

    pub fn file_limits(&self) -> crate::runtime::FileLimits {
        self.context.host.file_limits()
    }
    pub async fn shrink_image(&self, bytes: Vec<u8>, side: u32) -> Result<(Vec<u8>, bool)> {
        self.context.host.shrink_image(bytes, side).await
    }
    /// The kernel's current timestamp. Tests may advance it with `TestKernel::wait`.
    pub fn now(&self) -> i64 {
        self.context.host.now()
    }
    /// Bounded, aggregate-only request counters. No visitor or raw request attributes are retained.
    pub fn traffic(&self) -> &crate::runtime::TrafficBuffer {
        self.context.host.traffic()
    }
    /// Real workspace member names, for attribution only; never a permission decision.
    pub async fn user_name(&self, user: UserId) -> String {
        self.members()
            .await
            .ok()
            .and_then(|all| all.into_iter().find(|m| m.user == user).map(|m| m.name))
            .unwrap_or_else(|| "Workspace member".into())
    }
    /// Approved host mount roots, available only to explicitly server-hosted plugins.
    pub fn mounts(&self) -> Result<Arc<twodb_mounts::Mounts>>
    where
        P: Has<capability::FsMount>,
    {
        self.context
            .host
            .mounts()
            .ok_or_else(|| Error::new("mount.not_configured", "No approved mount roots are configured on this server."))
    }

    /// Encrypt/decrypt a small plugin-owned value, such as a scoped transfer ticket.
    /// The master key is held by the host; the plugin never sees it.
    pub fn seal(&self, key: &str, plain: &[u8]) -> Result<Vec<u8>> {
        self.context.host.seal(self.context.scope.workspace, P::MANIFEST.id, key, plain)
    }
    pub fn unseal(&self, key: &str, sealed: &[u8]) -> Result<Vec<u8>> {
        self.context.host.unseal(self.context.scope.workspace, P::MANIFEST.id, key, sealed)
    }

    /// Requests to other servers. Addresses in the network of this server are refused.
    pub fn http(&self) -> twodb_http::Http
    where
        P: Has<capability::HttpFetch>,
    {
        self.context.host.http()
    }

    /// Connections to other servers that do not speak HTTP, such as mail servers. Addresses in the network of
    /// this server are refused.
    pub fn connect(&self) -> twodb_http::Connector
    where
        P: Has<capability::NetConnect>,
    {
        self.context.host.connect()
    }

    /// Calls a method of this plugin, or of one listed in `requires`.
    pub async fn call<M>(&self, request: M) -> Result<M::Output, CallError<M::Error>>
    where
        M: Method,
        P: Requires<M::Contract>,
    {
        let reply = self.context.host.call(M::NAME, Box::new(request), self.next_context());
        Ok(open(reply.await?))
    }
    /// The same for a method with `stream`: `while let Some(piece) = pieces.next().await { piece?; }`.
    /// It stops when the result is dropped.
    pub fn stream<M>(&self, request: M) -> Pieces<M>
    where
        M: StreamMethod,
        P: Requires<M::Contract>,
    {
        let context = self.next_context();
        Pieces::new(|to| context.host.clone().call(M::NAME, Box::new(request), Context { out: Some(to), ..context }))
    }
    /// For calls that an AI decided to make, with exactly the access of the user of this call. The other plugin sees both. See [`AsAgent`].
    pub fn as_agent(&self) -> Result<crate::AsAgent>
    where
        P: Has<capability::ActAsAgent>,
    {
        Ok(crate::AsAgent::new(&self.context, P::MANIFEST.id, self.user()?))
    }
    /// The plugin whose AI made this call, or one that led to it. Not kept in jobs.
    pub fn agent(&self) -> Option<&'static str> {
        self.context.agent
    }
    fn next_context(&self) -> Context {
        Context { caller: Principal::Plugin(P::MANIFEST.id), depth: self.context.depth + 1, ..self.context.clone() }
    }
}
