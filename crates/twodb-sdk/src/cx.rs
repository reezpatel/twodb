use crate::{
    CallError, Db, EncryptedKv, Member, Error, Files, Has, Kv, Method, Pieces, PluginInfo, Principal, Requires, Result, Scope, ServerEncryptedKv, ServerKv, StreamMethod, SpaceId, UserId, capability,
    runtime::{Context, open},
};
use std::marker::PhantomData;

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
    /// Raw content-addressed objects below this plugin's workspace prefix.
    pub fn bucket(&self) -> crate::Bucket
    where
        P: Has<capability::BlobBucket>,
    {
        crate::Bucket::new(self.context.clone(), P::MANIFEST.id)
    }

    /// Installation-level DNS and certificate management. Credentials never enter workspace rows.
    pub fn domains(&self) -> &twodb_domains::ServerDomains
    where
        P: Has<capability::Domains>,
    {
        self.context.host.domains()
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
        self.members().await.ok().and_then(|all| all.into_iter().find(|m| m.user == user).map(|m| m.name)).unwrap_or_else(|| "Workspace member".into())
    }

    pub fn scope(&self) -> &Scope {
        &self.context.scope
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
    fn next_context(&self) -> Context {
        Context { caller: Principal::Plugin(P::MANIFEST.id), depth: self.context.depth + 1, ..self.context.clone() }
    }
}
