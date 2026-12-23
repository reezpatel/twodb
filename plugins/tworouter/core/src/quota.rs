//! What is left on an account, as far as the provider says.
use crate::{Live, Result, RouterError, error::short, models::available, now, provider::{get, json, text}};
use async_trait::async_trait;
use chrono::DateTime;
use regex::Regex;
use serde_json::Value;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Unit {
    Percent,
    Tokens,
    Credits,
    Usd,
}
#[derive(Debug, Clone, PartialEq)]
pub struct Quota {
    /// `5 hours`, `Week`, `Balance`, ..
    pub name: String,
    pub unit: Unit,
    pub used: Option<f64>,
    pub limit: Option<f64>,
    /// Known without the others for a balance.
    pub left: Option<f64>,
    /// Milliseconds since 1970.
    pub resets: Option<i64>,
}
impl Quota {
    fn of(name: impl Into<String>, unit: Unit, used: f64, limit: f64, resets: Option<i64>) -> Self {
        let used = used.max(0.0);
        Quota { name: name.into(), unit, used: Some(used), limit: Some(limit), left: Some((limit - used).max(0.0)), resets }
    }
    fn percent(name: impl Into<String>, used: f64, resets: Option<i64>) -> Self {
        Self::of(name, Unit::Percent, used.clamp(0.0, 100.0), 100.0, resets)
    }
    fn balance(name: &str, unit: Unit, left: f64) -> Self {
        Quota { name: name.into(), unit, used: None, limit: None, left: Some(left), resets: None }
    }
}

#[async_trait]
pub trait ReadQuota: Send + Sync {
    async fn read(&self, live: Live<'_>) -> Result<Vec<Quota>>;
}

fn number(v: &Value) -> Option<f64> {
    v.as_f64().or_else(|| v.as_str()?.trim().parse().ok()).filter(|n| n.is_finite())
}
/// As text, seconds or milliseconds.
fn time(v: &Value) -> Option<i64> {
    if let Some(t) = v.as_str().and_then(|t| DateTime::parse_from_rfc3339(t).ok()) {
        return Some(t.timestamp_millis());
    }
    number(v).filter(|t| *t > 0.0).map(|t| if t < 1e11 { t * 1000.0 } else { t } as i64)
}
fn first<'a>(v: &'a Value, names: &[&str]) -> &'a Value {
    names.iter().map(|n| &v[*n]).find(|v| !v.is_null()).unwrap_or(&Value::Null)
}
fn some(all: Vec<Quota>, v: &Value) -> Result<Vec<Quota>> {
    if all.is_empty() { Err(RouterError::provider(format!("What the provider says about the quota is not understood: {}", short(&v.to_string())))) } else { Ok(all) }
}

pub struct ClaudeCode;
#[async_trait]
impl ReadQuota for ClaudeCode {
    async fn read(&self, live: Live<'_>) -> Result<Vec<Quota>> {
        let v = json(live.signed(get(live.http, &live.account.url("/api/oauth/usage"))?)?).await?;
        some(claude(&v), &v)
    }
}
fn claude(v: &Value) -> Vec<Quota> {
    let v = first(v, &["data", "usage"]).as_object().map_or(v, |_| first(v, &["data", "usage"]));
    let windows = [("five_hour", "5 hours"), ("seven_day", "Week"), ("seven_day_opus", "Week, Opus"), ("seven_day_sonnet", "Week, Sonnet")];
    let mut all: Vec<_> = windows
        .iter()
        .filter_map(|(key, name)| Some(Quota::percent(*name, number(first(&v[key], &["utilization", "used_percent"]))?, time(first(&v[key], &["resets_at", "reset_at"])))))
        .collect();
    let extra = &v["extra_usage"];
    if extra["is_enabled"] == true {
        all.extend(match (number(&extra["monthly_limit"]).filter(|l| *l > 0.0), number(&extra["used_credits"]), number(&extra["utilization"])) {
            (Some(limit), Some(used), _) => Some(Quota::of("Extra usage", Unit::Credits, used, limit, None)),
            (_, _, Some(p)) => Some(Quota::percent("Extra usage", p, None)),
            _ => None,
        });
    }
    all
}

