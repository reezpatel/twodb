//! What was used: each request for 90 days, sums for each day for 400.
use crate::{TwoRouter, error, tables::{ConnectionRow, ModelRow, RequestRow, ToolDayRow, UsageDayRow}};
use chrono::{DateTime, Utc};
use std::{collections::{BTreeMap, HashMap}, time::Instant};
use twodb_contract::ApiKeyId;
use twodb_sdk::prelude::*;
use tworouter_api::*;
use tworouter_core::{RouterError, Usage, now};

type Cx = twodb_sdk::prelude::Cx<TwoRouter>;
const DAY: i64 = 86_400_000;

fn day(at: i64) -> String {
    DateTime::<Utc>::from_timestamp_millis(at).unwrap_or_default().format("%Y-%m-%d").to_string()
}
fn own_key(cx: &Cx) -> Option<ApiKeyId> {
    if let Principal::ApiKey { key, .. } = cx.caller() { Some(*key) } else { None }
}

/// One request from its start to its end. It is saved when this is dropped, so also if the caller leaves.
pub struct Record {
    cx: Cx,
    began: Instant,
    connection: ConnectionRow,
    model: String,
    subscription: bool,
    pub usage: Usage,
    pub tools: Vec<String>,
    /// `None` until it is over.
    pub result: Option<Result<(), RouterError>>,
}
impl Record {
    pub fn start(cx: &Cx, connection: &ConnectionRow, model: &str, subscription: bool) -> Self {
        Record { cx: cx.clone(), began: Instant::now(), connection: connection.clone(), model: model.into(), subscription, usage: Usage::default(), tools: vec![], result: None }
    }
}
impl Drop for Record {
    fn drop(&mut self) {
        let (cx, ms) = (self.cx.clone(), self.began.elapsed().as_millis() as i64);
        let (result, problem) = match self.result.take() {
            None => (RequestResult::Cancelled, None),
            Some(Ok(())) => (RequestResult::Ok, None),
            Some(Err(e)) => (RequestResult::Failed, Some(e.message)),
        };
        let plugin = match cx.caller() {
            Principal::Plugin(p) | Principal::Agent { plugin: p, .. } => Some(p.to_string()),
            _ => None,
        };
        let whole = |n: Option<u64>| n.map(|n| n.min(i64::MAX as u64) as i64);
        let row = RequestRow {
            id: Id::new(), at: now(), connection: self.connection.id, connection_name: self.connection.name.clone(), model: std::mem::take(&mut self.model), user: cx.scope().user,
            api_key: own_key(&cx), plugin, result: name(result).into(), problem, input: whole(self.usage.input), cached: whole(self.usage.cached), output: whole(self.usage.output), ms,
        };
        let done = RequestDone {
            connection: row.connection, provider: self.connection.provider.clone(), model: row.model.clone(), result, input: self.usage.input, output: self.usage.output, ms: ms as u64,
        };
        let (tools, subscription) = (std::mem::take(&mut self.tools), self.subscription);
        let Ok(runtime) = tokio::runtime::Handle::try_current() else { return };
        runtime.spawn(async move {
            // The caller has its reply, so this only goes to the log.
            if let Err(e) = cx.db().tx(move |tx| save(tx, row, done, tools, subscription)).await {
                error!(detail = e.detail, "a request was not recorded: {}", e.message);
            }
        });
    }
}
fn name(r: RequestResult) -> &'static str {
    match r {
        RequestResult::Ok => "ok",
        RequestResult::Failed => "failed",
        RequestResult::Cancelled => "cancelled",
    }
}

