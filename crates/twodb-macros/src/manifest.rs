//! Reads and checks `plugin.toml`.
use semver::{Version, VersionReq};
use serde::Deserialize;

/// Every capability, and whether the desktop app has it. The server has all of them.
const CAPABILITIES: &[(&str, bool)] = &[
    ("act_as_agent", false),
    ("act_as_user", false),
    ("blob", true),
    ("blob.bucket", false),
    ("bus", true),
    ("db", true),
    ("db.ddl", true),
    ("domains", false),
    ("fs.mount", false),
    ("fs.workdir", true),
    ("http.api", false),
    ("http.browser", false),
    ("http.fetch", true),
    ("http.inbound", false),
    ("http.public", false),
    ("kv", true),
    ("kv.encrypted", true),
    ("kv.server", false),
    ("net.connect", false),
    ("push", false),
    ("queue", true),
    ("realtime", true),
    ("rtc", false),
    ("sandbox.worker", true),
    ("scheduler", true),
    ("workers", true),
];

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Manifest {
    pub id: String,
    pub version: Version,
    #[serde(default = "server_only")]
    pub hosts: Vec<Host>,
    #[serde(default)]
    pub requires: Vec<String>,
    /// Contracts of plugins that may be missing on a server.
    #[serde(default)]
    pub optional: Vec<String>,
    #[serde(default)]
    pub capabilities: Vec<String>,
    pub scope: ScopeSettings,
    #[serde(rename = "ui")]
    _ui: Option<Ui>,
}

#[derive(Deserialize, Clone, Copy, PartialEq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Host {
    Server,
    Desktop,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ScopeSettings {
    pub spaces: String,
}

/// Used by the app build, not by the kernel.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Ui {
    #[serde(rename = "bundle")]
    _bundle: String,
}

fn server_only() -> Vec<Host> {
    vec![Host::Server]
}

fn is_id(s: &str) -> bool {
    s.starts_with(|c: char| c.is_ascii_lowercase())
        && !s.ends_with('-')
        && s.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

impl Manifest {
    pub fn read(text: &str) -> Result<Manifest, String> {
        let m: Manifest = toml::from_str(text).map_err(|e| e.to_string())?;
        if !is_id(&m.id) {
            return Err(format!("id = {:?}: use small letters, digits and dashes", m.id));
        }
        if m.id == "kernel" {
            return Err("the id \"kernel\" belongs to the kernel".into());
        }
        if m.hosts.is_empty() {
            return Err("hosts is empty; leave it out for \"server\"".into());
        }
        for (i, c) in m.capabilities.iter().enumerate() {
            let Some((_, desktop)) = CAPABILITIES.iter().find(|(name, _)| name == c) else {
                let all: Vec<_> = CAPABILITIES.iter().map(|(name, _)| *name).collect();
                return Err(format!("unknown capability {c:?}; known are: {}", all.join(", ")));
            };
            if m.hosts.contains(&Host::Desktop) && !desktop {
                return Err(format!("the desktop app does not have the capability {c:?}, but `hosts` lists \"desktop\""));
            }
            if m.capabilities[..i].contains(c) {
                return Err(format!("the capability {c:?} is listed twice"));
            }
        }
        let required: Vec<_> = m.required()?.into_iter().chain(m.optional()?).collect();
        for (i, (id, _)) in required.iter().enumerate() {
            if *id == m.id || required[..i].iter().any(|(other, _)| other == id) {
                return Err(format!("requires or optional lists {id}-api twice; the plugin's own contract is always included"));
            }
        }
        Ok(m)
    }

    /// Plugin id and version of each required contract.
    pub fn required(&self) -> Result<Vec<(String, String)>, String> {
        contracts("requires", &self.requires)
    }
    pub fn optional(&self) -> Result<Vec<(String, String)>, String> {
        contracts("optional", &self.optional)
    }
}

fn contracts(field: &str, all: &[String]) -> Result<Vec<(String, String)>, String> {
    let one = |r: &String| {
        let (name, version) = r.split_once('@')?;
        VersionReq::parse(version).ok()?;
        let id = name.strip_suffix("-api").filter(|id| is_id(id))?;
        Some((id.to_string(), version.to_string()))
    };
    all.iter().map(|r| one(r).ok_or_else(|| format!("{field} = [{r:?}]: write it like \"example-api@^1\""))).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    const GOOD: &str = "id = 'example'\nversion = '0.1.0'\nscope.spaces = 'multi'\n";

    #[test]
    fn runs_on_the_server_unless_it_says_otherwise() {
        assert_eq!(Manifest::read(GOOD).ok().unwrap().hosts, [Host::Server]);
    }

    #[test]
    fn mistakes_are_explained() {
        for (added, wanted) in [
            ("hosts = []", "hosts is empty"),
            ("hosts = ['phone']", "unknown variant `phone`"),
            ("capabilities = ['fs']", "unknown capability \"fs\""),
            ("capabilities = ['db', 'db']", "listed twice"),
            ("hosts = ['desktop']\ncapabilities = ['db', 'push']", "the desktop app does not have the capability \"push\""),
            ("requires = ['tasks']", "write it like"),
            ("requires = ['tasks@^1']", "write it like"),
            ("requires = ['tasks-api@new']", "write it like"),
            ("requires = ['example-api@^1']", "twice"),
            ("requires = ['tasks-api@^1', 'tasks-api@^2']", "twice"),
            ("requires = ['tasks-api@^1']\noptional = ['tasks-api@^1']", "twice"),
            ("optional = ['tasks']", "optional = [\"tasks\"]: write it like"),
            ("tables = []", "unknown field `tables`"),
        ] {
            let e = Manifest::read(&format!("{GOOD}{added}")).err().unwrap_or_default();
            assert!(e.contains(wanted), "{added}: {e}");
        }
        for bad in ["kernel", "Example", "", "9lives", "a_b", "a-"] {
            assert!(Manifest::read(&GOOD.replace("example", bad)).is_err(), "{bad}");
        }
        assert!(Manifest::read(&GOOD.replace("0.1.0", "1")).is_err());
    }
}
