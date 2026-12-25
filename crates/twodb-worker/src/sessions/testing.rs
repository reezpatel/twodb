//! Only for tests: ends this program at a certain save, and shortens the waiting for agents.
use std::sync::atomic::{AtomicI64, AtomicU64, Ordering::SeqCst};
use std::time::Duration;

static DIE: AtomicI64 = AtomicI64::new(-1);
static PATIENCE: AtomicU64 = AtomicU64::new(0);

/// Each save has two places: before it is on the disk, and right after. The program ends without a word at the `n`th one, from 0.
pub fn die_at(n: u32) {
    DIE.store(n.into(), SeqCst);
}
fn place() {
    if DIE.load(SeqCst) >= 0 && DIE.fetch_sub(1, SeqCst) == 0 {
        // Nothing may run any more, not even what cleans up.
        rustix::process::kill_process(rustix::process::getpid(), rustix::process::Signal::KILL).expect("this program can be ended");
        loop {
            std::thread::park();
        }
    }
}
pub(super) fn before_save() {
    place();
}
pub(super) fn after_save() {
    place();
}

/// All waiting for an agent takes this long instead.
pub fn set_patience(d: Duration) {
    PATIENCE.store(d.as_millis() as u64, SeqCst);
}
pub(super) fn patience(usual: Duration) -> Duration {
    match PATIENCE.load(SeqCst) {
        0 => usual,
        ms => Duration::from_millis(ms),
    }
}