fn save(tx: &Tx<TwoRouter>, row: RequestRow, done: RequestDone, tools: Vec<String>, subscription: bool) -> Result<()> {
    let day = day(row.at);
    let prices = tx.get::<ModelRow>(&(row.connection, row.model.clone()))?.map(|m| m.info.0);
    let price = prices.and_then(|p| Some((p.price_input?, p.price_output?, p.price_cached)));
    let (input, cached, output) = (row.input.unwrap_or(0), row.cached.unwrap_or(0), row.output.unwrap_or(0));
    // Dollars for a million tokens are millionths of a dollar for one.
    let cost = price.map(|(i, o, c)| ((input - cached).max(0) as f64 * i + cached as f64 * c.unwrap_or(i) + output as f64 * o).round() as i64);
    let used = input + output > 0;
    let text = |v: Option<String>| v.unwrap_or_default();
    let key = [day.clone(), row.connection.to_string(), text(row.user.map(|u| u.to_string())), text(row.api_key.map(|k| k.to_string())), text(row.plugin.clone()), row.model.clone()];
    let id = Id::derived("tworouter.usage", &key.join("|"));
    if tx.get::<UsageDayRow>(&id)?.is_none() {
        tx.insert(&UsageDayRow {
            id, day: day.clone(), connection: row.connection, model: row.model.clone(), user: row.user, api_key: row.api_key, plugin: row.plugin.clone(), connection_name: String::new(),
            requests: 0, failed: 0, input: 0, cached: 0, output: 0, cost: 0, worth: 0, unpriced: 0, ms: 0, times: Json::default(),
        })?;
    }
    tx.edit(&id, |d: &mut UsageDayRow| {
        d.connection_name = row.connection_name.clone();
        d.requests += 1;
        d.failed += (row.result == "failed") as i64;
        d.input += input;
        d.cached += cached;
        d.output += output;
        *(if subscription { &mut d.worth } else { &mut d.cost }) += cost.unwrap_or(0);
        d.unpriced += (used && cost.is_none()) as i64;
        d.ms += row.ms;
        *d.times.0.entry(bucket(row.ms)).or_default() += 1;
    })?;
    for t in tools {
        tool(tx, &day, row.connection, &t, |d| d.asked += 1)?;
    }
    tx.insert(&row)?;
    tx.emit(done)
}
fn tool(tx: &Tx<TwoRouter>, day: &str, connection: ConnectionId, name: &str, f: impl FnOnce(&mut ToolDayRow)) -> Result<()> {
    let name: String = name.chars().take(200).collect();
    let id = Id::derived("tworouter.tool", &format!("{day}|{connection}|{name}"));
    if tx.get::<ToolDayRow>(&id)?.is_none() {
        tx.insert(&ToolDayRow { id, day: day.into(), connection, tool: name, asked: 0, ran: 0, failed: 0, ms: 0 })?;
    }
    tx.edit(&id, f).map(drop)
}

/// Four for each doubling, so what is read from them is at most a fifth too high.
fn bucket(ms: i64) -> u32 {
    ((ms.max(1) as f64).log2() * 4.0) as u32
}
fn p95(times: &BTreeMap<u32, u32>) -> u64 {
    let all: u32 = times.values().sum();
    let mut seen = 0;
    let at = times.iter().find(|(_, n)| {
        seen += **n;
        seen as f64 >= all as f64 * 0.95
    });
    at.map_or(0, |(b, _)| 2f64.powf((*b as f64 + 1.0) / 4.0).round() as u64)
}

fn first_day(days: u32) -> Result<String> {
    if !(1..=400).contains(&days) {
        return Err(error("tworouter.invalid_range", "`days` must be from 1 to 400."));
    }
    Ok(day(now() - (days as i64 - 1) * DAY))
}

pub async fn report(cx: Cx, r: ReportUsage) -> Result<Vec<UsageSum>> {
    let mut q = UsageDayRow::query().filter(UsageDayRow::DAY.ge(first_day(r.days)?));
    if let Some(c) = r.connection {
        q = q.filter(UsageDayRow::CONNECTION.eq(c));
    }
    if let Some(k) = own_key(&cx) {
        q = q.filter(UsageDayRow::API_KEY.eq(Some(k)));
    }
    let rows = cx.db().all(q.order(UsageDayRow::DAY.asc())).await?;
    let mut sums: HashMap<String, (UsageSum, u64, BTreeMap<u32, u32>)> = HashMap::new();
    for d in rows {
        let key = match r.by {
            UsageBy::Day => d.day,
            UsageBy::Model => d.model,
            UsageBy::Connection => d.connection.to_string(),
            UsageBy::User => d.user.map(|u| u.to_string()).unwrap_or_default(),
            UsageBy::ApiKey => d.api_key.map(|k| k.to_string()).unwrap_or_default(),
            UsageBy::Plugin => d.plugin.unwrap_or_default(),
        };
        let (s, ms, times) = sums.entry(key.clone()).or_default();
        s.key = key;
        // The newest one.
        s.name = (r.by == UsageBy::Connection).then_some(d.connection_name);
        s.requests += d.requests as u64;
        s.failed += d.failed as u64;
        s.input += d.input as u64;
        s.cached += d.cached as u64;
        s.output += d.output as u64;
        s.cost += d.cost as f64 / 1e6;
        s.worth += d.worth as f64 / 1e6;
        s.unpriced += d.unpriced as u64;
        *ms += d.ms as u64;
        d.times.0.into_iter().for_each(|(b, n)| *times.entry(b).or_default() += n);
    }
    let finish = |(s, ms, times): (UsageSum, u64, BTreeMap<u32, u32>)| UsageSum { average_ms: ms / s.requests.max(1), p95_ms: p95(&times), ..s };
    let mut all: Vec<_> = sums.into_values().map(finish).collect();
    match r.by {
        UsageBy::Day => all.sort_by(|a, b| a.key.cmp(&b.key)),
        _ => all.sort_by(|a, b| b.requests.cmp(&a.requests).then_with(|| a.key.cmp(&b.key))),
    }
    Ok(all)
}

