//! What starts workflows: events of other plugins, schedules, and requests of other services.
use crate::{Cx, HOUR, Kinetic, MINUTE, Tx, credentials, engine::{self, New, Outcome}, error, iso, list, missing, tables::*, world::{self, World}};
use hmac::{Hmac, Mac};
use kinetic_api::*;
use kinetic_core::{step, times, words};
use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};
use std::{collections::HashMap, sync::{LazyLock, Mutex}, time::Duration};
use twodb_sdk::{HttpReply, HttpRequest, http_types::{Method, StatusCode}, prelude::*};

const MOST_BODY: usize = 1 << 20;
/// Of one address.
const A_MINUTE: u32 = 60;

pub fn register(r: &mut Registrar<Kinetic>) {
    r.job(due);
    r.webhook(webhook);
    r.method(async |_: Cx, q: NextTimes| {
        let now = twodb_now(&q);
        times::several(&q.cron, &q.zone, now, 5).map_err(|e| error("kinetic.wrong", e))
    });
}
fn twodb_now(_: &NextTimes) -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64)
}

pub fn row_id(workflow: Id<Workflow>, trigger: &str) -> Id<OnTime> {
    Id::derived("kinetic.trigger", &format!("{workflow}/{trigger}"))
}
fn address_key(workflow: Id<Workflow>, trigger: &str) -> String {
    format!("hook/{workflow}/{}", row_id(workflow, trigger))
}
fn hash(secret: &str) -> String {
    Sha256::digest(secret.as_bytes()).iter().map(|b| format!("{b:02x}")).collect()
}
fn new_secret() -> Result<String> {
    let mut bytes = [0u8; 24];
    getrandom::fill(&mut bytes).map_err(Error::internal)?;
    Ok(base64::Engine::encode(&base64::prelude::BASE64_URL_SAFE_NO_PAD, bytes))
}
pub fn path(tx: &Tx, secret: &str) -> String {
    format!("/api/hooks/kinetic/{}/{secret}", tx.workspace_id())
}
/// The addresses of a draft, so another service can be set up before publishing. Each trigger keeps its own.
pub fn addresses(tx: &Tx, workflow: Id<Workflow>, g: &Graph) -> Result<std::collections::BTreeMap<String, String>> {
    let mut all = std::collections::BTreeMap::new();
    for t in g.triggers.iter().filter(|t| matches!(t.on, On::Webhook { .. })) {
        let key = address_key(workflow, &t.id);
        let secret = match tx.encrypted_kv().get::<String>(&key)? {
            Some(s) => s.into_revealed(),
            None => {
                let s = new_secret()?;
                tx.encrypted_kv().set(&key, &s)?;
                s
            }
        };
        all.insert(t.id.clone(), path(tx, &secret));
    }
    Ok(all)
}
pub fn new_address(tx: &Tx, workflow: Id<Workflow>, trigger: &str) -> Result<String> {
    let secret = new_secret()?;
    tx.encrypted_kv().set(&address_key(workflow, trigger), &secret)?;
    let id = row_id(workflow, trigger);
    if tx.get::<TriggerRow>(&id)?.is_some_and(|t| t.address_hash.is_some()) {
        let hash = hash(&secret);
        tx.edit(&id, |t: &mut TriggerRow| t.address_hash = Some(hash))?;
    }
    Ok(path(tx, &secret))
}
pub fn forget_addresses(tx: &Tx, workflow: Id<Workflow>) -> Result<()> {
    for key in tx.encrypted_kv().list(&format!("hook/{workflow}/"))? {
        tx.encrypted_kv().delete(&key)?;
    }
    Ok(())
}

