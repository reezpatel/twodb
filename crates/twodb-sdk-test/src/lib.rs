#![doc = include_str!("../README.md")]
mod memory;

pub use memory::MemoryFiles;
use tempfile::TempDir;
use twodb_kernel::{Builder, Kernel, MasterKey, OutsideCall, SignedIn};
use twodb_sdk::{
    ApiKeyId, ContractInfo, Error, Event, Id, Method, Result, Row, Scope, SpaceId, StreamMethod, TableInfo, UserId, Value, host::Server,
};
pub use twodb_workspace::sync::{Reason, Refused, Report, Waiting};
use twodb_workspace::{
    Workspace, app_schema,
    sync::{Device, Outcome},
};

const OWNER: &str = "the owner";

/// A kernel with one workspace, in a folder that is removed after the test.
pub struct TestKernel {
    kernel: Kernel,
    workspace: Workspace,
    files: MemoryFiles,
    _folder: Option<TempDir>,
}

impl TestKernel {
    /// Fails the test if the plugins do not fit together.
    pub async fn start(plugins: impl FnOnce(Builder<Server>) -> Builder<Server>) -> Self {
        let files = MemoryFiles::default();
        let folder = tempfile::tempdir().expect("a temporary folder");
        let kernel = plugins(Kernel::server().master_key(MasterKey::new([7; 32])).files(files.clone()).record_events().record_pushes())
            .start(folder.path())
            .unwrap_or_else(|e| panic!("{e}"));
        kernel.workspaces().set_user_name(user(OWNER), OWNER);
        let workspace = kernel.workspaces().create("Test", user(OWNER)).await.expect("a workspace");
        TestKernel { kernel, workspace, files, _folder: Some(folder) }
    }
    /// In a folder that stays, so that another program can go on there after this one was killed. Files are not kept.
    pub async fn start_in(folder: &std::path::Path, plugins: impl FnOnce(Builder<Server>) -> Builder<Server>) -> Self {
        let files = MemoryFiles::default();
        let kernel = plugins(Kernel::server().master_key(MasterKey::new([7; 32])).files(files.clone())).start(folder).unwrap_or_else(|e| panic!("{e}"));
        kernel.workspaces().set_user_name(user(OWNER), OWNER);
        let workspace = match kernel.workspaces().list().first() {
            Some(w) => kernel.workspaces().get(*w).expect("the workspace"),
            None => kernel.workspaces().create("Test", user(OWNER)).await.expect("a workspace"),
        };
        TestKernel { kernel, workspace, files, _folder: None }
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

    /// Starts a test kernel with installation-approved host roots.
    pub async fn start_with_mounts(plugins: impl FnOnce(Builder<Server>) -> Builder<Server>, roots: Vec<twodb_mounts::RootConfig>) -> Self {
        let files = MemoryFiles::default();
        let folder = tempfile::tempdir().expect("a temporary folder");
        let kernel = plugins(
            Kernel::server().master_key(MasterKey::new([7; 32])).files(files.clone()).mounts(roots).record_events().record_pushes(),
        )
        .start(folder.path())
        .unwrap_or_else(|e| panic!("{e}"));
        kernel.workspaces().set_user_name(user(OWNER), OWNER);
        let workspace = kernel.workspaces().create("Test", user(OWNER)).await.expect("a workspace");
        TestKernel { kernel, workspace, files, _folder: Some(folder) }
    }

    /// Runs the actual browser file route with the signed-in context of `name`.
    pub async fn browser_bytes(&self, name: &str, link: &str) -> Result<Vec<u8>> {
        let url = link.split_once('?').map_or((link, ""), |p| (p.0, p.1));
        let path = url.0.split_once("/api/b/twodrive").map(|p| p.1).unwrap_or(url.0).to_owned();
        let request = twodb_sdk::HttpRequest {
            method: twodb_sdk::http_types::Method::GET,
            path,
            query: url.1.into(),
            headers: Default::default(),
            browser_credential: None,
            body: Box::pin(futures_util::stream::empty()),
        };
        let mut reply = self.kernel.http_browser("twodrive", Some(SignedIn::User(user(name))), self.workspace.id(), request).await?;
        let mut bytes = Vec::new();
        while let Some(piece) = futures_util::StreamExt::next(&mut reply.body).await {
            bytes.extend_from_slice(&piece?);
        }
        if !reply.status.is_success() {
            return Err(Error::internal(format!("browser route returned {}: {}", reply.status, String::from_utf8_lossy(&bytes))));
        }
        Ok(bytes)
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
            let mut q =
                c.prepare("SELECT payload FROM _kernel_job WHERE plugin = ?1 AND name = ?2 ORDER BY id").map_err(Error::internal)?;
            let rows = q.query_map([twodb_kernel::RECORDER, E::NAME], |r| r.get::<_, String>(0)).map_err(Error::internal)?;
            rows.map(|p| serde_json::from_str(&p.map_err(Error::internal)?).map_err(Error::internal)).collect::<Result<_>>()
        };
        self.workspace.transaction(read).await.expect("the events")
    }

