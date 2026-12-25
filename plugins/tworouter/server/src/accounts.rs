//! Connections: their form, keys, sign-in and models.
use crate::{MODELS_DEV, TwoRouter, chat, error, quotas, registry, tables::{ConnectionRow, ModelRow}, told};
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use std::{collections::{BTreeMap, HashMap}, future::Future, sync::{Arc, LazyLock, Mutex}};
use twodb_sdk::prelude::*;
use tworouter_api::*;
use tworouter_core::{Account, Http, Kind, Live, Model, Provider, RouterError, Tokens, now, signin::Started};

type Cx = twodb_sdk::prelude::Cx<TwoRouter>;

/// What is kept encrypted, all in one value so that it always fits together.
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default)]
struct Keys {
    fields: BTreeMap<String, String>,
    tokens: Option<Tokens>,
    account_id: Option<String>,
}
fn place(id: ConnectionId) -> String {
    format!("connection/{id}")
}

pub fn providers() -> Vec<ProviderInfo> {
    let text = String::from;
    let one = |p: &Arc<Provider>| ProviderInfo {
        id: text(p.id),
        label: text(p.label),
        base_url: p.base_url.map(text),
        fields: p.fields.iter().map(|f| FieldInfo { key: text(f.key), label: text(f.label), hint: text(f.hint), secret: f.secret, required: f.required }).collect(),
        signs_in: p.sign_in.is_some(),
        shows_quota: p.quota.is_some(),
        transcribes: p.transcribes,
    };
    registry().all().iter().map(one).collect()
}

pub async fn all(cx: &Cx) -> Result<Vec<ConnectionRow>> {
    cx.db().all(ConnectionRow::query().order(ConnectionRow::ID.asc())).await
}
pub async fn get(cx: &Cx, id: ConnectionId) -> Result<ConnectionRow> {
    cx.db().get(id).await?.ok_or_else(|| error("tworouter.not_found", "There is no such connection."))
}
pub async fn list(cx: Cx, _: ListConnections) -> Result<Vec<Connection>> {
    Ok(all(&cx).await?.into_iter().map(ConnectionRow::info).collect())
}

// ---- Adding and changing ----

fn provider(id: &str) -> Result<&'static Arc<Provider>> {
    registry().get(id).ok_or_else(|| error("tworouter.unknown_provider", "There is no such provider."))
}
fn wrong(why: impl Into<std::borrow::Cow<'static, str>>) -> Error {
    error("tworouter.invalid_field", why)
}
fn check_name(name: &str) -> Result<String> {
    let name = name.trim();
    let fine = |c: char| c.is_ascii_alphanumeric() || "-_.".contains(c);
    if name.is_empty() || name.len() > 60 || !name.chars().all(fine) {
        return Err(wrong("The name can have up to 60 letters, digits, dots, - and _."));
    }
    Ok(name.into())
}
fn name_is_free(tx: &Tx<TwoRouter>, name: &str, own: Option<ConnectionId>) -> Result<()> {
    let taken = tx.all(ConnectionRow::query())?.iter().any(|c| Some(c.id) != own && c.name.eq_ignore_ascii_case(name));
    if taken { Err(error("tworouter.name_taken", "Another connection has this name.")) } else { Ok(()) }
}
fn check_url(cx: &Cx, p: &Provider, url: Option<String>) -> Result<String> {
    let given = url.map(|u| u.trim().trim_end_matches('/').to_string()).filter(|u| !u.is_empty());
    let Some(url) = given.or(p.base_url.map(String::from)) else { return Err(wrong("Enter the address of the server.")) };
    // `{account_id}` is filled in later.
    cx.http().check(&url.replace(['{', '}'], ""))?;
    if url.contains(['?', '#']) {
        return Err(wrong("The address cannot have a ? or #."));
    }
    Ok(url)
}
/// The fields everybody may see, and the secret ones.
fn sort_fields(p: &Provider, fields: BTreeMap<String, String>) -> Result<[BTreeMap<String, String>; 2]> {
    let mut all = [BTreeMap::new(), BTreeMap::new()];
    for (k, v) in fields {
        let Some(f) = p.fields.iter().find(|f| f.key == k) else { return Err(wrong(format!("{} has no field `{k}`.", p.label))) };
        let v = v.trim().to_string();
        if v.len() > 16_000 || v.contains(|c: char| c.is_control()) {
            return Err(wrong(format!("{} is not right.", f.label)));
        }
        // It becomes a part of the address.
        if !f.secret && v.contains(|c: char| !c.is_ascii_alphanumeric() && !"-_.".contains(c)) {
            return Err(wrong(format!("{} has a letter that cannot be in it.", f.label)));
        }
        if !v.is_empty() {
            all[f.secret as usize].insert(k, v);
        }
    }
    Ok(all)
}
fn is_complete(p: &Provider, plain: &BTreeMap<String, String>, secret: &BTreeMap<String, String>) -> Result<()> {
    match p.fields.iter().find(|f| f.required && !plain.contains_key(f.key) && !secret.contains_key(f.key)) {
        Some(f) => Err(wrong(format!("{} is missing.", f.label))),
        None => Ok(()),
    }
}
fn model_name(v: Option<String>) -> Option<String> {
    v.map(|v| v.trim().chars().take(300).collect::<String>()).filter(|v| !v.is_empty())
}