/// After publishing, and after switching on or off.
pub fn rebuild(tx: &Tx, w: &WorkflowRow) -> Result<()> {
    let on = match w.version_id {
        Some(v) if w.active && !w.deleted => tx.get::<VersionRow>(&v)?.map(|v| v.graph.0.triggers).unwrap_or_default(),
        _ => vec![],
    };
    for old in tx.all(TriggerRow::query().all_spaces().filter(TriggerRow::WORKFLOW_ID.eq(w.id)))? {
        if !on.iter().any(|t| t.id == old.name) {
            tx.delete::<TriggerRow>(&old.id)?;
        }
    }
    let hooks = Graph { triggers: on.clone(), ..Graph::default() };
    let hooks = addresses(tx, w.id, &hooks)?;
    for t in on {
        let id = row_id(w.id, &t.id);
        let old = tx.get::<TriggerRow>(&id)?;
        let (mut event, mut next) = (None, None);
        match &t.on {
            On::Event { event: e, .. } => event = Some(e.clone()),
            On::Schedule { cron, zone, .. } => {
                // The same schedule keeps its time, so publishing at that moment leaves nothing out.
                let same = old.as_ref().is_some_and(|o| matches!(&o.config.0, Some(On::Schedule { cron: c, zone: z, .. }) if c == cron && z == zone));
                next = match old.as_ref().and_then(|o| o.next_at).filter(|_| same) {
                    Some(at) => Some(at),
                    None => times::next(cron, zone, tx.now()).ok(),
                };
            }
            On::Call { .. } | On::Webhook { .. } => {}
        }
        let address_hash = hooks.get(&t.id).and_then(|p| p.rsplit('/').next()).map(hash);
        let row = TriggerRow { id, workflow_id: w.id, name: t.id, event, address_hash, next_at: next, config: Json(Some(t.on)) };
        match old {
            Some(_) => drop(tx.edit(&id, |o: &mut TriggerRow| *o = row)?),
            None => tx.insert(&row)?,
        }
        if let Some(at) = next {
            plan(tx, id, at)?;
        }
    }
    Ok(())
}
pub fn plan(tx: &Tx, trigger: Id<OnTime>, at: i64) -> Result<()> {
    let after = Duration::from_millis((at - tx.now()).max(0) as u64);
    tx.enqueue(Due { trigger, at }.after(after).once(format!("due/{trigger}/{at}")))
}

/// The trigger for a start by a person, a script or another workflow.
pub fn by_hand(tx: &Tx, w: &WorkflowRow, draft: Option<&Graph>) -> Result<String> {
    let published;
    let g = match draft {
        Some(g) => g,
        None => {
            let not = || error("kinetic.not_published", "This workflow was never published.");
            published = tx.get::<VersionRow>(&w.version_id.ok_or_else(not)?)?.ok_or_else(not)?.graph.0;
            &published
        }
    };
    let first = g.triggers.iter().find(|t| matches!(t.on, On::Call { .. })).or(g.triggers.first());
    first.map(|t| t.id.clone()).ok_or_else(|| error("kinetic.wrong", "Nothing starts this workflow. Add a trigger."))
}

async fn due(cx: Cx, q: Due) -> Result<()> {
    crate::db(&cx)
        .tx(move |tx| {
            let Some(t) = tx.get::<TriggerRow>(&q.trigger)?.filter(|t| t.next_at == Some(q.at)) else { return Ok(()) };
            let Some(On::Schedule { cron, zone, late }) = &t.config.0 else { return Ok(()) };
            let now = tx.now();
            // The clock was put back.
            if q.at > now {
                return plan(tx, q.trigger, q.at);
            }
            let next = times::next(cron, zone, now).ok();
            tx.edit(&t.id, |t: &mut TriggerRow| t.next_at = next)?;
            if let Some(at) = next {
                plan(tx, t.id, at)?;
            }
            let Some(w) = tx.get::<WorkflowRow>(&t.workflow_id)?.filter(|w| w.active && !w.deleted) else { return Ok(()) };
            if now - q.at > 5 * MINUTE && *late == Late::Skip {
                info!(workflow = %w.id, "a schedule was missed and left out");
                return Ok(());
            }
            let input = json!({ "at": iso(q.at) });
            let new = New { id: Id::derived("kinetic.due", &format!("{}/{}", t.id, q.at)), workflow: &w, draft: None, trigger: t.name, kind: "schedule", by: None, input, cause: None, parent: None };
            began(engine::start(tx, new))
        })
        .await
}
/// Too many runs that wait are no reason to try it again.
fn began(r: Result<Option<RunRow>>) -> Result<()> {
    match r {
        Err(e) if e.code.starts_with("kinetic.") => Ok(warn!(code = %e.code, "a workflow was not started: {}", e.message)),
        r => r.map(drop),
    }
}

