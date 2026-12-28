//! What is left on each account, as the providers say.
use crate::{TwoRouter, accounts::{self, with}, chat, registry, tables::{ConnectionRow, QuotaRow}};
use std::{collections::HashMap, sync::{Arc, LazyLock, Mutex}, time::Instant};
use twodb_sdk::prelude::*;
use tworouter_api::*;
use tworouter_core::{Kind, Quota, RouterError, Unit, now};

type Cx = twodb_sdk::prelude::Cx<TwoRouter>;

/// Numbers that are younger count as current. Some providers soon refuse to say it when they are asked more often.
const FRESH: Duration = Duration::from_secs(5 * 60);
/// Then the old numbers are told. The new ones are still saved for the next time.
const PATIENCE: Duration = Duration::from_secs(8);

fn info(q: Quota) -> QuotaInfo {
    let unit = match q.unit {
        Unit::Percent => QuotaUnit::Percent,
        Unit::Tokens => QuotaUnit::Tokens,
        Unit::Credits => QuotaUnit::Credits,
        Unit::Usd => QuotaUnit::Usd,
    };
    QuotaInfo { name: q.name, unit, used: q.used, limit: q.limit, left: q.left, resets: q.resets }
}

/// Asks the provider. If that fails, the old numbers stay.
pub async fn load(cx: &Cx, row: &ConnectionRow) -> Result<()> {
    let Some(p) = registry().get(&row.provider).filter(|p| p.quota.is_some()) else { return Ok(()) };
    let read = with(cx, row, |r| async move { r.provider.quota.as_ref().expect("checked").read(r.live()).await }).await;
    if let Err(e) = &read
        && e.kind == Kind::SignIn
        && p.sign_in.is_some()
    {
        accounts::note(cx, row.id, Some(e)).await?;
    }
    let id = row.id;
    cx.db()
        .tx(move |tx| {
            if tx.get::<ConnectionRow>(&id)?.is_none() {
                return Ok(());
            }
            let problem = match read {
                Err(e) => Some(e.message),
                Ok(all) => {
                    for old in tx.all(QuotaRow::query().filter(QuotaRow::CONNECTION.eq(id)))? {
                        tx.delete::<QuotaRow>(&(id, old.name))?;
                    }
                    for (place, q) in all.into_iter().enumerate() {
                        let row = QuotaRow { connection: id, name: q.name.clone(), place: place as u32, info: Json(Some(info(q))) };
                        // Two of the same name: the first one counts.
                        if tx.get::<QuotaRow>(&(id, row.name.clone()))?.is_none() {
                            tx.insert(&row)?;
                        }
                    }
                    None
                }
            };
            let checked = problem.is_none().then(now);
            tx.edit(&id, |c: &mut ConnectionRow| (c.quota_checked, c.quota_problem) = (checked.or(c.quota_checked), problem)).map(drop)
        })
        .await
}

pub async fn list(cx: Cx, _: ListQuotas) -> Result<Vec<ConnectionQuotas>> {
    let read = |tx: &Tx<TwoRouter>| Ok::<_, Error>((tx.all(ConnectionRow::query())?, tx.all(QuotaRow::query().order(QuotaRow::PLACE.asc()))?));
    let (rows, all) = cx.db().tx(read).await?;
    let shows = |c: &ConnectionRow| registry().get(&c.provider).is_some_and(|p| p.quota.is_some());
    let one = |c: ConnectionRow| ConnectionQuotas {
        connection: c.id,
        quotas: all.iter().filter(|q| q.connection == c.id).filter_map(|q| q.info.0.clone()).collect(),
        checked: c.quota_checked,
        problem: c.quota_problem,
    };
    Ok(rows.into_iter().filter(shows).map(one).collect())
}
/// When the provider was last asked by [`current`], also if it did not say. One at a time for each account.
type Asked = Arc<tokio::sync::Mutex<Option<Instant>>>;
static ASKED: LazyLock<Mutex<HashMap<ConnectionId, Asked>>> = LazyLock::new(Mutex::default);

/// The name of the account that a request for this model would use, and what is left on it.
pub async fn current(cx: &Cx, model: &str) -> Result<(String, ConnectionQuotas), RouterError> {
    let (row, _) = chat::find(cx, model).await?;
    let (id, name) = (row.id, row.name.clone());
    let none = ConnectionQuotas { connection: id, quotas: vec![], checked: None, problem: None };
    if registry().get(&row.provider).is_none_or(|p| p.quota.is_none()) {
        return Ok((name, none));
    }
    let own = cx.clone();
    let work = async move {
        let asked = ASKED.lock().expect("nothing fails in it").entry(id).or_default().clone();
        let mut asked = asked.lock().await;
        let checked = row.quota_checked.is_some_and(|at| (0..FRESH.as_millis() as i64).contains(&(now() - at)));
        if checked || asked.is_some_and(|at| at.elapsed() < FRESH) {
            return;
        }
        if let Err(e) = load(&own, &row).await {
            warn!(detail = e.detail, "a quota was not read: {}", e.message);
        }
        *asked = Some(Instant::now());
    };
    // Not a part of the request: who asks may leave, and would do so again and again if the provider is slow.
    let _ = tokio::time::timeout(PATIENCE, tokio::spawn(work)).await;
    let all = list(cx.clone(), ListQuotas).await.map_err(chat::inside)?;
    Ok((name, all.into_iter().find(|q| q.connection == id).unwrap_or(none)))
}
pub async fn refresh(cx: Cx, r: RefreshQuotas) -> Result<Vec<ConnectionQuotas>> {
    match r.connection {
        Some(id) => load(&cx, &accounts::get(&cx, id).await?).await?,
        None => refresh_all(cx.clone()).await?,
    }
    list(cx, ListQuotas).await
}
pub async fn refresh_all(cx: Cx) -> Result<()> {
    accounts::each(&cx, |row| {
        let cx = cx.clone();
        async move { load(&cx, &row).await }
    })
    .await
}