fn new_row(cx: &Cx, name: String, p: &Provider, base_url: String) -> Result<ConnectionRow> {
    Ok(ConnectionRow {
        id: Id::new(), name, provider: p.id.into(), base_url, fields: Json::default(), secrets: Json::default(), default_model: None, checked: false, needs_sign_in: false,
        problem: None, models: 0, added_by: cx.user()?, created: now(), quota_checked: None, quota_problem: None,
    })
}
async fn insert(cx: &Cx, row: &ConnectionRow, keys: Keys) -> Result<()> {
    let row = row.clone();
    cx.db()
        .tx(move |tx| {
            name_is_free(tx, &row.name, None)?;
            tx.insert(&row)?;
            tx.encrypted_kv().set(&place(row.id), &keys)
        })
        .await
}
/// Reads the models and what is left, and gives back the row as it is then.
async fn look(cx: &Cx, id: ConnectionId) -> Result<Saved> {
    let row = get(cx, id).await?;
    let (models, _) = tokio::join!(load_models(cx, &row), quotas::load(cx, &row));
    Ok(Saved { connection: get(cx, id).await?.info(), warning: models?.warning })
}

pub async fn create(cx: Cx, r: CreateConnection) -> Result<Saved> {
    let p = provider(&r.provider)?;
    if p.sign_in.is_some() {
        return Err(wrong("Sign in to add this one."));
    }
    let [plain, secret] = sort_fields(p, r.fields)?;
    is_complete(p, &plain, &secret)?;
    let mut row = new_row(&cx, check_name(&r.name)?, p, check_url(&cx, p, r.base_url)?)?;
    row.default_model = model_name(r.default_model);
    row.secrets = Json(secret.keys().cloned().collect());
    row.fields = Json(plain);
    insert(&cx, &row, Keys { fields: secret, ..Keys::default() }).await?;
    look(&cx, row.id).await
}

