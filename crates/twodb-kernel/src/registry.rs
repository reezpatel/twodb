//! Collects the plugins and checks that they fit together.
use crate::{Kernel, router::Entry};
use semver::{Version, VersionReq};
use std::{collections::HashMap, fmt, marker::PhantomData, path::Path, time::Duration};
use twodb_sdk::{ContractInfo, Manifest, MethodInfo, Plugin, PluginInfo, Registrar, RunsOn, host, runtime::Handler};
use twodb_workspace::Workspaces;

struct Added {
    manifest: Manifest,
    contract_version: &'static str,
    methods: &'static [MethodInfo],
    handlers: Vec<Handler>,
}

/// `H` is the host. Adding a plugin that does not run there does not compile.
pub struct Builder<H> {
    plugins: Vec<Added>,
    time_limit: Duration,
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
        Builder { plugins: vec![], time_limit: Duration::from_secs(60), host: PhantomData }
    }

    pub fn plugin<P: Plugin + RunsOn<H>>(mut self) -> Self {
        self.plugins.push(Added {
            manifest: P::MANIFEST,
            contract_version: <P as PluginInfo>::Contract::VERSION,
            methods: <P as PluginInfo>::Contract::METHODS,
            handlers: Registrar::<P>::collect(),
        });
        self
    }

    /// How long a call from outside may take, with everything it calls. 60 seconds by default.
    pub fn time_limit(mut self, limit: Duration) -> Self {
        self.time_limit = limit;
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
            for m in p.methods.iter().filter(|m| !p.handlers.iter().any(|h| h.info.name == m.name)) {
                problems.push(format!("{} is in the contract, but {id} does not register it", m.name));
            }
        }
        for p in self.plugins {
            for h in p.handlers {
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
        let workspaces = Workspaces::open(folder, db_sync::Schema::new()).map_err(|e| StartError(vec![format!("{}: {e}", folder.display())]))?;
        Ok(Kernel::new(entries, workspaces, self.time_limit))
    }
}

/// Both were checked while compiling: one by `plugin!`, the other by cargo.
fn fits(wanted: &str, found: &str) -> bool {
    matches!((VersionReq::parse(wanted), Version::parse(found)), (Ok(w), Ok(f)) if w.matches(&f))
}
