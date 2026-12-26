use crate::{ContractInfo, Registrar, Spaces};

pub trait Plugin: PluginInfo + Sized {
    /// Says what the plugin offers. Runs once, when the kernel starts.
    fn register(r: &mut Registrar<Self>);
}

/// What `plugin!` read from the manifest.
pub trait PluginInfo: Send + Sync + 'static {
    type Contract: ContractInfo;
    const MANIFEST: Manifest;
}

#[derive(Debug, Clone, Copy)]
pub struct Manifest {
    pub id: &'static str,
    pub version: &'static str,
    /// Plugin id and version of each required contract.
    pub requires: &'static [(&'static str, &'static str)],
    /// The same for those that may be missing. Then calls fail with `method_not_found`, and there are no events.
    pub optional: &'static [(&'static str, &'static str)],
    /// As written in the manifest, e.g. `kv.encrypted`.
    pub capabilities: &'static [&'static str],
    pub spaces: Spaces,
}

/// The plugin may call the methods of contract `C`. It is in `requires` or `optional`.
#[diagnostic::on_unimplemented(
    message = "the plugin `{Self}` does not require `{C}`",
    label = "belongs to a contract that is not required",
    note = "add it to `requires` in plugin.toml, e.g. requires = [\"example-api@^1\"]"
)]
pub trait Requires<C> {}

/// The plugin declares capability `C`.
#[diagnostic::on_unimplemented(
    message = "the plugin `{Self}` does not declare the capability `{C}`",
    label = "needs a capability that is not declared",
    note = "add it to `capabilities` in plugin.toml"
)]
pub trait Has<C> {}

/// The plugin can run in host `H`.
#[diagnostic::on_unimplemented(message = "the plugin `{Self}` does not run on `{H}`", note = "`hosts` in its plugin.toml says where it can run")]
pub trait RunsOn<H> {}

/// Where plugins can run.
pub mod host {
    #[derive(Debug)]
    pub struct Server;
    #[derive(Debug)]
    pub struct Desktop;
}

#[doc(hidden)]
pub const fn same_text(a: &str, b: &str) -> bool {
    let (a, b) = (a.as_bytes(), b.as_bytes());
    let mut i = 0;
    while i < a.len() && i < b.len() && a[i] == b[i] {
        i += 1;
    }
    i == a.len() && i == b.len()
}