pub async fn update(cx: Cx, r: UpdateConnection) -> Result<Saved> {
    let old = get(&cx, r.id).await?;
    let p = provider(&old.provider)?;
    let name = r.name.map(|n| check_name(&n)).transpose()?;
    let base_url = match r.base_url {
        Some(_) if p.sign_in.is_some() => return Err(wrong("The address of this one is fixed.")),
        Some(u) => Some(check_url(&cx, p, Some(u))?).filter(|u| *u != old.base_url),
        None => None,
    };
    let given = r.fields.clone();
    let [plain, secret] = sort_fields(p, r.fields)?;
    let moved = base_url.is_some();
    let account_changed = moved || !given.is_empty();
    cx.db()
        .tx(move |tx| {
            if let Some(n) = &name {
                name_is_free(tx, n, Some(r.id))?;
            }
            let mut keys = tx.encrypted_kv().get::<Keys>(&place(r.id))?.map(Secret::into_revealed).unwrap_or_default();
            if moved && keys.fields.keys().any(|k| !secret.contains_key(k)) {
                return Err(error("tworouter.secret_needed", "Enter the keys again, because the address is a new one."));
            }
            keys.fields.extend(secret);
            // An empty one is removed, but a secret one is kept.
            let mut fields = old.fields.0.clone();
            fields.retain(|k, _| !given.contains_key(k));
            fields.extend(plain);
            is_complete(p, &fields, &keys.fields)?;
            tx.edit(&r.id, |c: &mut ConnectionRow| {
                c.name = name.unwrap_or(std::mem::take(&mut c.name));
                c.base_url = base_url.unwrap_or(std::mem::take(&mut c.base_url));
                c.secrets = Json(keys.fields.keys().cloned().collect());
                c.fields = Json(fields);
                if let Some(m) = r.default_model {
                    c.default_model = model_name(Some(m));
                }
                if account_changed {
                    (c.checked, c.problem) = (false, None);
                }
            })?;
            tx.encrypted_kv().set(&place(r.id), &keys)
        })
        .await?;
    if account_changed { look(&cx, r.id).await } else { Ok(Saved { connection: get(&cx, r.id).await?.info(), warning: None }) }
}

pub async fn delete(cx: Cx, r: DeleteConnection) -> Result<()> {
    get(&cx, r.id).await?;
    cx.db()
        .tx(move |tx| {
            tx.delete::<ConnectionRow>(&r.id)?;
            tx.encrypted_kv().delete(&place(r.id)).map(drop)
        })
        .await
}

pub async fn test(cx: Cx, r: TestConnection) -> Result<Connection> {
    let row = get(&cx, r.id).await?;
    let p = provider(&row.provider)?;
    if p.list.is_some() && !p.list_is_public {
        // `load_models` keeps what went wrong in the row.
        load_models(&cx, &row).await?;
    } else {
        let model = match row.default_model.clone() {
            Some(m) => m,
            None => {
                let first = cx.db().first(ModelRow::query().filter(ModelRow::CONNECTION.eq(row.id)).order(ModelRow::MODEL.asc())).await?;
                first.ok_or_else(|| error("tworouter.no_model", "Choose a default model first. It is needed for the test."))?.model
            }
        };
        let body = serde_json::json!({ "model": format!("{}/{model}", row.name), "max_tokens": 16, "messages": [{ "role": "user", "content": "Say ok." }] });
        match chat::whole(&cx, body).await {
            Ok(_) => {}
            // The account is fine then.
            Err(e) if matches!(e.kind, Kind::ModelNotFound | Kind::Request) && e.status != Some(403) => return Err(told(e)),
            Err(e) => note(&cx, r.id, Some(&e)).await?,
        }
    }
    Ok(get(&cx, r.id).await?.info())
}

// ---- Using one ----

/// Everything that is needed to use an account, for as long as it takes.
#[derive(Clone)]
pub struct Ready {
    http: Http,
    pub provider: Arc<Provider>,
    account: Account,
}
impl Ready {
    pub fn live(&self) -> Live<'_> {
        Live { http: &self.http, provider: &self.provider, account: &self.account }
    }
}

fn internal(e: Error) -> RouterError {
    error!(detail = e.detail, "the connection cannot be read");
    RouterError::new(Kind::Provider, e.message)
}

/// Runs `f` with the account. If the provider refuses its token, it gets a new one and `f` runs again.
pub async fn with<T, F, R>(cx: &Cx, row: &ConnectionRow, f: F) -> Result<T, RouterError>
where
    F: Fn(Ready) -> R,
    R: Future<Output = Result<T, RouterError>>,
{
    let ready = ready(cx, row, None).await?;
    match f(ready.clone()).await {
        Err(e) if e.kind == Kind::SignIn && ready.provider.sign_in.is_some() => {
            let again = self::ready(cx, row, ready.account.access_token.as_deref()).await?;
            f(again).await
        }
        done => done,
    }
}