/// Everybody whose workflow listens to an event, or waits for one.
struct Listener {
    run_as: UserId,
    spaces: Vec<SpaceId>,
    when: Option<String>,
    what: What,
}
enum What {
    Starts(Box<WorkflowRow>, TriggerRow),
    GoesOn { step: Id<StepRun>, world: World, trace: TraceId },
}
type TraceId = twodb_sdk::TraceId;

pub async fn happened(cx: Cx, name: &'static str, payload: Value) -> Result<()> {
    let Some(kind) = list::event_of(name) else { return Ok(()) };
    let trace = cx.scope().trace.to_string();
    // This event has no trace of its own run.
    let ended: Option<Id<Run>> = if name == <RunEnded as twodb_sdk::Event>::NAME { payload["run"].as_str().and_then(|r| r.parse().ok()) } else { None };
    let (all, cause) = crate::db(&cx).tx(move |tx| listeners(tx, name, &trace, ended)).await?;
    if all.is_empty() {
        return Ok(());
    }
    let number = cx.work_number().map_or_else(|| Id::<Run>::new().to_string(), |n| n.to_string());
    let mut loaded: HashMap<(UserId, Vec<SpaceId>), Option<std::sync::Arc<list::Loaded>>> = HashMap::new();
    let mut failed = None;
    for l in all {
        let key = (l.run_as, l.spaces.clone());
        if !loaded.contains_key(&key) {
            // Without a trace if it may not be seen: others can read the log.
            let seen = match cx.event_visible_to(l.run_as).await? {
                false => None,
                true => {
                    let trace = if let What::GoesOn { trace, .. } = &l.what { *trace } else { Id::new() };
                    let found = match cx.as_user(l.run_as, &l.spaces, trace, "looks at an event for a workflow").await {
                        Ok(theirs) => (kind.load)(theirs, payload.clone()).await,
                        Err(e) => Err(e),
                    };
                    match found {
                        Ok(v) => Some(std::sync::Arc::new(v)),
                        Err(e) if ["not_found", "forbidden", "missing", "inactive"].iter().any(|c| e.code.ends_with(c)) => None,
                        Err(e) => {
                            failed = Some(e);
                            continue;
                        }
                    }
                }
            };
            loaded.insert(key.clone(), seen);
        }
        let Some(event) = loaded[&key].clone() else { continue };
        if event.spaces.as_ref().is_some_and(|s| !s.iter().any(|s| l.spaces.contains(s))) {
            continue;
        }
        let (number, cause) = (number.clone(), cause.clone());
        let done = crate::db(&cx).tx(move |tx| tell_one(tx, l, &event.value, &number, cause.as_ref())).await;
        if let Err(e) = done {
            failed = Some(e);
        }
    }
    failed.map_or(Ok(()), Err)
}
fn listeners(tx: &Tx, name: &str, trace: &str, ended: Option<Id<Run>>) -> Result<(Vec<Listener>, Option<RunRow>)> {
    let mut all = vec![];
    for t in tx.all(TriggerRow::query().all_spaces().filter(TriggerRow::EVENT.eq(name.to_string())))? {
        let Some(w) = tx.get::<WorkflowRow>(&t.workflow_id)?.filter(|w| w.active && !w.deleted) else { continue };
        let (Some(run_as), Some(On::Event { when, .. })) = (w.run_as, &t.config.0) else { continue };
        all.push(Listener { run_as, spaces: tx.spaces_of::<WorkflowRow>(&w.id)?, when: when.clone(), what: What::Starts(Box::new(w), t) });
    }
    for s in tx.all(StepRow::query().filter(StepRow::EVENT.eq(name.to_string())).filter(StepRow::STATE.eq("waiting".to_string())))? {
        let f = engine::load(tx, s.run_id)?;
        let Some(Step { does: Does::Wait { until: Until::Event { when, .. } }, .. }) = step(&f.graph, &s.step) else { continue };
        let Some(st) = step(&f.graph, &s.step) else { continue };
        let world = world::of(tx, &f, st, &s.round, false, when.as_deref().unwrap_or_default())?;
        let trace = f.run.trace.parse().map_err(Error::internal)?;
        all.push(Listener { run_as: f.run.run_as, spaces: tx.spaces_of::<WorkflowRow>(&f.run.workflow_id)?, when: when.clone(), what: What::GoesOn { step: s.id, world, trace } });
    }
    let cause = match ended {
        Some(id) => tx.get::<RunRow>(&id)?,
        None => tx.first(RunRow::query().all_spaces().filter(RunRow::TRACE.eq(trace.to_string())))?,
    };
    Ok((all, cause))
}
/// Whether this workflow has a part in what led to a run.
fn is_behind(tx: &Tx, w: Id<Workflow>, run: &RunRow) -> Result<bool> {
    let mut at = Some(run.clone());
    while let Some(r) = at {
        if r.workflow_id == w {
            return Ok(true);
        }
        at = match r.cause_id {
            Some(c) => tx.get::<RunRow>(&c)?,
            None => None,
        };
    }
    Ok(false)
}
fn tell_one(tx: &Tx, l: Listener, value: &Value, number: &str, cause: Option<&RunRow>) -> Result<()> {
    let holds = |world: World| match l.when.as_deref().filter(|w| !w.trim().is_empty()) {
        Some(w) => words::is_true(w, &world.ready()),
        None => Ok(true),
    };
    match l.what {
        What::GoesOn { step, world, .. } => {
            let outcome = match holds(world.with("event", value.clone())) {
                Ok(false) => return Ok(()),
                Ok(true) => Outcome::Done { way: None, output: value.clone() },
                Err(e) => Outcome::Failed(engine::Fail::for_good(e)),
            };
            if tx.get::<StepRow>(&step)?.is_some_and(|s| s.state == "waiting") { engine::finish(tx, step, None, outcome).map(drop) } else { Ok(()) }
        }
        What::Starts(w, t) => {
            if let Some(c) = cause
                && (c.depth + 1 >= engine::DEEPEST || is_behind(tx, w.id, c)?)
            {
                return Ok(info!(workflow = %w.id, "an event did not start a workflow, as it is behind it itself"));
            }
            // It may have been changed since.
            let Some(w) = tx.get::<WorkflowRow>(&w.id)?.filter(|w| w.active && !w.deleted && w.run_as == Some(l.run_as)) else { return Ok(()) };
            let holds = holds(World(Map::from_iter([("trigger".to_string(), value.clone()), ("now".to_string(), iso(tx.now()).into())])));
            if holds == Ok(false) {
                return Ok(());
            }
            let id = Id::derived("kinetic.event", &format!("{}/{number}", t.id));
            if tx.get::<RunRow>(&id)?.is_some() {
                return Ok(());
            }
            let new = New { id, workflow: &w, draft: None, trigger: t.name.clone(), kind: "event", by: None, input: value.clone(), cause, parent: None };
            let started = engine::start(tx, new);
            // Otherwise nobody would find out why nothing happens.
            if let (Err(e), Ok(Some(_))) = (&holds, &started) {
                engine::end(tx, &mut engine::load(tx, id)?, RunState::Failed, Some(t.name), Some(format!("The condition of the trigger: {e}")))?;
            }
            began(started)
        }
    }
}