    /// An app of this user with the synced tables of contract `C`. The user becomes a member.
    pub async fn device<C: ContractInfo>(&self, name: &str) -> TestDevice<'_> {
        self.device_with(name, C::VERSION, C::TABLES).await
    }
    /// The same for an app with other tables, e.g. those of an older version.
    pub async fn device_with(&self, name: &str, version: &str, tables: &[fn() -> TableInfo]) -> TestDevice<'_> {
        self.kernel.workspaces().set_user_name(user(name), name);
        self.workspace.add_member(user(OWNER), user(name)).await.expect("a member");
        let device = Device::open(rusqlite::Connection::open_in_memory().expect("a database"), app_schema(&[(version, tables)]))
            .expect("the tables fit");
        TestDevice { test: self, user: user(name), device, limits: None }
    }

    /// Calls as an app does: through JSON, and only public methods. The user becomes a member.
    pub fn as_user(&self, name: &str) -> Caller<'_> {
        self.kernel.workspaces().set_user_name(user(name), name);
        Caller { test: self, user: Some(user(name)), spaces: vec![], inside: false, how: How::Person }
    }
    /// The same for the owner of the workspace.
    pub fn as_owner(&self) -> Caller<'_> {
        self.as_user(OWNER)
    }
    /// Calls as the server does for its own work, without a user.
    pub fn as_system(&self) -> Caller<'_> {
        Caller { test: self, user: None, spaces: vec![], inside: true, how: How::Person }
    }
}

