//! Jobs, events, schedules and workers.
use crate::{
    ContractError, Cx, Db, Error, Event, Has, Job, Planned, Plugin, PluginInfo, Registrar, Requires, Result, Row, SpaceId, Synced, Tx, UserId, capability,
    db::{is_member, one},
    runtime::{Context, JobError, JobHandler, JobKind, OutEvent, OutJob, When, WorkerHandler},
};
use rusqlite::params_from_iter;
use serde::de::DeserializeOwned;
use std::{future::Future, time::Duration};

/// How long a plugin may take to react to an event, or for one run of a schedule.
const MINUTES: u32 = 10;

impl<P: PluginInfo> Tx<'_, P> {
    /// Saves a job together with the other changes. It runs soon after, for the same user and spaces.
    ///
    /// The job may belong to this plugin, or to one in `requires`. For a delay or a key, see [`Job`].
    pub fn enqueue<J: Job>(&self, job: impl Into<Planned<J>>) -> Result<()>
    where
        P: Has<capability::Queue> + Requires<J::Contract>,
    {
        self.enqueue_unchecked(job.into())
    }
    fn enqueue_unchecked<J: Job>(&self, j: Planned<J>) -> Result<()> {
        let payload = serde_json::to_string(&j.job).map_err(Error::internal)?;
        let plugin = <J::Contract as crate::ContractInfo>::ID;
        let key = j.key.as_deref();
        let job = OutJob { caller: P::MANIFEST.id, plugin, name: J::NAME, payload, key, once: j.once, low: j.low, after: j.after, retry: J::RETRY };
        self.raw.context.host.enqueue(self.raw.db, &self.raw.context, job)
    }

    /// Tells other plugins that something happened, if the other changes are saved. For a row that not
    /// everybody may see, use [`emit_about`](Self::emit_about).
    pub fn emit<E: Event<Contract = P::Contract>>(&self, event: E) -> Result<()>
    where
        P: Has<capability::Bus>,
    {
        self.emit_unchecked(&event, None)
    }
    /// The same for an event about a row. Those who react can then ask whether a user may see it.
    pub fn emit_about<E, R>(&self, event: E, row: &R) -> Result<()>
    where
        E: Event<Contract = P::Contract>,
        R: Row<Contract = P::Contract>,
        P: Has<capability::Bus>,
    {
        let key: Vec<_> = crate::Key::values(&row.key()).into_iter().map(|v| if let crate::Value::Text(s) = v { s } else { String::new() }).collect();
        let about = serde_json::to_string(&(R::info().full_name(), key)).map_err(Error::internal)?;
        self.emit_unchecked(&event, Some(about))
    }
    fn emit_unchecked<E: Event>(&self, event: &E, about: Option<String>) -> Result<()> {
        let payload = serde_json::to_string(event).map_err(Error::internal)?;
        self.raw.context.host.emit(self.raw.db, &self.raw.context, OutEvent { caller: P::MANIFEST.id, name: E::NAME, payload, about })
    }
}

impl<P: PluginInfo> Cx<P> {
    /// See [`Tx::enqueue`]. In a transaction use that one, so the job is saved with the other changes.
    pub async fn enqueue<J: Job>(&self, job: impl Into<Planned<J>>) -> Result<()>
    where
        P: Has<capability::Queue> + Requires<J::Contract>,
    {
        let job = job.into();
        Db::<P>::new(self.context.clone()).tx(move |tx| tx.enqueue_unchecked(job)).await
    }
    /// See [`Tx::emit`].
    pub async fn emit<E: Event<Contract = P::Contract>>(&self, event: E) -> Result<()>
    where
        P: Has<capability::Bus>,
    {
        Db::<P>::new(self.context.clone()).tx(move |tx| tx.emit_unchecked(&event, None)).await
    }

    /// While reacting to an event: may this user see the row it is about? Ask before doing something
    /// for a user who did not cause the event. False if the row was deleted; true if the event is not
    /// about a row.
    pub async fn event_visible_to(&self, user: UserId) -> Result<bool> {
        let (context, about) = (self.context.clone(), self.context.about.clone());
        Db::<P>::new(self.context.clone())
            .tx(move |tx| {
                let db = tx.raw.db;
                if !is_member(db, user)? {
                    return Ok(false);
                }
                let Some(about) = about else { return Ok(true) };
                let (table, key): (String, Vec<String>) = serde_json::from_str(&about).map_err(Error::internal)?;
                let Some(t) = context.host.table(&table) else { return Ok(false) };
                // `?1` is the user, and the parts of the id follow.
                let ids: Vec<_> = t.id_columns().enumerate().map(|(i, c)| format!("r.{c} = ?{}", i + 2)).collect();
                let sql = format!("SELECT 1 FROM {table} r WHERE ?1 = ?1 AND {} AND {}", ids.join(" AND "), t.visible_sql("r"));
                Ok(one(db, &sql, params_from_iter([user.to_string()].into_iter().chain(key)), |_| Ok(()))?.is_some())
            })
            .await
    }

