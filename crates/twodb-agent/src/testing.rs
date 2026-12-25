//! For the test that stops the server at every step.
use std::sync::atomic::{AtomicI64, Ordering::SeqCst};

static LEFT: AtomicI64 = AtomicI64::new(-1);

/// The program ends at once, as if it was killed, before or after the `n`th change that a job makes, counted from 0.
pub fn die_at(n: i64) {
    LEFT.store(n + 1, SeqCst);
}
pub(crate) fn step() {
    if LEFT.load(SeqCst) >= 0 && LEFT.fetch_sub(1, SeqCst) == 1 {
        std::process::abort();
    }
}
