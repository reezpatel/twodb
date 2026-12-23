//! Collects the plugins and checks that they fit together.
use crate::{Kernel, router::Entry};
use semver::{Version, VersionReq};
use std::{collections::HashMap, fmt, marker::PhantomData, path::Path, sync::Arc, time::Duration};
use twodb_sdk::{ContractInfo, Manifest, MethodInfo, Plugin, PluginInfo, Registrar, RunsOn, host, TableInfo, Visible, runtime::{Check, FileLimits, Offer, Storage}};
use twodb_workspace::{Keys, MasterKey, Tables, Workspaces};

struct Added {
    manifest: Manifest,
    contract_version: &'static str,
    methods: &'static [MethodInfo],
    /// From the contract; the others are in `offer`.
    synced: &'static [fn() -> TableInfo],
    offer: Offer,
}

/// `H` is the host. Adding a plugin that does not run there does not compile.
pub struct Builder<H> {
    plugins: Vec<Added>,
    time_limit: Duration,
    keys: Keys,
    storage: Option<Arc<dyn Storage>>,
    file_limits: FileLimits,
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
            file_limits: FileLimits { one_file: 2 << 30, workspace: None },
            host: PhantomData,
        }
    }

    pub fn plugin<P: Plugin + RunsOn<H>>(mut self) -> Self {
        self.plugins.push(Added {
            manifest: P::MANIFEST,
            contract_version: <P as PluginInfo>::Contract::VERSION,
            methods: <P as PluginInfo>::Contract::METHODS,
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
    /// By default 2 GB per file, and no limit for all files of a workspace together.
    pub fn file_limits(mut self, limits: FileLimits) -> Self {
        self.file_limits = limits;
        self
    }

    /// `folder` holds the database files of all workspaces.
    pub fn start(self, folder: impl AsRef<Path>) -> Result<Kernel, StartError> {
        let mut problems = vec![];
        let versions: HashMap<_, _> = self.plugins.iter().map(|p| (p.manifest.id, p.contract_version)).collect();
        let mut entries = HashMap::new();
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
            if p.manifest.capabilities.contains(&"kv.encrypted") && self.keys.current.is_none() {
                problems.push(format!("{id} uses kv.encrypted, which needs a master key"));
            }
            if p.manifest.capabilities.contains(&"blob") && self.storage.is_none() {
                problems.push(format!("{id} uses blob, which needs a file storage"));
            }
            for m in p.methods.iter().filter(|m| !p.offer.handlers.iter().any(|h| h.info.name == m.name)) {
                problems.push(format!("{} is in the contract, but {id} does not register it", m.name));
            }
        }
        let mut tables = Tables::default();
        let mut checks: HashMap<String, Vec<Check>> = HashMap::new();
        for p in self.plugins {
            let own: Vec<_> = p.synced.iter().map(|t| t()).chain(p.offer.tables).collect();
            problems.extend(check_tables(&own));
            for (table, check) in p.offer.checks {
                if !own.iter().any(|t| t.full_name() == table) {
                    problems.push(format!("{table} has a check, but is not registered"));
                }
                checks.entry(table).or_default().push(check);
            }
            tables.tables.extend(own);
            tables.migrations.push((p.manifest.id, p.offer.migrations));
            for h in p.offer.handlers {
                let name = h.info.name;
                let spaces = h.info.spaces.unwrap_or(p.manifest.spaces);
                if entries.insert(name, Entry { plugin: p.manifest.id, spaces, handler: h }).is_some() {
                    problems.push(format!("{name} is registered twice"));
                }
            }
        }
        if !problems.is_empty() {
            return Err(StartError(problems));
        }
        let folder = folder.as_ref();
        let workspaces = Workspaces::open(folder, tables, self.keys).map_err(|e| StartError(vec![format!("{}: {e}", folder.display())]))?;
        Ok(Kernel {
            methods: Arc::new(entries),
            checks: Arc::new(checks),
            workspaces,
            storage: self.storage,
            file_limits: self.file_limits,
            time_limit: self.time_limit,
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