pub struct Codex;
#[async_trait]
impl ReadQuota for Codex {
    async fn read(&self, live: Live<'_>) -> Result<Vec<Quota>> {
        // Next to the address for chats.
        let base = live.account.base_url.trim_end_matches('/').trim_end_matches("/codex");
        let v = json(live.signed(get(live.http, &format!("{base}/wham/usage"))?)?).await?;
        some(codex(&v), &v)
    }
}
fn codex(v: &Value) -> Vec<Quota> {
    let v = if v["rate_limit"].is_object() { &v["rate_limit"] } else { v };
    let read = |(key, name): (&str, &'static str)| {
        let w = &v[key];
        let name = number(&w["limit_window_seconds"]).map_or(name.into(), |s| window(s as u64));
        Some(Quota::percent(name, number(&w["used_percent"])?, time(&w["reset_at"])))
    };
    [("primary_window", "5 hours"), ("secondary_window", "Week")].into_iter().filter_map(read).collect()
}
/// A name for a length in seconds.
fn window(s: u64) -> String {
    let (n, unit) = match s {
        604_800 => return "Week".into(),
        86_400 => return "Day".into(),
        2_592_000..=2_678_400 => return "Month".into(),
        _ if s >= 86_400 => (s / 86_400, "day"),
        _ if s >= 3600 => (s / 3600, "hour"),
        _ => (s / 60, "minute"),
    };
    format!("{n} {unit}{}", if n == 1 { "" } else { "s" })
}

pub struct Antigravity;
#[async_trait]
impl ReadQuota for Antigravity {
    async fn read(&self, live: Live<'_>) -> Result<Vec<Quota>> {
        let v = available(live).await?;
        let all = antigravity(&v);
        if all.is_empty() { Err(RouterError::provider("Google does not say what is left.")) } else { Ok(all) }
    }
}
/// Models of a family share their quota; the lowest counts.
fn antigravity(v: &Value) -> Vec<Quota> {
    let mut all: Vec<Quota> = vec![];
    for (id, m) in v["models"].as_object().into_iter().flatten().filter(|(_, m)| m["disabled"] != true && m["quotaInfo"].is_object()) {
        let name = format!("{id} {}", m["displayName"].as_str().unwrap_or_default()).to_lowercase();
        let family = match () {
            _ if name.contains("claude") => "Claude",
            _ if !name.contains("gemini") => continue,
            _ if name.contains("flash") => "Gemini Flash",
            _ => "Gemini Pro",
        };
        // Nothing left is not said, but left out.
        let left = number(&m["quotaInfo"]["remainingFraction"]).unwrap_or(0.0).clamp(0.0, 1.0);
        let q = Quota::percent(family, ((1.0 - left) * 10_000.0).round() / 100.0, time(&m["quotaInfo"]["resetTime"]));
        match all.iter_mut().find(|o| o.name == family) {
            Some(old) if old.used < q.used => *old = q,
            Some(_) => {}
            None => all.push(q),
        }
    }
    all.sort_by(|a, b| a.name.cmp(&b.name));
    all
}

pub struct Zai;
#[async_trait]
impl ReadQuota for Zai {
    async fn read(&self, live: Live<'_>) -> Result<Vec<Quota>> {
        // The key without `Bearer`.
        let r = get(live.http, "https://api.z.ai/api/monitor/usage/quota/limit")?.header("authorization", live.account.need("api_key")?);
        let v = json(r).await?;
        some(zai(&v), &v)
    }
}
fn zai(v: &Value) -> Vec<Quota> {
    let read = |l: &Value| {
        let kind = l["type"].as_str()?;
        let name = match (kind, number(&l["unit"])? as i64) {
            ("TIME_LIMIT", _) => "Month",
            (_, 3) => "5 hours",
            (_, 4) => "Day",
            (_, 6) => "Week",
            _ => return None,
        };
        let resets = time(&l["nextResetTime"]);
        if let ("CREDIT_LIMIT", Some(limit), Some(used)) = (kind, number(&l["usage"]), number(first(l, &["currentValue", "used"]))) {
            return Some(Quota::of(name, Unit::Credits, used, limit, resets));
        }
        Some(Quota::percent(name, number(&l["percentage"])?, resets))
    };
    v["data"]["limits"].as_array().into_iter().flatten().filter_map(read).collect()
}