pub async fn latest(cx: Cx, r: LatestRequests) -> Result<Vec<RequestInfo>> {
    let mut q = RequestRow::query().order(RequestRow::AT.desc()).order(RequestRow::ID.desc()).limit(r.count.clamp(1, 200));
    if let Some(c) = r.connection {
        q = q.filter(RequestRow::CONNECTION.eq(c));
    }
    if let Some(k) = own_key(&cx) {
        q = q.filter(RequestRow::API_KEY.eq(Some(k)));
    }
    let one = |r: RequestRow| RequestInfo {
        at: r.at, connection: r.connection, connection_name: r.connection_name, model: r.model, user: r.user, api_key: r.api_key, plugin: r.plugin,
        result: match &*r.result {
            "ok" => RequestResult::Ok,
            "failed" => RequestResult::Failed,
            _ => RequestResult::Cancelled,
        },
        problem: r.problem, input: r.input.map(|n| n as u64), output: r.output.map(|n| n as u64), ms: r.ms as u64,
    };
    Ok(cx.db().all(q).await?.into_iter().map(one).collect())
}

pub async fn tools(cx: Cx, r: ReportTools) -> Result<Vec<ToolSum>> {
    let mut q = ToolDayRow::query().filter(ToolDayRow::DAY.ge(first_day(r.days)?));
    if let Some(c) = r.connection {
        q = q.filter(ToolDayRow::CONNECTION.eq(c));
    }
    let mut sums: HashMap<String, ToolSum> = HashMap::new();
    for d in cx.db().all(q).await? {
        let s = sums.entry(d.tool.clone()).or_insert(ToolSum { tool: d.tool, asked: 0, ran: 0, failed: 0, average_ms: 0 });
        s.asked += d.asked as u64;
        s.ran += d.ran as u64;
        s.failed += d.failed as u64;
        s.average_ms += d.ms as u64; // all of them for now
    }
    let mut all: Vec<_> = sums.into_values().map(|s| ToolSum { average_ms: s.average_ms / s.ran.max(1), ..s }).collect();
    all.sort_by(|a, b| (b.asked + b.ran).cmp(&(a.asked + a.ran)).then_with(|| a.tool.cmp(&b.tool)));
    Ok(all)
}
pub async fn log_tool(cx: Cx, r: LogTool) -> Result<()> {
    if r.tool.trim().is_empty() {
        return Err(error("tworouter.invalid_field", "The name of the tool is missing."));
    }
    cx.db()
        .tx(move |tx| {
            if tx.get::<ConnectionRow>(&r.connection)?.is_none() {
                return Err(error("tworouter.not_found", "There is no such connection."));
            }
            tool(tx, &day(now()), r.connection, r.tool.trim(), |d| {
                d.ran += 1;
                d.failed += !r.ok as i64;
                d.ms += r.ms.min(DAY as u64) as i64;
            })
        })
        .await
}

pub async fn clean_up(cx: Cx) -> Result<()> {
    // A few at a time, so that others get their turn.
    let some = |tx: &Tx<TwoRouter>| {
        let old = tx.all(RequestRow::query().filter(RequestRow::AT.lt(now() - 90 * DAY)).limit(500))?;
        old.iter().try_for_each(|r| tx.delete::<RequestRow>(&r.id))?;
        Ok::<_, Error>(old.len())
    };
    while cx.db().tx(some).await? > 0 {}
    let first = day(now() - 400 * DAY);
    cx.db()
        .tx(move |tx| {
            tx.all(UsageDayRow::query().filter(UsageDayRow::DAY.lt(first.clone())))?.iter().try_for_each(|r| tx.delete::<UsageDayRow>(&r.id))?;
            tx.all(ToolDayRow::query().filter(ToolDayRow::DAY.lt(first)))?.iter().try_for_each(|r| tx.delete::<ToolDayRow>(&r.id))
        })
        .await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn times() {
        let of = |all: &[i64]| p95(&all.iter().fold(BTreeMap::new(), |mut t, ms| (*t.entry(bucket(*ms)).or_default() += 1, t).1));
        assert_eq!(of(&[]), 0);
        for ms in [1, 7, 100, 1234, 60_000] {
            let p = of(&[ms]) as f64;
            assert!(p >= ms as f64 && p <= ms as f64 * 1.2 + 1.0, "{ms}: {p}");
        }
        let mut many = vec![100; 95];
        many.extend([10_000; 5]);
        assert!(of(&many) < 130);
        many.push(10_000);
        assert!(of(&many) >= 10_000);
    }
}