static CALLS: LazyLock<Mutex<HashMap<String, (i64, u32)>>> = LazyLock::new(Default::default);
fn too_often(address: &str, now: i64) -> bool {
    let mut all = CALLS.lock().unwrap_or_else(|e| e.into_inner());
    if all.len() > 10_000 {
        all.retain(|_, (from, _)| now - *from < MINUTE);
    }
    let (from, n) = all.entry(address.into()).or_insert((now, 0));
    if !(0..MINUTE).contains(&(now - *from)) {
        (*from, *n) = (now, 0);
    }
    *n += 1;
    *n > A_MINUTE
}
fn pairs(query: &str) -> Map<String, Value> {
    let Ok(u) = reqwest::Url::parse(&format!("http://x/?{query}")) else { return Map::new() };
    u.query_pairs().map(|(k, v)| (k.into_owned(), v.into_owned().into())).collect()
}

/// Nobody has signed in, so the address is the key. Everything that is wrong gets the same answer.
async fn webhook(cx: Cx, r: HttpRequest) -> HttpReply {
    match received(&cx, r).await {
        Ok(run) => HttpReply::json(StatusCode::ACCEPTED, &json!({ "run": run })),
        Err(e) => {
            let status = match &*e.code {
                "body.too_large" | "kinetic.too_large" => StatusCode::PAYLOAD_TOO_LARGE,
                "too_often" | "kinetic.too_many" => StatusCode::TOO_MANY_REQUESTS,
                "internal" => {
                    warn!(detail = e.detail, "a webhook did not work");
                    StatusCode::INTERNAL_SERVER_ERROR
                }
                _ => StatusCode::NOT_FOUND,
            };
            HttpReply::json(status, &json!({ "error": status.canonical_reason() }))
        }
    }
}
async fn received(cx: &Cx, r: HttpRequest) -> Result<Option<Id<Run>>> {
    let secret = r.path.trim_matches('/').to_string();
    if secret.is_empty() || secret.len() > 100 || ![Method::POST, Method::PUT].contains(&r.method) {
        return Err(missing());
    }
    let address = hash(&secret);
    let find = address.clone();
    let db = crate::db(cx);
    let found = db.tx(move |tx| {
        let Some(t) = tx.first(TriggerRow::query().all_spaces().filter(TriggerRow::ADDRESS_HASH.eq(find)))? else { return Ok(None) };
        let Some(On::Webhook { signed, once_by }) = t.config.0.clone() else { return Ok(None) };
        let key = match &signed {
            Some(s) => credentials::secret_in(tx, s.credential)?.map(|c| c.1),
            None => None,
        };
        Ok::<_, Error>(Some((t, signed, once_by, key)))
    });
    let (t, signed, once_by, key) = found.await?.ok_or_else(missing)?;
    if too_often(&address, cx.now()) {
        return Err(error("too_often", "Too many requests."));
    }
    let (method, query, headers) = (r.method.to_string(), pairs(&r.query), r.headers.clone());
    let body = r.bytes(MOST_BODY).await?;
    let header = |name: &str| headers.get(name.trim()).and_then(|v| v.to_str().ok()).map(str::trim);
    if let Some(s) = signed {
        let key = key.ok_or_else(missing)?;
        let given = header(&s.header).and_then(|h| h.strip_prefix(&*s.prefix)).ok_or_else(missing)?;
        let mut mac = Hmac::<Sha256>::new_from_slice(key.as_bytes()).map_err(Error::internal)?;
        mac.update(&body);
        mac.verify_slice(&from_hex(given).ok_or_else(missing)?).map_err(|_| missing())?;
    }
    let id = match once_by.as_deref().filter(|h| !h.trim().is_empty()).and_then(header) {
        Some(n) => Id::derived("kinetic.delivery", &format!("{}/{n}", t.id)),
        None => Id::new(),
    };
    let kind = header("content-type").unwrap_or_default().to_string();
    let text = String::from_utf8(body.to_vec());
    let body = match (serde_json::from_slice::<Value>(&body), text) {
        (Ok(v), _) => v,
        (_, Ok(t)) if kind.starts_with("application/x-www-form-urlencoded") => Value::Object(pairs(&t)),
        (_, Ok(t)) => t.into(),
        (_, Err(e)) => json!({ "base64": base64::Engine::encode(&base64::prelude::BASE64_STANDARD, e.as_bytes()) }),
    };
    let headers: Map<_, _> = headers.iter().map(|(k, v)| (k.to_string(), String::from_utf8_lossy(v.as_bytes()).into())).collect();
    let input = json!({ "method": method, "query": query, "headers": headers, "body": body });
    crate::db(cx)
        .tx(move |tx| {
            let w = tx.get::<WorkflowRow>(&t.workflow_id)?.filter(|w| w.active && !w.deleted).ok_or_else(missing)?;
            let new = New { id, workflow: &w, draft: None, trigger: t.name, kind: "webhook", by: None, input, cause: None, parent: None };
            Ok(engine::start(tx, new)?.map(|r| r.id))
        })
        .await
}
fn from_hex(s: &str) -> Option<Vec<u8>> {
    if s.len() % 2 != 0 || !s.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    (0..s.len()).step_by(2).map(|i| u8::from_str_radix(&s[i..i + 2], 16).ok()).collect()
}

/// Finds times that were lost, e.g. after the clock was changed.
pub fn look_after(tx: &Tx) -> Result<()> {
    for t in tx.all(TriggerRow::query().all_spaces().filter(TriggerRow::NEXT_AT.lt(tx.now() + HOUR)))? {
        if let Some(at) = t.next_at {
            plan(tx, t.id, at)?;
        }
    }
    Ok(())
}
