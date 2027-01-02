//! Collects the plugins and checks that they fit together.
use crate::{
    Kernel,
    router::Entry,
    work::{JobEntry, WorkerEntry},
};
use semver::{Version, VersionReq};
use std::{collections::HashMap, fmt, marker::PhantomData, path::Path, sync::Arc, time::Duration};
use twodb_sdk::{
    ContractInfo, Manifest, MethodInfo, Plugin, PluginInfo, Registrar, RunsOn, Spaces, TableInfo, Visible, host,
    runtime::{Check, FileLimits, JobKind, Offer, Storage, When},
};
use twodb_workspace::{
    Keys, MasterKey, Tables, Workspaces,
    jobs::{EVENT, JOB, Rule, SCHEDULE, Schedule},
    version_number,
};

struct Added {
    manifest: Manifest,
    contract_version: &'static str,
    methods: &'static [MethodInfo],
    jobs: &'static [&'static str],
    /// From the contract; the others are in `offer`.
    synced: &'static [fn() -> TableInfo],
    offer: Offer,
}

/// Without what is only for other plugins, such as jobs.
#[derive(Debug, Clone, Copy)]
pub struct ContractDescription {
    pub id: &'static str,
    pub methods: &'static [MethodInfo],
    /// The synced ones.
    pub tables: &'static [fn() -> TableInfo],
}

/// `H` is the host. Adding a plugin that does not run there does not compile.
pub struct Builder<H> {
    plugins: Vec<Added>,
    time_limit: Duration,
    keys: Keys,
    storage: Option<Arc<dyn Storage>>,
    mounts: Option<Arc<twodb_mounts::Mounts>>,
    without_files: Vec<&'static str>,
    file_limits: FileLimits,
    private_hosts: Vec<String>,
    time_zone: String,
    acme_directory: Option<String>,
    acme_contact: Option<String>,
    jobs_at_once: usize,
    record_events: bool,
    record_pushes: bool,
    contact: String,
    host: PhantomData<H>,
}

/// Everything that is wrong, not only the first thing.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StartError(pub Vec<String>);

impl fmt::Display for StartError {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        write!(f, "cannot start:\n- {}", self.0.join("\n- "))
    }
}
impl std::error::Error for StartError {}

impl Kernel {
    pub fn server() -> Builder<host::Server> {
        Builder::new()
    }
    pub fn desktop() -> Builder<host::Desktop> {
        Builder::new()
    }
}

impl<H> Builder<H> {
    fn new() -> Self {
        Builder {
            plugins: vec![],
            time_limit: Duration::from_secs(60),
            keys: Keys::default(),
            storage: None,
            mounts: Some(Arc::new(twodb_mounts::Mounts::new(vec![]).expect("empty mount configuration"))),
            without_files: vec![],
            file_limits: FileLimits { one_file: 2 << 30, workspace: None },
            private_hosts: vec![],
            time_zone: "UTC".into(),
            acme_directory: None,
            acme_contact: None,
            jobs_at_once: 16,
            record_events: false,
            record_pushes: false,
            contact: "https://localhost".into(),
            host: PhantomData,
        }
    }

    pub fn plugin<P: Plugin + RunsOn<H>>(mut self) -> Self {
        self.plugins.push(Added {
            manifest: P::MANIFEST,
            contract_version: <P as PluginInfo>::Contract::VERSION,
            methods: <P as PluginInfo>::Contract::METHODS,
            jobs: <P as PluginInfo>::Contract::JOBS,
            synced: <P as PluginInfo>::Contract::TABLES,
            offer: Registrar::<P>::collect(),
        });
        self
    }

    /// How long a call from outside may take, with everything it calls. 60 seconds by default.
    pub fn time_limit(mut self, limit: Duration) -> Self {
        self.time_limit = limit;
        self
    }