pub struct Kimi;
#[async_trait]
impl ReadQuota for Kimi {
    async fn read(&self, live: Live<'_>) -> Result<Vec<Quota>> {
        let v = json(get(live.http, "https://api.kimi.com/coding/v1/usages")?.bearer_auth(live.account.need("api_key")?)).await?;
        some(counted(&v), &v)
    }
}
/// Used and limit, once for all and in a list. Kimi and Cline.
fn counted(v: &Value) -> Vec<Quota> {
    let v = if v["data"].is_object() { &v["data"] } else { v };
    let read = |outer: &Value, fallback: &str| {
        let d = if outer["detail"].is_object() { &outer["detail"] } else { outer };
        let limit = number(&d["limit"]).filter(|l| *l > 0.0)?;
        let used = number(&d["used"]).or_else(|| Some(limit - number(&d["remaining"])?))?;
        let w = &outer["window"];
        let length = number(first(w, &["duration"])).or(number(&outer["duration"])).filter(|n| *n > 0.0).map(|n| {
            let unit = first(w, &["timeUnit"]).as_str().or(outer["timeUnit"].as_str()).unwrap_or_default();
            n as u64 * if unit.contains("MINUTE") { 60 } else if unit.contains("HOUR") { 3600 } else if unit.contains("DAY") { 86_400 } else { 1 }
        });
        let named = ["name", "title", "scope"].iter().find_map(|k| outer[k].as_str().or(d[k].as_str())).filter(|n| !n.trim().is_empty());
        let name = named.map(String::from).or(length.map(window)).unwrap_or(fallback.into());
        let after = number(first(d, &["reset_in", "resetIn", "ttl"])).map(|s| now() + (s * 1000.0) as i64);
        let resets = time(first(d, &["reset_at", "resetAt", "reset_time", "resetTime"])).or(after);
        Some(Quota::of(name, Unit::Tokens, used, limit, resets))
    };
    let mut all: Vec<_> = read(&v["usage"], "Week").into_iter().collect();
    for l in v["limits"].as_array().into_iter().flatten() {
        all.extend(read(l, "Limit").filter(|q| all.iter().all(|o| o.name != q.name)));
    }
    all
}

pub struct MiniMax;
#[async_trait]
impl ReadQuota for MiniMax {
    async fn read(&self, live: Live<'_>) -> Result<Vec<Quota>> {
        let v = json(get(live.http, "https://api.minimax.io/v1/api/openplatform/coding_plan/remains")?.bearer_auth(live.account.need("api_key")?)).await?;
        if number(&v["base_resp"]["status_code"]).is_some_and(|c| c != 0.0) {
            return Err(RouterError::provider(format!("The provider answered: {}", short(v["base_resp"]["status_msg"].as_str().unwrap_or("an error")))));
        }
        some(minimax(&v), &v)
    }
}
fn minimax(v: &Value) -> Vec<Quota> {
    let general = v["model_remains"].as_array().into_iter().flatten().find(|m| m["model_name"].as_str().is_some_and(|n| n.trim().eq_ignore_ascii_case("general")));
    let read = |(name, key, end): (&str, &str, &str)| {
        let m = general?;
        let of = |k: &str| number(&m[format!("current_{key}_{k}")]);
        let resets = time(&m[end]);
        match (of("total_count").filter(|t| *t > 0.0), of("usage_count"), of("remaining_percent")) {
            (Some(limit), Some(used), _) => Some(Quota::of(name, Unit::Tokens, used, limit, resets)),
            (_, _, Some(left)) => Some(Quota::percent(name, 100.0 - left, resets)),
            _ => None,
        }
    };
    [("5 hours", "interval", "end_time"), ("Week", "weekly", "weekly_end_time")].into_iter().filter_map(read).collect()
}

pub struct Kilo;
#[async_trait]
impl ReadQuota for Kilo {
    async fn read(&self, live: Live<'_>) -> Result<Vec<Quota>> {
        let v = json(get(live.http, "https://app.kilo.ai/api/profile/balance")?.bearer_auth(live.account.need("api_key")?)).await?;
        some(number(&v["balance"]).map(|b| Quota::balance("Balance", Unit::Usd, b)).into_iter().collect(), &v)
    }
}