async fn read_keys(cx: &Cx, id: ConnectionId) -> Result<Keys, RouterError> {
    let keys = cx.encrypted_kv().get::<Keys>(&place(id)).await.map_err(internal)?;
    keys.map(Secret::into_revealed).ok_or_else(|| RouterError::new(Kind::SignIn, "The key of this account is missing. Enter it again."))
}
/// `refused` is a token that must not be used again.
async fn ready(cx: &Cx, row: &ConnectionRow, refused: Option<&str>) -> Result<Ready, RouterError> {
    let gone = || RouterError::new(Kind::Provider, "This version of TwoDB does not know this provider.");
    let provider = registry().get(&row.provider).ok_or_else(gone)?.clone();
    let mut keys = read_keys(cx, row.id).await?;
    if provider.sign_in.is_some() {
        keys = fresh(cx, row, &provider, keys, refused.map(String::from)).await?;
    }
    let mut base_url = row.base_url.clone();
    for (k, v) in &row.fields.0 {
        base_url = base_url.replace(&format!("{{{k}}}"), v);
    }
    let fields = row.fields.0.clone().into_iter().chain(keys.fields).collect();
    let account = Account { base_url, fields, access_token: keys.tokens.map(|t| t.access), account_id: keys.account_id };
    Ok(Ready { http: cx.http(), provider, account })
}

/// One at a time for each account: a token for renewing works only once.
static RENEWING: LazyLock<Mutex<HashMap<ConnectionId, Arc<tokio::sync::Mutex<()>>>>> = LazyLock::new(Mutex::default);

async fn fresh(cx: &Cx, row: &ConnectionRow, p: &Arc<Provider>, keys: Keys, refused: Option<String>) -> Result<Keys, RouterError> {
    let fine = move |k: &Keys| k.tokens.as_ref().is_some_and(|t| t.is_fresh() && Some(&t.access) != refused.as_ref());
    if fine(&keys) {
        return Ok(keys);
    }
    let (cx, id, p) = (cx.clone(), row.id, p.clone());
    let work = async move {
        let lock = RENEWING.lock().expect("nothing fails in it").entry(id).or_default().clone();
        let _one = lock.lock().await;
        // Somebody else may have done it while we waited.
        let mut keys = read_keys(&cx, id).await?;
        if fine(&keys) {
            return Ok(keys);
        }
        let again = || RouterError::new(Kind::SignIn, "Sign in to this account again.");
        let (Some(old), Some(sign_in)) = (keys.tokens.clone(), &p.sign_in) else { return Err(again()) };
        let http = cx.http();
        match sign_in.renew(&http, &old).await {
            Ok(t) => keys.tokens = Some(t),
            // It still works for a moment.
            Err(e) if e.kind != Kind::SignIn && old.expires.is_some_and(|e| e > now()) => return Ok(keys),
            Err(e) => return Err(e),
        }
        let new = keys.clone();
        // Not if it was deleted or signed in anew in the meantime.
        let save = move |tx: &Tx<TwoRouter>| {
            let now = tx.encrypted_kv().get::<Keys>(&place(id))?.map(Secret::into_revealed);
            if now.and_then(|k| k.tokens).is_some_and(|t| t.refresh == old.refresh) {
                tx.encrypted_kv().set(&place(id), &new)?;
            }
            Ok::<_, Error>(())
        };
        cx.db().tx(save).await.map_err(internal)?;
        Ok(keys)
    };
    // The caller may leave at any time. The new token would be lost then, and the old one is used up.
    tokio::spawn(work).await.unwrap_or_else(|_| Err(RouterError::new(Kind::Provider, "The sign-in could not be renewed.")))
}

/// Remembers whether the account works.
pub async fn note(cx: &Cx, id: ConnectionId, problem: Option<&RouterError>) -> Result<()> {
    let signs_in = |c: &ConnectionRow| registry().get(&c.provider).is_some_and(|p| p.sign_in.is_some());
    let problem = problem.map(|e| (e.kind == Kind::SignIn, e.message.clone()));
    cx.db()
        .tx(move |tx| {
            let Some(old) = tx.get::<ConnectionRow>(&id)? else { return Ok(()) };
            let (refused, problem) = problem.map_or((false, None), |(r, p)| (r, Some(p)));
            let needs = refused && signs_in(&old);
            let checked = problem.is_none();
            if (old.checked, old.needs_sign_in, &old.problem) == (checked, needs, &problem) {
                return Ok(());
            }
            tx.edit(&id, |c: &mut ConnectionRow| (c.checked, c.needs_sign_in, c.problem) = (checked, needs, problem))?;
            if needs && !old.needs_sign_in {
                tx.emit(SignInNeeded { connection: id, name: old.name })?;
            }
            Ok(())
        })
        .await
}