    /// The spaces of a synced row, also of a plugin in `requires` or `optional`. For events, which do not say in which space
    /// something happened: ask for the board of the ticket. Nothing if the row or its table does not exist. This does not
    /// look at who may see the row.
    pub async fn row_spaces<R>(&self, key: &R::Key) -> Result<Vec<SpaceId>>
    where
        R: Synced,
        P: Requires<R::Contract>,
    {
        let id = crate::Key::values(key).into_iter().next();
        if self.context.host.table(&R::info().full_name()).is_none() {
            return Ok(vec![]);
        }
        Db::<P>::new(self.context.clone())
            .tx(move |tx| {
                let t = R::info();
                if !t.spaces {
                    return Err(Error::internal(format!("{} has no `spaces`", t.full_name())));
                }
                let Some(crate::Value::Text(id)) = id else { return Ok(vec![]) };
                let mut q = tx.raw.db.prepare_cached(&format!("SELECT space FROM {} WHERE item = ?1 ORDER BY space", t.space_table())).map_err(Error::internal)?;
                let found = q.query_map([id], |r| r.get::<_, String>(0)).map_err(Error::internal)?;
                found.map(|s| s.map_err(Error::internal)?.parse().map_err(Error::internal)).collect()
            })
            .await
    }

    /// Stops this plugin's worker in this workspace and starts it again, e.g. after a new account was
    /// added. Also starts one that has ended.
    pub fn restart_worker(&self, name: &str)
    where
        P: Has<capability::Workers>,
    {
        self.context.host.restart_worker(self.context.scope.workspace, P::MANIFEST.id, name)
    }
}

impl<P: Plugin> Registrar<P> {
    fn handler<T, E, F, R>(&mut self, kind: JobKind, name: &'static str, minutes: u32, agent: bool, f: F)
    where
        T: DeserializeOwned + Send + 'static,
        E: ContractError,
        F: Fn(Cx<P>, T) -> R + Send + Sync + 'static,
        R: Future<Output = Result<(), E>> + Send + 'static,
    {
        let run = Box::new(move |context: Context, payload: &str| match serde_json::from_str(payload) {
            Err(e) => Err(JobError(format!("it was saved by another version and cannot be read: {e}"))),
            Ok(v) => {
                let work = f(Cx::new(context), v);
                Ok(Box::pin(async move { work.await.map_err(E::into_error) }) as _)
            }
        });
        self.offer.jobs.push(JobHandler { kind, name, minutes, agent, run });
    }

    /// Does a job of the plugin's own contract. The type of the second parameter says which.
    ///
    /// If it fails, it is tried again. **It may run twice**, also after it worked, so doing it again must
    /// do no harm.
    pub fn job<J, E, F, R>(&mut self, f: F)
    where
        P: Has<capability::Queue>,
        J: Job<Contract = P::Contract>,
        E: ContractError,
        F: Fn(Cx<P>, J) -> R + Send + Sync + 'static,
        R: Future<Output = Result<(), E>> + Send + 'static,
    {
        self.handler(JobKind::Job, J::NAME, J::MINUTES, J::AGENT, f)
    }

    /// Reacts to an event of this plugin, of one in `requires`, or of the [`kernel`](crate::kernel). If
    /// it fails, it is tried again like a job, without the other plugins noticing.
    pub fn on<V, E, F, R>(&mut self, f: F)
    where
        P: Has<capability::Bus> + Requires<V::Contract>,
        V: Event,
        E: ContractError,
        F: Fn(Cx<P>, V) -> R + Send + Sync + 'static,
        R: Future<Output = Result<(), E>> + Send + 'static,
    {
        self.handler(JobKind::Event, V::NAME, MINUTES, false, f)
    }

    /// Runs in every workspace again and again, without a user. At least 10 seconds apart, and never
    /// twice at the same time. `name` must stay the same.
    pub fn every<E, F, R>(&mut self, name: &'static str, time: Duration, f: F)
    where
        P: Has<capability::Scheduler>,
        E: ContractError,
        F: Fn(Cx<P>) -> R + Send + Sync + 'static,
        R: Future<Output = Result<(), E>> + Send + 'static,
    {
        self.offer.schedules.push((name, When::Every(time)));
        self.handler(JobKind::Schedule, name, MINUTES, false, move |cx, ()| f(cx))
    }
    /// The same at fixed times, e.g. `0 9 * * MON` for Mondays at 9:00 in the time zone of the server.
    pub fn cron<E, F, R>(&mut self, name: &'static str, times: &'static str, f: F)
    where
        P: Has<capability::Scheduler>,
        E: ContractError,
        F: Fn(Cx<P>) -> R + Send + Sync + 'static,
        R: Future<Output = Result<(), E>> + Send + 'static,
    {
        self.offer.schedules.push((name, When::Cron(times)));
        self.handler(JobKind::Schedule, name, MINUTES, false, move |cx, ()| f(cx))
    }

    /// Runs all the time, once in every workspace and without a user, e.g. to keep a connection open.
    ///
    /// If it fails, it is started again after a pause. If it returns `Ok`, there is nothing to do, and it
    /// starts again with [`Cx::restart_worker`] or with the server.
    pub fn worker<E, F, R>(&mut self, name: &'static str, f: F)
    where
        P: Has<capability::Workers>,
        E: ContractError,
        F: Fn(Cx<P>) -> R + Send + Sync + 'static,
        R: Future<Output = Result<(), E>> + Send + 'static,
    {
        let run = Box::new(move |context| {
            let work = f(Cx::new(context));
            Box::pin(async move { work.await.map_err(E::into_error) }) as _
        });
        self.offer.workers.push(WorkerHandler { name, run });
    }
}