pub struct Cline;
#[async_trait]
impl ReadQuota for Cline {
    async fn read(&self, live: Live<'_>) -> Result<Vec<Quota>> {
        // It wants the key of the account, not the token for chats.
        let key = live.account.field("api_key").map_or_else(|| live.account.need("access_token"), Ok)?;
        let v = json(get(live.http, "https://api.cline.bot/api/v1/users/me/plan/usage-limits")?.bearer_auth(key)).await?;
        some(cline(&v), &v)
    }
}
fn cline(v: &Value) -> Vec<Quota> {
    let v = if v["data"].is_object() { &v["data"] } else { v };
    let name = |kind: &str| match kind {
        "five_hour" | "5h" => Some("5 hours"),
        "daily" => Some("Day"),
        "weekly" => Some("Week"),
        "monthly" => Some("Month"),
        _ => None,
    };
    let percent = |l: &Value| Some(Quota::percent(name(l["type"].as_str()?)?, number(first(l, &["percentUsed", "percentage"]))?, time(first(l, &["resetsAt", "resetAt"]))));
    let all: Vec<_> = v["limits"].as_array().into_iter().flatten().filter_map(percent).collect();
    if all.is_empty() { counted(v) } else { all }
}

/// OpenRouter shows it with each key.
pub struct OpenRouter;
#[async_trait]
impl ReadQuota for OpenRouter {
    async fn read(&self, live: Live<'_>) -> Result<Vec<Quota>> {
        let v = json(live.signed(get(live.http, &live.account.url("/credits"))?)?).await?;
        let d = &v["data"];
        let q = number(&d["total_credits"]).zip(number(&d["total_usage"])).map(|(all, used)| Quota::balance("Balance", Unit::Usd, all - used));
        some(q.into_iter().collect(), &v)
    }
}