    /// Needed if a plugin uses `kv.encrypted`. Keep a copy apart from the database backups: without
    /// it, the values cannot be read.
    pub fn master_key(mut self, key: MasterKey) -> Self {
        self.keys.current = Some(key);
        self
    }
    /// The key used before. Its values are encrypted with the new one when a workspace is opened.
    /// After `kernel.workspaces().renew_secrets()` it is no longer needed.
    pub fn old_master_key(mut self, key: MasterKey) -> Self {
        self.keys.old.push(key);
        self
    }

    /// Where files are kept, usually `twodb_files::S3`. Needed if a plugin uses `blob`.
    pub fn files(mut self, storage: impl Storage + 'static) -> Self {
        self.storage = Some(Arc::new(storage));
        self
    }
    /// Root names and host paths are installation configuration, not plugin request data.
    pub fn mounts(mut self, roots: Vec<twodb_mounts::RootConfig>) -> Self {
        match twodb_mounts::Mounts::new(roots) {
            Ok(mounts) => self.mounts = Some(Arc::new(mounts)),
            Err(_) => self.mounts = None,
        }
        self
    }
    /// By default 2 GB per file, and no limit for all files of a workspace together.
    pub fn file_limits(mut self, limits: FileLimits) -> Self {
        self.file_limits = limits;
        self
    }

    /// Hosts in the own network that plugins may send requests to.
    pub fn private_hosts(mut self, hosts: Vec<String>) -> Self {
        self.private_hosts = hosts;
        self
    }
    /// For schedules at fixed times, e.g. `Europe/Berlin`. `UTC` by default.
    /// Real ACME is opt-in and configured by the host. Tests can use a local directory URL.
    pub fn acme(mut self, directory: Option<String>, contact: Option<String>) -> Self {
        self.acme_directory = directory;
        self.acme_contact = contact;
        self
    }
    pub fn time_zone(mut self, name: impl Into<String>) -> Self {
        self.time_zone = name.into();
        self
    }
    /// How many jobs run at the same time, over all workspaces. 16 by default. Those with `agent` do not count.
    pub fn jobs_at_once(mut self, n: usize) -> Self {
        self.jobs_at_once = n.max(1);
        self
    }
    #[doc(hidden)]
    pub fn record_events(mut self) -> Self {
        self.record_events = true;
        self
    }
    /// For tests: notifications are not sent, but kept for [`Kernel::pushed`].
    pub fn record_pushes(mut self) -> Self {
        self.record_pushes = true;
        self
    }
    /// The address of this server, or `mailto:`. The services that pass on notifications want to know whom to ask.
    pub fn contact(mut self, address: &str) -> Self {
        self.contact = address.into();
        self
    }

    /// Takes this plugin away if it needs files and there is no [storage](Self::files). Says whether it did. For a server
    /// that should start without it; all others make `start` fail.
    pub fn leave_out_without_files(mut self, id: &str) -> (Self, bool) {
        let before = self.plugins.len();
        let has_files = self.storage.is_some();
        self.plugins.retain(|p| has_files || p.manifest.id != id || !p.manifest.capabilities.contains(&"blob"));
        let less = self.plugins.len() < before;
        (self, less)
    }

    /// Lets this plugin run without a [storage](Self::files), although it uses `blob`: everything works except files, which
    /// give `file.no_storage`.
    pub fn files_are_optional(mut self, id: &'static str) -> Self {
        self.without_files.push(id);
        self
    }

    /// What each plugin offers, e.g. to write types for other languages.
    pub fn contracts(&self) -> Vec<ContractDescription> {
        self.plugins.iter().map(|p| ContractDescription { id: p.manifest.id, methods: p.methods, tables: p.synced }).collect()
    }

