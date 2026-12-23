//! Limits how much one caller can ask.
use std::{
    collections::HashMap,
    hash::Hash,
    net::IpAddr,
    sync::Mutex,
    time::{Duration, Instant},
};

const MOST: usize = 50_000;

/// Each caller may do `burst` at once, and `per_second` over time.
pub(crate) struct Limit<K> {
    per_second: f64,
    burst: f64,
    /// What is left, and when that was.
    left: Mutex<HashMap<K, (f64, Instant)>>,
}
impl<K: Hash + Eq> Limit<K> {
    pub fn new(per_second: f64, burst: f64) -> Self {
        Limit { per_second, burst, left: Default::default() }
    }
    /// The error is how long to wait.
    pub fn take(&self, who: K, n: usize) -> Result<(), Duration> {
        let (now, n) = (Instant::now(), n as f64);
        let mut all = self.left.lock().unwrap_or_else(|e| e.into_inner());
        let refill = |(left, at): (f64, Instant)| (left + (now - at).as_secs_f64() * self.per_second).min(self.burst);
        if all.len() >= MOST {
            all.retain(|_, v| refill(*v) < self.burst);
            if all.len() >= MOST {
                all.clear(); // better than running out of memory
            }
        }
        let left = all.get(&who).map_or(self.burst, |v| refill(*v));
        // More than the burst can never be paid, so it only empties it.
        let enough = left >= n.min(self.burst);
        all.insert(who, (if enough { (left - n).max(0.0) } else { left }, now));
        if enough { Ok(()) } else { Err(Duration::from_secs_f64((n.min(self.burst) - left) / self.per_second)) }
    }
}

/// One home usually has a whole IPv6 network.
pub(crate) fn network(ip: IpAddr) -> IpAddr {
    match ip.to_canonical() {
        IpAddr::V6(v6) => IpAddr::V6((u128::from(v6) >> 64 << 64).into()),
        v4 => v4,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn limit() {
        let l = Limit::new(1000.0, 5.0);
        assert!((0..5).all(|_| l.take("a", 1).is_ok()));
        assert!(l.take("a", 5).unwrap_err() <= Duration::from_millis(5));
        assert!(l.take("b", 100).is_ok() && l.take("b", 4).is_err(), "each has their own");
        std::thread::sleep(Duration::from_millis(20));
        assert!(l.take("a", 5).is_ok() && l.take("a", 5).is_err(), "never more than the burst");
        let ip = |s: &str| network(s.parse().unwrap());
        assert_eq!(ip("2001:db8:1:2:3::4"), ip("2001:db8:1:2:9::"));
        assert_ne!(ip("2001:db8:1:2::"), ip("2001:db8:1:3::"));
        assert_ne!(ip("10.0.0.1"), ip("10.0.0.2"));
        assert_eq!(ip("::ffff:10.0.0.1"), ip("10.0.0.1"));
    }
}