/// An app that keeps synced tables and works offline. See [`TestKernel::device`].
pub struct TestDevice<'a> {
    test: &'a TestKernel,
    user: UserId,
    device: Device,
    limits: Option<twodb_kernel::SyncLimits>,
}
impl TestDevice<'_> {
    /// From now on it syncs with a key that has limits. It is the same key as that of `api_key`.
    pub fn limit(&mut self, reads: &[&str], changes: &[&str]) {
        let all = |l: &[&str]| l.iter().map(|s| s.to_string()).collect();
        self.limits = Some(twodb_kernel::SyncLimits { reads: all(reads), changes: all(changes) });
    }
    /// Changes tables with SQL, as an app does while it is offline.
    pub fn run(&self, sql: &str) {
        self.device.conn().execute_batch(sql).unwrap_or_else(|e| panic!("{sql}: {e}"));
    }
    /// Adds a row, and puts it in these spaces.
    pub fn insert<R: Row>(&self, row: &R, spaces: &[SpaceId]) {
        let (t, c) = (R::info(), self.device.conn());
        let values: Vec<_> = row.values().into_iter().map(sql_value).collect();
        let names: Vec<_> = t.columns.iter().map(|c| c.name).collect();
        let sql = format!("INSERT INTO {}({}) VALUES({})", t.full_name(), names.join(","), vec!["?"; names.len()].join(","));
        let id = values[t.columns.iter().position(|c| c.id).expect("an id")].clone();
        c.execute(&sql, rusqlite::params_from_iter(values)).unwrap_or_else(|e| panic!("{sql}: {e}"));
        for s in spaces {
            c.execute(&format!("INSERT INTO {} (item, space) VALUES(?1, ?2)", t.space_table()), rusqlite::params![id, s.to_string()])
                .expect("a space");
        }
    }
    /// All rows the device has, by id.
    pub fn all<R: Row>(&self) -> Vec<R> {
        let t = R::info();
        let (names, ids): (Vec<_>, Vec<_>) = (t.columns.iter().map(|c| c.name).collect(), t.id_columns().collect());
        let mut q = self
            .device
            .conn()
            .prepare(&format!("SELECT {} FROM {} ORDER BY {}", names.join(","), t.full_name(), ids.join(",")))
            .expect("the table");
        let rows =
            q.query_map([], |r| (0..names.len()).map(|i| r.get(i).map(row_value)).collect::<rusqlite::Result<Vec<_>>>()).expect("the rows");
        rows.map(|v| R::from_values(v.expect("a row")).expect("a row")).collect()
    }
    /// One value as text; "null" if there is none.
    pub fn get(&self, sql: &str) -> String {
        let read = |r: &rusqlite::Row| r.get(0);
        match self.device.conn().query_row(sql, [], read) {
            Ok(rusqlite::types::Value::Text(s)) => s,
            Ok(rusqlite::types::Value::Integer(n)) => n.to_string(),
            Ok(rusqlite::types::Value::Real(n)) => n.to_string(),
            Ok(_) | Err(rusqlite::Error::QueryReturnedNoRows) => "null".into(),
            Err(e) => panic!("{sql}: {e}"),
        }
    }
    pub fn has_unsent(&self) -> bool {
        self.device.has_unsent().expect("the unsent edits")
    }
    /// Sends the edits and fetches what is new.
    pub async fn sync(&mut self) -> Report {
        self.try_sync().await.unwrap_or_else(|e| panic!("{e:?}"))
    }
    pub async fn try_sync(&mut self) -> Result<Report> {
        let mut all = Report::default();
        loop {
            let request = self.device.request().map_err(Error::internal)?;
            let reply = match &self.limits {
                None => self.test.kernel.sync(self.user, self.test.workspace.id(), request).await?,
                Some(l) => {
                    self.test.kernel.sync_limited(key_of(self.user, ""), self.user, self.test.workspace.id(), request, l.clone()).await?
                }
            };
            match self.device.receive(&reply).map_err(Error::internal)? {
                Outcome::Done(r) => {
                    all.add(r);
                    return Ok(all);
                }
                Outcome::More(r) => all.add(r),
                Outcome::Repeat => {}
            }
        }
    }
}
fn sql_value(v: Value) -> rusqlite::types::Value {
    use rusqlite::types::Value as Sql;
    match v {
        Value::Null => Sql::Null,
        Value::Integer(n) => Sql::Integer(n),
        Value::Real(n) => Sql::Real(n),
        Value::Text(s) => Sql::Text(s),
        Value::Blob(b) => Sql::Blob(b),
    }
}
fn row_value(v: rusqlite::types::Value) -> Value {
    use rusqlite::types::Value as Sql;
    match v {
        Sql::Null => Value::Null,
        Sql::Integer(n) => Value::Integer(n),
        Sql::Real(n) => Value::Real(n),
        Sql::Text(s) => Value::Text(s),
        Sql::Blob(b) => Value::Blob(b),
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
    how: How,
}
#[derive(Clone)]
enum How {
    Person,
    SuperAdmin,
    ApiKey(String),
}
impl How {
    fn sign(&self, user: UserId) -> SignedIn {
        match self {
            How::Person => SignedIn::User(user),
            How::SuperAdmin => SignedIn::SuperAdmin(user),
            How::ApiKey(name) => SignedIn::ApiKey { key: key_of(user, name), user },
        }
    }
}
fn key_of(user: UserId, name: &str) -> ApiKeyId {
    ApiKeyId::derived("test.key", &format!("{user}/{name}"))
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
        self.how = How::SuperAdmin;
        self
    }
    /// As a script with an API key of this user.
    pub fn api_key(self) -> Self {
        self.api_key_named("")
    }
    /// With another key of the same user.
    pub fn api_key_named(mut self, name: &str) -> Self {
        self.how = How::ApiKey(name.into());
        self
    }

    /// The error is the one a caller sees, e.g. with code `example.title_empty`.
    pub async fn call<M: Method>(&self, request: M) -> Result<M::Output> {
        let (kernel, workspace) = (&self.test.kernel, self.test.workspace.id());
        let spaces = self.enter().await?;
        match self.user {
            Some(user) if !self.inside => {
                let params = serde_json::to_value(request).map_err(Error::internal)?;
                let reply = kernel
                    .call_from_outside(OutsideCall { signed_in: self.how.sign(user), workspace, spaces, method: M::NAME, params })
                    .await?;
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
                    let call = OutsideCall { signed_in: self.how.sign(user), workspace, spaces, method: M::NAME, params };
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