    /// `folder` holds the database files of all workspaces.
    pub fn start(self, folder: impl AsRef<Path>) -> Result<Kernel, StartError> {
        let mut problems = vec![];
        if self.mounts.is_none() {
            problems.push("invalid configured mount roots".into());
        }
        let versions: HashMap<_, _> = self.plugins.iter().map(|p| (p.manifest.id, p.contract_version)).collect();
        let mut entries = HashMap::new();
        let mut websites = vec![];
        for (i, p) in self.plugins.iter().enumerate() {
            let id = p.manifest.id;
            if self.plugins[..i].iter().any(|o| o.manifest.id == id) {
                problems.push(format!("{id} was added twice"));
            }
            for (other, wanted) in p.manifest.requires {
                match versions.get(other) {
                    None => problems.push(format!("{id} requires {other}, which is missing")),
                    Some(found) if !fits(wanted, found) => problems.push(format!("{id} requires {other}-api {wanted}, but it is {found}")),
                    Some(_) => {}
                }
            }
            for (other, wanted) in p.manifest.optional {
                if let Some(found) = versions.get(other).filter(|f| !fits(wanted, f)) {
                    problems.push(format!("{id} can use {other}-api {wanted}, but it is {found}"));
                }
            }
            if p.manifest.capabilities.contains(&"kv.encrypted") && self.keys.current.is_none() {
                problems.push(format!("{id} uses kv.encrypted, which needs a master key"));
            }
            if p.manifest.capabilities.contains(&"push") && self.keys.current.is_none() {
                problems.push(format!("{id} uses push, which needs a master key"));
            }
            if p.manifest.capabilities.contains(&"kv.server") && self.keys.current.is_none() {
                problems.push(format!("{id} uses kv.server, which needs a master key"));
            }
            if p.manifest.capabilities.contains(&"blob") && self.storage.is_none() && !self.without_files.contains(&id) {
                problems.push(format!("{id} uses blob, which needs a file storage"));
            }
            for m in p.methods.iter().filter(|m| !p.offer.handlers.iter().any(|h| h.info.name == m.name)) {
                problems.push(format!("{} is in the contract, but {id} does not register it", m.name));
            }
        }
        for p in &self.plugins {
            for job in p.jobs.iter().filter(|j| !p.offer.jobs.iter().any(|h| h.kind == JobKind::Job && h.name == **j)) {
                problems.push(format!("{job} is in the contract, but {} does not register it", p.manifest.id));
            }
        }
        let zone = self.time_zone.parse().unwrap_or_else(|_| {
            problems.push(format!("there is no time zone {:?}", self.time_zone));
            Default::default()
        });
        let mut http = HashMap::new();
        let mut http_browser = HashMap::new();
        let mut webhooks = HashMap::new();
        let (mut jobs, mut workers): (HashMap<_, _>, Vec<WorkerEntry>) = Default::default();
        let plugins: Vec<_> = self.plugins.iter().map(|p| p.manifest.id).collect();
        let manifests: Vec<_> = self.plugins.iter().map(|p| p.manifest).collect();
        let mut tables = Tables::default();
        let (mut checks, mut changes): (HashMap<String, Vec<Check>>, HashMap<String, Vec<Check>>) = Default::default();
        for p in self.plugins {
            let own: Vec<_> = p.synced.iter().map(|t| t()).chain(p.offer.tables).collect();
            problems.extend(check_tables(&own));
            for (list, what, all) in [(p.offer.checks, "a check", &mut checks), (p.offer.changes, "an on_change", &mut changes)] {
                for (table, f) in list {
                    if !own.iter().any(|t| t.full_name() == table) {
                        problems.push(format!("{table} has {what}, but is not registered"));
                    }
                    all.entry(table).or_default().push(f);
                }
            }
            if let Some(minimum) = p.offer.minimum_app {
                match (Version::parse(minimum), Version::parse(p.contract_version)) {
                    (Ok(m), Ok(own)) if m <= own => {}
                    (Ok(_), _) => {
                        problems.push(format!("{} wants apps with {minimum}, but its contract is {}", p.manifest.id, p.contract_version))
                    }
                    (Err(e), _) => problems.push(format!("minimum_app of {}: {e}", p.manifest.id)),
                }
            }
            tables
                .versions
                .insert(p.manifest.id, (version_number(p.contract_version), version_number(p.offer.minimum_app.unwrap_or_default())));
            for s in &p.offer.searches {
                if let Some(t) = std::iter::once(s.table).chain(s.others()).find(|t| !own.iter().any(|o| o.full_name() == t.full_name())) {
                    problems.push(format!("the search of {} uses {}, which is not registered", s.table.full_name(), t.full_name()));
                }
            }
            tables.searches.extend(p.offer.searches);
            for f in p.offer.functions {
                let start = p.manifest.id.replace('-', "_") + "_";
                let good = f.name.strip_prefix(&start).is_some_and(|n| !n.is_empty() && !n.starts_with('_'))
                    && f.name.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_');
                if !good {
                    problems.push(format!("the SQL function {:?} must have a name like {start}key", f.name));
                }
                if f.args > 100 {
                    problems.push(format!("the SQL function {} has more than 100 values", f.name));
                }
                if tables.functions.iter().any(|o| o.name == f.name && o.args == f.args) {
                    problems.push(format!("the SQL function {} is registered twice", f.name));
                }
                tables.functions.push(f);
            }
            tables.tables.extend(own);
            tables.migrations.push((p.manifest.id, p.offer.migrations));
            tables.retired.extend(p.offer.retired);
            tables.shared.extend(p.offer.shared);
            tables.schema.extend(p.offer.schema.into_iter().map(|sql| (p.manifest.id, sql)));
            let (plugin, ignore_spaces) = (p.manifest.id, p.manifest.spaces == Spaces::None);
            for (name, when) in p.offer.schedules {
                let rule = match when {
                    When::Every(time) => Rule::every(time),
                    When::Cron(text) => Rule::cron(text, zone),
                };
                match rule {
                    Ok(rule) => tables.schedules.push(Schedule { plugin, name, rule }),
                    Err(e) => problems.push(format!("the schedule {name} of {plugin}: {e}")),
                }
            }
            for handler in p.offer.jobs {
                let name = handler.name;
                let (kind, what) = match handler.kind {
                    JobKind::Job => (JOB, "job"),
                    JobKind::Event => (EVENT, "event"),
                    JobKind::Schedule => (SCHEDULE, "schedule"),
                };
                if handler.kind == JobKind::Event {
                    tables.listeners.entry(name).or_default().push(plugin);
                }
                if jobs.insert((kind.to_string(), plugin.to_string(), name.to_string()), JobEntry { handler, ignore_spaces }).is_some() {
                    problems.push(format!("{plugin} registers the {what} {name} twice"));
                }
            }
            for handler in p.offer.workers {
                if workers.iter().any(|w| w.plugin == plugin && w.handler.name == handler.name) {
                    problems.push(format!("{plugin} registers the worker {} twice", handler.name));
                }
                workers.push(WorkerEntry { plugin, handler });
            }
            for h in p.offer.http {
                // A program that expects a certain API cannot select one.
                if !ignore_spaces {
                    problems.push(format!("{plugin} has an http_api, which needs spaces = \"none\""));
                }
                if http.insert(plugin, h).is_some() {
                    problems.push(format!("{plugin} registers http_api twice"));
                }
            }
            for h in p.offer.http_browser {
                if !ignore_spaces {
                    problems.push(format!("{plugin} has http_browser, which needs spaces = \"none\""));
                }
                if http_browser.insert(plugin, h).is_some() {
                    problems.push(format!("{plugin} registers http_browser twice"));
                }
            }
            for h in p.offer.webhooks {
                if webhooks.insert(plugin, h).is_some() {
                    problems.push(format!("{plugin} registers webhook twice"));
                }
            }
            for h in p.offer.websites {
                if websites.len() >= 1 {
                    problems.push("only one plugin may serve public hosts".into());
                }
                websites.push(h);
            }
            for h in p.offer.handlers {
                let name = h.info.name;
                let spaces = h.info.spaces.unwrap_or(p.manifest.spaces);
                if entries.insert(name, Entry { plugin: p.manifest.id, spaces, handler: h }).is_some() {
                    problems.push(format!("{name} is registered twice"));
                }
            }
        }
        problems.extend(tables.search_problems());
        let client = twodb_http::Http::new(&self.private_hosts).map_err(|e| problems.push(e.to_string())).ok();
        let connector = twodb_http::Connector::new(&self.private_hosts).map_err(|e| problems.push(e.to_string())).ok();
        let (Some(client), Some(connector), true) = (client, connector, problems.is_empty()) else { return Err(StartError(problems)) };
        let searches = tables.searches.iter().map(|s| (s.table.full_name(), s.clone())).collect();
        let by_name = tables.tables.iter().map(|t| (t.full_name(), *t)).collect();
        let folder = folder.as_ref();
        let workspaces = Workspaces::open(folder, tables, self.keys).map_err(|e| StartError(vec![format!("{}: {e}", folder.display())]))?;
        let domains = Arc::new(crate::domains::ServerDomains::new(workspaces.clone(), self.acme_directory, self.acme_contact));
        Ok(Kernel {
            methods: Arc::new(entries),
            http: Arc::new(http),
            websites: Arc::new(websites),
            http_browser: Arc::new(http_browser),
            webhooks: Arc::new(webhooks),
            client,
            domains,
            connector,
            checks: Arc::new(checks),
            changes: Arc::new(changes),
            tables: Arc::new(by_name),
            searches: Arc::new(searches),
            manifests: manifests.into(),
            plugins: plugins.into(),
            jobs: Arc::new(jobs),
            workers: workers.into(),
            running: Default::default(),
            jobs_at_once: self.jobs_at_once,
            record_events: self.record_events,
            pushed: self.record_pushes.then(Default::default),
            contact: self.contact.into(),
            time_moved: Default::default(),
            workspaces,
            storage: self.storage,
            mounts: self.mounts,
            file_limits: self.file_limits,
            time_limit: self.time_limit,
            live: Default::default(),
            traffic: Arc::new(Default::default()),
        })
    }
}

