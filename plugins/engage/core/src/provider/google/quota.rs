use std::{collections::VecDeque, sync::Mutex, time::Duration};
use tokio::time::Instant;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    /// New mail, sending, and what a user waits for.
    Now,
    /// Old mail. It gets at most two thirds.
    Old,
}
/// Waits before Google would refuse.
pub struct Quota {
    units: u32,
    minute: Duration,
    used: Mutex<VecDeque<(Instant, u32, Kind)>>,
}
impl Quota {
    pub fn new(units: u32, minute: Duration) -> Quota {
        Quota { units, minute, used: Mutex::default() }
    }
    pub async fn take(&self, units: u32, kind: Kind) {
        while let Err(until) = self.try_take(units, kind) {
            tokio::time::sleep_until(until).await;
        }
    }
    /// Otherwise says when to try again.
    fn try_take(&self, units: u32, kind: Kind) -> Result<(), Instant> {
        let mut used = self.used.lock().unwrap();
        let now = Instant::now();
        while used.front().is_some_and(|(at, ..)| *at + self.minute <= now) {
            used.pop_front();
        }
        let sum = |k: Option<Kind>| used.iter().filter(|u| k.is_none_or(|k| k == u.2)).map(|u| u.1).sum::<u32>();
        let all = sum(None) + units > self.units;
        let old = kind == Kind::Old && sum(Some(Kind::Old)) + units > self.units / 3 * 2;
        // If one thing costs more than all there is, waiting would not help.
        let blocks = used.iter().find(|u| all || u.2 == Kind::Old).filter(|_| all || old);
        if let Some((at, ..)) = blocks {
            return Err(*at + self.minute);
        }
        used.push_back((now, units, kind));
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test(start_paused = true)]
    async fn old_mail_leaves_room() {
        let q = Quota::new(6000, Duration::from_secs(60));
        let start = Instant::now();
        for _ in 0..66 {
            q.take(60, Kind::Old).await;
        }
        assert_eq!(start.elapsed().as_secs(), 0);
        assert!(q.try_take(60, Kind::Old).is_err(), "4000 are used");
        for _ in 0..33 {
            q.take(60, Kind::Now).await;
        }
        assert_eq!(start.elapsed().as_secs(), 0, "the rest is free");
        assert!(q.try_take(100, Kind::Now).is_err());
        tokio::time::advance(Duration::from_secs(30)).await;
        q.take(100, Kind::Now).await;
        assert_eq!(start.elapsed().as_secs(), 60);
        // Never more than allowed in any minute.
        let mut taken: Vec<Instant> = vec![];
        for _ in 0..200 {
            q.take(60, Kind::Old).await;
            taken.push(Instant::now());
        }
        for t in &taken {
            assert!(taken.iter().filter(|x| **x >= *t && **x < *t + Duration::from_secs(60)).count() <= 66);
        }
        Quota::new(10, Duration::from_secs(60)).take(100, Kind::Now).await;
    }
}
