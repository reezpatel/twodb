//! Finds out that the computer has another network, or was asleep. Then everything is tried again at once.
use std::{collections::BTreeSet, net::IpAddr, time::{Duration, Instant, SystemTime}};
use twodb_client::Client;

const EVERY: Duration = Duration::from_secs(5);
/// So much later than expected: it was asleep.
const ASLEEP: Duration = Duration::from_secs(20);

/// The addresses of this computer that lead somewhere.
fn addresses() -> BTreeSet<IpAddr> {
    if_addrs::get_if_addrs().unwrap_or_default().into_iter().map(|i| i.ip()).filter(leads_out).collect()
}
fn leads_out(ip: &IpAddr) -> bool {
    match ip {
        IpAddr::V4(a) => !a.is_loopback() && !a.is_link_local(),
        IpAddr::V6(a) => !a.is_loopback() && !a.is_unicast_link_local(),
    }
}
/// Losing the network is no reason to try anything.
fn is_new(before: &BTreeSet<IpAddr>, now: &BTreeSet<IpAddr>) -> bool {
    now.iter().any(|a| !before.contains(a))
}
/// The clock of the system goes on while the computer sleeps, the other one may not.
fn slept(by_clock: Duration, by_timer: Duration) -> bool {
    by_clock.max(by_timer) > EVERY + ASLEEP
}

pub async fn watch(client: Client) {
    let mut before = tokio::task::spawn_blocking(addresses).await.unwrap_or_default();
    loop {
        let (clock, timer) = (SystemTime::now(), Instant::now());
        tokio::time::sleep(EVERY).await;
        let now = tokio::task::spawn_blocking(addresses).await.unwrap_or_default();
        if is_new(&before, &now) || slept(clock.elapsed().unwrap_or_default(), timer.elapsed()) {
            client.network_changed();
        }
        before = now;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn all(a: &[&str]) -> BTreeSet<IpAddr> {
        a.iter().map(|a| a.parse().unwrap()).collect()
    }
    #[test]
    fn only_a_new_address_counts() {
        assert!(is_new(&all(&[]), &all(&["10.0.0.5"])));
        assert!(is_new(&all(&["10.0.0.5"]), &all(&["10.0.0.5", "100.64.0.1"])));
        assert!(is_new(&all(&["10.0.0.5"]), &all(&["192.168.1.5"])));
        assert!(!is_new(&all(&["10.0.0.5"]), &all(&["10.0.0.5"])));
        assert!(!is_new(&all(&["10.0.0.5"]), &all(&[])));
        for (a, yes) in [("127.0.0.1", false), ("169.254.3.4", false), ("::1", false), ("fe80::1", false), ("10.1.2.3", true), ("2001:db8::1", true)] {
            assert_eq!(leads_out(&a.parse().unwrap()), yes, "{a}");
        }
    }
    #[test]
    fn a_long_pause_was_sleep() {
        let s = Duration::from_secs;
        assert!(!slept(s(5), s(5)) && !slept(s(12), s(12)));
        assert!(slept(s(600), s(5)) && slept(s(600), s(600)));
    }
}