/// What the macro cannot see, because it knows only one table.
fn check_tables(all: &[TableInfo]) -> Vec<String> {
    let mut problems = vec![];
    for (i, t) in all.iter().enumerate() {
        let name = t.full_name();
        if all[..i].iter().any(|o| o.full_name() == name) {
            problems.push(format!("{name} is registered twice"));
        }
        if t.name.strip_prefix("t_").is_some_and(|n| n.chars().all(|c| c.is_ascii_digit())) {
            problems.push(format!("{name}: such names are for tables that are made while the server runs"));
        }
        let known = |other: &TableInfo| all.iter().any(|o| o.full_name() == other.full_name());
        match t.visible {
            Visible::Members { members, theirs, .. } => {
                let m = members();
                if !known(&m) {
                    problems.push(format!("{name}: {} is not registered", m.full_name()));
                }
                // Otherwise a member could turn their row into access to something else.
                let ids: Vec<_> = m.id_columns().collect();
                if !m.owner.is_some_and(|o| ids.contains(&o)) || !ids.contains(&theirs) {
                    problems.push(format!("{}: `{theirs}` and the `owner` column must both be #[id]", m.full_name()));
                }
            }
            Visible::Parent { mut parent, .. } => {
                for level in 0.. {
                    let p = parent();
                    if !known(&p) {
                        problems.push(format!("{name}: {} is not registered", p.full_name()));
                    }
                    let Visible::Parent { parent: next, .. } = p.visible else { break };
                    if level == 5 {
                        problems.push(format!("{name} has too many parents above each other"));
                        break;
                    }
                    parent = next;
                }
            }
            _ => {}
        }
    }
    problems
}

/// Both were checked while compiling: one by `plugin!`, the other by cargo.
fn fits(wanted: &str, found: &str) -> bool {
    matches!((VersionReq::parse(wanted), Version::parse(found)), (Ok(w), Ok(f)) if w.matches(&f))
}