/// Only its website shows it, so this needs the user's cookie and may break when the page changes.
pub struct OllamaCloud;
#[async_trait]
impl ReadQuota for OllamaCloud {
    async fn read(&self, live: Live<'_>) -> Result<Vec<Quota>> {
        let Some(cookie) = live.account.field("session_token") else {
            return Err(RouterError::provider("Enter the session cookie of ollama.com to see what is left."));
        };
        let page = text(get(live.http, "https://ollama.com/settings")?.header("cookie", format!("__Secure-session={cookie}")).header("accept", "text/html")).await?;
        let all = ollama(&page);
        if all.is_empty() { Err(RouterError::provider("The settings page of ollama.com looks different now, or the cookie is too old.")) } else { Ok(all) }
    }
}
fn ollama(page: &str) -> Vec<Quota> {
    let find = |r: &str| {
        let c = Regex::new(r).expect("fixed").captures(page)?;
        Some(c.iter().skip(1).filter_map(|m| m?.as_str().replace(',', "").parse::<f64>().ok()).collect::<Vec<_>>())
    };
    let refill = Regex::new(r"Refills to \$[\d,.]+ on ([A-Z][a-z]+ \d{1,2}, \d{4})").expect("fixed").captures(page);
    let resets = refill.and_then(|c| chrono::NaiveDate::parse_from_str(&c[1], "%B %d, %Y").ok()).map(|d| d.and_hms_opt(0, 0, 0).expect("midnight").and_utc().timestamp_millis());
    let mut all = vec![];
    if let Some([used, limit]) = find(r#"aria-label="Monthly credits used:\s*\$([\d,.]+)\s+of\s+\$([\d,.]+)""#).as_deref() {
        all.push(Quota::of("Month", Unit::Usd, *used, *limit, resets));
    } else if let Some([left]) = find(r#"id="usage-credits-balance"[^>]*>\s*\$([\d,.]+)"#).as_deref() {
        all.push(Quota::balance("Balance", Unit::Usd, *left));
    }
    if let Some([left]) = find(r#"id="extra-usage-balance"[^>]*>\s*\$([\d,.]+)"#).as_deref()
        && *left > 0.0
    {
        all.push(Quota::balance("Extra usage", Unit::Usd, *left));
    }
    all
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// Name, used, limit, left.
    fn brief(all: Vec<Quota>) -> Vec<(String, Option<f64>, Option<f64>, Option<f64>)> {
        all.into_iter().map(|q| (q.name, q.used, q.limit, q.left)).collect()
    }
    fn p(name: &str, used: f64) -> (String, Option<f64>, Option<f64>, Option<f64>) {
        (name.into(), Some(used), Some(100.0), Some(100.0 - used))
    }
    const T: i64 = 1_800_000_000_000;

    #[test]
    fn subscriptions() {
        let v = json!({ "five_hour": { "utilization": 12.5, "resets_at": "2027-01-15T08:00:00Z" }, "seven_day": { "utilization": 130 }, "seven_day_opus": null, "extra_usage": { "is_enabled": true, "monthly_limit": 50, "used_credits": 60 } });
        let all = claude(&v);
        assert_eq!(all[0].resets, Some(T));
        assert_eq!(brief(all), [p("5 hours", 12.5), p("Week", 100.0), ("Extra usage".into(), Some(60.0), Some(50.0), Some(0.0))]);
        assert_eq!(brief(claude(&json!({ "data": v })))[0], p("5 hours", 12.5));

        let all = codex(&json!({ "rate_limit": { "primary_window": { "used_percent": 3, "limit_window_seconds": 18000, "reset_at": T / 1000 }, "secondary_window": { "used_percent": 4, "limit_window_seconds": 604800 } } }));
        assert_eq!(all[0].resets, Some(T));
        assert_eq!(brief(all), [p("5 hours", 3.0), p("Week", 4.0)]);

        let q = |left: Value| json!({ "quotaInfo": { "remainingFraction": left } });
        let v = json!({ "models": { "gemini-3-pro": q(json!(0.5)), "gemini-2.5-pro": q(json!(0.25)), "gemini-3-flash": q(json!(1)), "claude-x": q(Value::Null), "other": q(json!(0)) } });
        assert_eq!(brief(antigravity(&v)), [p("Claude", 100.0), p("Gemini Flash", 0.0), p("Gemini Pro", 75.0)]);
    }

    #[test]
    fn keys() {
        let v = json!({ "data": { "limits": [{ "type": "TOKENS_LIMIT", "unit": 3, "percentage": 7, "nextResetTime": T }, { "type": "CREDIT_LIMIT", "unit": 6, "usage": 200, "currentValue": 50 }, { "type": "TIME_LIMIT", "unit": 5, "percentage": 1 }, { "type": "X", "unit": 9 }] } });
        assert_eq!(zai(&v)[0].resets, Some(T));
        assert_eq!(brief(zai(&v)), [p("5 hours", 7.0), ("Week".into(), Some(50.0), Some(200.0), Some(150.0)), p("Month", 1.0)]);

        let v = json!({ "usage": { "limit": "100", "remaining": "40" }, "limits": [{ "window": { "duration": 300, "timeUnit": "TIME_UNIT_MINUTE" }, "detail": { "limit": 10, "used": 1, "reset_in": 60 } }] });
        assert_eq!(brief(counted(&v)), [p("Week", 60.0), ("5 hours".into(), Some(1.0), Some(10.0), Some(9.0))]);
        assert!(counted(&v)[1].resets.unwrap() > now());

        let v = json!({ "model_remains": [{ "model_name": "x" }, { "model_name": " General ", "current_interval_total_count": 0, "current_interval_remaining_percent": 80, "current_weekly_total_count": 10, "current_weekly_usage_count": 4 }] });
        assert_eq!(brief(minimax(&v)), [p("5 hours", 20.0), ("Week".into(), Some(4.0), Some(10.0), Some(6.0))]);

        assert_eq!(brief(cline(&json!({ "data": { "limits": [{ "type": "five_hour", "percentUsed": 5 }, { "type": "monthly", "percentage": 6 }] } }))), [p("5 hours", 5.0), p("Month", 6.0)]);
        assert!(cline(&json!({ "limits": [{}] })).is_empty());
        assert!(claude(&json!({ "error": 1 })).is_empty() && codex(&json!([])).is_empty() && antigravity(&json!(null)).is_empty());
    }

    #[test]
    fn a_page() {
        let page = r#"<div aria-label="Monthly credits used: $1,002.50 of $2,000"></div> Refills to $20 on January 15, 2027 <b id="extra-usage-balance" class="x"> $3.5</b>"#;
        let all = ollama(page);
        assert_eq!(all[0].resets, Some(T - 8 * 3_600_000));
        assert_eq!(brief(all), [("Month".into(), Some(1002.5), Some(2000.0), Some(997.5)), ("Extra usage".into(), None, None, Some(3.5))]);
        assert_eq!(brief(ollama(r#"<b id="usage-credits-balance">$7</b>"#)), [("Balance".into(), None, None, Some(7.0))]);
        assert!(ollama("<html>Sign in</html>").is_empty());
    }
}
