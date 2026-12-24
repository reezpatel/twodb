//! When pokes are due. Only calculates.
use crate::{Error, Poke, Result, When};
use chrono::DateTime;
use chrono_tz::Tz;
use croner::{Cron, parser::{CronParser, Seconds, Year}};

const DAY: i64 = 24 * 60 * 60 * 1000;
const LONGEST: i64 = 366 * DAY;
const TEXT: usize = 20_000;

fn wrong<T>(why: impl Into<String>) -> Result<T> {
    Err(Error::new("poke.wrong", why))
}

/// Checks what the model or a program wrote, and works out the first time. An error is a text for the model.
pub fn new_poke(id: String, prompt: String, when: When, times: u32, now: i64) -> Result<Poke, Error> {
    text("prompt", &prompt)?;
    if !(1..=1000).contains(&times) {
        return wrong("`times` must be from 1 to 1000.");
    }
    if times > 1 && !matches!(when, When::Cron { .. }) {
        return wrong("Only a poke with `cron` can come several times. Leave out `times`, or set it to 1.");
    }
    let next = match &when {
        When::Now => Some(now),
        When::After { ms } if !(0..=LONGEST).contains(ms) => return wrong("The time to wait must be from 0 to 366 days."),
        When::After { ms } => Some(now + ms),
        When::Cron { cron, zone } => Some(next_time(cron, zone, now)?),
        When::Job { job } => {
            text("job", job)?;
            None
        }
        When::Command { command, every, until } => {
            text("command", command)?;
            if !(5000..=LONGEST).contains(every) {
                return wrong("`every` must be at least 5 seconds, and at most 366 days.");
            }
            if *until <= now || until.saturating_sub(now) > LONGEST {
                return wrong("`until` must be in the future, and at most 366 days away.");
            }
            Some(now)
        }
    };
    Ok(Poke { id, prompt, when, times, done: 0, paused: false, created: now, next, due: None })
}

/// The poke after it was given once: with its next time, or `None` if that was the last.
/// Times that passed meanwhile are left out and do not count.
pub fn after_given(p: &Poke, now: i64) -> Option<Poke> {
    let done = p.done.saturating_add(1);
    let When::Cron { cron, zone } = &p.when else { return None };
    if done >= p.times {
        return None;
    }
    // The clock may have been set back since.
    let next = next_time(cron, zone, now.max(p.next.unwrap_or(now))).ok()?;
    Some(Poke { done, next: Some(next), due: None, ..p.clone() })
}

fn text(name: &str, t: &str) -> Result<()> {
    if t.trim().is_empty() {
        return wrong(format!("`{name}` is empty."));
    }
    if t.chars().count() > TEXT {
        return wrong(format!("`{name}` is longer than {TEXT} characters."));
    }
    Ok(())
}

/// The first time after `now`.
fn next_time(cron: &str, zone: &str, now: i64) -> Result<i64> {
    let Ok(tz) = zone.parse::<Tz>() else {
        return wrong(format!("There is no time zone `{zone}`. Write it like `Europe/Berlin` or `UTC`."));
    };
    let parser = CronParser::builder().seconds(Seconds::Disallowed).year(Year::Disallowed).build();
    let parsed: Cron = match parser.parse(cron) {
        Ok(c) if cron.split_whitespace().count() == 5 => c,
        _ => return wrong(format!("`{cron}` is not a cron time. It needs 5 fields: minute, hour, day, month, weekday, e.g. `0 9 * * 1-5`.")),
    };
    let Some(now) = DateTime::from_timestamp_millis(now) else { return wrong("The clock is wrong.") };
    match parsed.find_next_occurrence(&now.with_timezone(&tz), false) {
        Ok(at) => Ok(at.timestamp_millis()),
        Err(_) => wrong(format!("`{cron}` never happens.")),
    }
}
