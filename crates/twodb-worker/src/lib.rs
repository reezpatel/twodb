//! The worker of Decode.
pub mod folder;
pub mod hub;
pub mod sessions;
pub mod wire;

/// The release this was built for.
pub const VERSION: &str = match option_env!("TWODB_VERSION") {
    Some(v) => v,
    None => "dev",
};

/// A Mac allows a program only 256 open files and connections, which many sessions, terminals and jobs would use up. What is started from
/// here, such as `twodb-holder`, gets this too.
pub fn allow_more_files() {
    use rustix::process::{Resource, Rlimit, getrlimit, setrlimit};
    const ENOUGH: u64 = 10_240;
    let now = getrlimit(Resource::Nofile);
    let enough = now.maximum.map_or(ENOUGH, |m| m.min(ENOUGH));
    if now.current.is_some_and(|c| c < enough)
        && let Err(e) = setrlimit(Resource::Nofile, Rlimit { current: Some(enough), maximum: now.maximum })
    {
        tracing::warn!("Only {:?} files can be open at the same time: {e}", now.current);
    }
}