// ---- Signing in ----

struct Flow {
    workspace: WorkspaceId,
    user: UserId,
    provider: &'static Arc<Provider>,
    connection: Option<ConnectionId>,
    started: Started,
    at: i64,
}
static FLOWS: LazyLock<Mutex<HashMap<SignInId, Arc<Flow>>>> = LazyLock::new(Mutex::default);

pub async fn start_sign_in(cx: Cx, r: StartSignIn) -> Result<SignInStarted> {
    let p = provider(&r.provider)?;
    let Some(sign_in) = &p.sign_in else { return Err(wrong("This one needs a key instead.")) };
    if let Some(id) = r.connection
        && get(&cx, id).await?.provider != p.id
    {
        return Err(wrong("The connection is of another provider."));
    }
    let (user, started, id) = (cx.user()?, sign_in.start().map_err(told)?, Id::new());
    let url = started.url.clone();
    let mut all = FLOWS.lock().expect("nothing fails in it");
    all.retain(|_, f| f.at + 15 * 60_000 > now());
    if all.values().filter(|f| f.user == user).count() >= 10 {
        return Err(error("tworouter.too_many", "You started this too often. Wait a few minutes."));
    }
    all.insert(id, Arc::new(Flow { workspace: cx.scope().workspace, user, provider: p, connection: r.connection, started, at: now() }));
    Ok(SignInStarted { id, url })
}

pub async fn finish_sign_in(cx: Cx, r: FinishSignIn) -> Result<Saved> {
    let user = cx.user()?;
    let flow = FLOWS.lock().expect("nothing fails in it").get(&r.id).cloned();
    let mine = |f: &Arc<Flow>| f.user == user && f.workspace == cx.scope().workspace && f.at + 15 * 60_000 > now();
    let flow = flow.filter(mine).ok_or_else(|| error("tworouter.sign_in_expired", "This took too long. Start the sign-in again."))?;
    let p = flow.provider;
    // First of all, because the address works only once.
    let name = match flow.connection {
        Some(_) => String::new(),
        None => {
            let name = check_name(r.name.as_deref().unwrap_or_default())?;
            let n = name.clone();
            cx.db().tx(move |tx| name_is_free(tx, &n, None)).await?;
            name
        }
    };
    let sign_in = p.sign_in.as_ref().ok_or_else(|| Error::internal("only started for those"))?;
    let (tokens, account_id) = sign_in.finish(&cx.http(), &flow.started, &r.address).await.map_err(told)?;
    let keys = Keys { fields: BTreeMap::new(), tokens: Some(tokens), account_id };
    let id = match flow.connection {
        None => {
            let mut row = new_row(&cx, name, p, p.base_url.unwrap_or_default().into())?;
            row.checked = true;
            insert(&cx, &row, keys).await?;
            row.id
        }
        Some(id) => {
            let save = move |tx: &Tx<TwoRouter>| {
                tx.edit(&id, |c: &mut ConnectionRow| (c.checked, c.needs_sign_in, c.problem) = (true, false, None))?;
                tx.encrypted_kv().set(&place(id), &keys)
            };
            cx.db().tx(save).await?;
            id
        }
    };
    FLOWS.lock().expect("nothing fails in it").remove(&r.id);
    look(&cx, id).await
}

// ---- Models ----

pub fn model_info(m: Model) -> ModelInfo {
    ModelInfo {
        id: m.id, name: m.name, context: m.context, max_output: m.max_output, thinks: m.thinks, efforts: m.efforts, input: m.input, output: m.output,
        price_input: m.price_input, price_output: m.price_output, price_cached: m.price_cached,
    }
}

