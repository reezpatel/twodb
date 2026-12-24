use async_trait::async_trait;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

/// The time, replaceable for tests.
#[async_trait]
pub trait Clock: Send + Sync {
    /// In milliseconds since 1970.
    fn now(&self) -> i64;
    /// Returns once `now` is at least `at`. Must also be right after the computer slept.
    async fn until(&self, at: i64);
}

pub struct SystemClock;
#[async_trait]
impl Clock for SystemClock {
    fn now(&self) -> i64 {
        SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64)
    }
    async fn until(&self, at: i64) {
        // In short steps, because timers stand still while a computer sleeps.
        while let left @ 1.. = at - self.now() {
            tokio::time::sleep(Duration::from_millis(left.min(5_000) as u64)).await;
        }
    }
}