/// Reads the list from the provider. Without one, the old list stays, or a built-in one is used.
async fn load_models(cx: &Cx, row: &ConnectionRow) -> Result<ModelsRefreshed> {
    let p = provider(&row.provider)?;
    let id = row.id;
    let mut warning = None;
    let mut models = vec![];
    if p.list.is_some() {
        let read = with(cx, row, |r| async move { r.provider.list.as_ref().expect("checked").list(r.live()).await }).await;
        match read {
            Ok(all) => {
                if !p.list_is_public {
                    note(cx, id, None).await?;
                }
                models = all;
            }
            Err(e) => {
                note(cx, id, Some(&e)).await?;
                warning = Some(e.message);
            }
        }
    }
    if models.is_empty() {
        let old = cx.db().count(ModelRow::query().filter(ModelRow::CONNECTION.eq(id))).await? as u32;
        if old > 0 && p.list.is_some() {
            return Ok(ModelsRefreshed { models: old, warning: warning.or(Some("The provider has no models for this account.".into())) });
        }
        models = p.models.iter().map(|m| Model::named(*m)).collect();
    }
    MODELS_DEV.complete(&cx.http(), p.models_dev, &mut models).await;
    let count = models.len() as u32;
    cx.db()
        .tx(move |tx| {
            // It may be deleted by now.
            if tx.get::<ConnectionRow>(&id)?.is_none() {
                return Ok(());
            }
            for old in tx.all(ModelRow::query().filter(ModelRow::CONNECTION.eq(id)))? {
                tx.delete::<ModelRow>(&(id, old.model))?;
            }
            for m in models {
                tx.insert(&ModelRow { connection: id, model: m.id.clone(), info: Json(model_info(m)) })?;
            }
            tx.edit(&id, |c: &mut ConnectionRow| c.models = count).map(drop)
        })
        .await?;
    Ok(ModelsRefreshed { models: count, warning })
}

pub async fn list_models(cx: Cx, r: ListModels) -> Result<Vec<ModelInfo>> {
    get(&cx, r.connection).await?;
    let all = cx.db().all(ModelRow::query().filter(ModelRow::CONNECTION.eq(r.connection)).order(ModelRow::MODEL.asc())).await?;
    Ok(all.into_iter().map(|m| m.info.0).collect())
}
pub async fn refresh_models(cx: Cx, r: RefreshModels) -> Result<ModelsRefreshed> {
    let row = get(&cx, r.connection).await?;
    load_models(&cx, &row).await
}
pub async fn all_models(cx: Cx, _: AllModels) -> Result<Vec<ModelOf>> {
    let (rows, models) = cx.db().tx(|tx| Ok::<_, Error>((tx.all(ConnectionRow::query())?, tx.all(ModelRow::query())?))).await?;
    let of: HashMap<_, _> = rows.into_iter().map(|c| (c.id, c)).collect();
    let mut all: Vec<_> = models
        .into_iter()
        .filter_map(|m| {
            let c = of.get(&m.connection)?;
            Some(ModelOf { id: format!("{}/{}", c.name, m.model), connection: c.id, provider: c.provider.clone(), model: m.info.0 })
        })
        .collect();
    all.sort_by(|a, b| (a.connection, &a.id).cmp(&(b.connection, &b.id)));
    Ok(all)
}
pub async fn refresh_all_models(cx: Cx) -> Result<()> {
    each(&cx, |row| {
        let cx = cx.clone();
        async move { load_models(&cx, &row).await.map(drop) }
    })
    .await
}

/// Does something for every connection, a few at a time. One that fails does not stop the others.
pub async fn each<R: Future<Output = Result<()>>>(cx: &Cx, f: impl Fn(ConnectionRow) -> R) -> Result<()> {
    let done = futures_util::stream::iter(all(cx).await?).map(f).buffer_unordered(4);
    done.for_each(|r| async move {
        if let Err(e) = r {
            warn!(detail = e.detail, "a connection was skipped: {}", e.message);
        }
    })
    .await;
    Ok(())
}
