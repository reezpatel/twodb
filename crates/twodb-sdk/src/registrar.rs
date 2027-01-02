use crate::{
    CallError, Column, ContractError, Cx, Error, Has, Method, MethodInfo, Out, Plugin, Request, Row, SearchColumn, SearchInfo, SearchText,
    ServerOnly, SqlFunction, StreamMethod, capability,
    db::{Change, Tx},
    runtime::{Check, Failure, Handler, Offer, open},
};
use serde_json::{Map, Value};
use std::{future::Future, marker::PhantomData, sync::Arc};

/// Collects what a plugin offers.
pub struct Registrar<P> {
    pub(crate) offer: Offer,
    plugin: PhantomData<P>,
}

impl<P: Plugin> Registrar<P> {
    #[doc(hidden)]
    pub fn collect() -> Offer {
        let mut r = Registrar { offer: Offer::default(), plugin: PhantomData::<P> };
        P::register(&mut r);
        r.offer
    }

    /// Answers a method of the plugin's own contract. The type of the second parameter says which.
    pub fn method<M, F, R>(&mut self, f: F)
    where
        M: Method<Contract = P::Contract>,
        F: Fn(Cx<P>, M) -> R + Send + Sync + 'static,
        R: Future<Output = Result<M::Output, M::Error>> + Send + 'static,
    {
        self.offer.handlers.push(Handler {
            info: MethodInfo::of::<M>(),
            run: Box::new(move |context, request| {
                let reply = f(Cx::new(context), open(request));
                Box::pin(async move {
                    match reply.await {
                        Ok(v) => Ok(Box::new(v) as _),
                        Err(e) => Err(Failure::Method(Box::new(e))),
                    }
                })
            }),
            request_from_json: |v| Ok(Box::new(read::<M>(v)?)),
            reply_to_json: |b| serde_json::to_value(open::<M::Output>(b)).map_err(Error::internal),
            error: |b| open::<M::Error>(b).into_error(),
        });
    }

    /// Answers a method with `stream`. It puts its pieces in `out` and returns when there are no more.
    pub fn stream<M, F, R>(&mut self, f: F)
    where
        M: StreamMethod<Contract = P::Contract>,
        F: Fn(Cx<P>, M, Out<M::Item>) -> R + Send + Sync + 'static,
        R: Future<Output = Result<(), M::Error>> + Send + 'static,
    {
        self.offer.handlers.push(Handler {
            info: MethodInfo::of::<M>(),
            run: Box::new(move |mut context, request| {
                let Some(out) = context.out.take() else {
                    return Box::pin(async { Err(Failure::Other(Error::internal("a method with `stream` was called like another one"))) });
                };
                let done = f(Cx::new(context), open(request), Out::new(out));
                Box::pin(async move {
                    match done.await {
                        Ok(()) => Ok(Box::new(()) as _),
                        Err(e) => Err(Failure::Method(Box::new(e))),
                    }
                })
            }),
            request_from_json: |v| Ok(Box::new(read::<M>(v)?)),
            reply_to_json: |b| serde_json::to_value(open::<M::Item>(b)).map_err(Error::internal),
            error: |b| open::<M::Error>(b).into_error(),
        });
    }
}

impl<P: Plugin + Has<capability::Db>> Registrar<P> {
    /// Adds a table that stays on the server. Synced tables come from the contract by themselves.
    pub fn table<R: ServerOnly<Contract = P::Contract>>(&mut self) {
        self.offer.tables.push(R::info());
    }

    /// Makes a table searchable with `R::query().search("words")`. Name the columns to look into, also of other
    /// tables whose rows have the same ids:
    ///
    /// `r.search::<MessageRow>().text(MessageRow::SUBJECT).text(BodyRow::TEXT);`
    ///
    /// It follows every change, also those of apps that were offline. Changing the columns makes it anew for all
    /// rows when a workspace is opened.
    pub fn search<R: Row<Contract = P::Contract>>(&mut self) -> Search<'_, R> {
        self.offer.searches.push(SearchInfo { table: R::info(), columns: vec![] });
        Search { info: self.offer.searches.last_mut().expect("just added"), row: PhantomData }
    }

    /// A function for SQL that the plugin builds itself, and for that of users:
    ///
    /// `r.sql_function("example_key", 1, |v| Ok(..))`
    ///
    /// The name starts with the id of the plugin. `f` gets `args` values. It must only calculate, and always give the same for the
    /// same values. An error or a crash in it ends the statement with an error.
    pub fn sql_function(
        &mut self,
        name: &'static str,
        args: usize,
        f: impl Fn(&[crate::Value]) -> Result<crate::Value, Error> + Send + Sync + 'static,
    ) {
        self.offer.functions.push(SqlFunction { plugin: P::MANIFEST.id, name, args, run: Arc::new(f) });
    }

    /// Refuses changes that the table's `visible` allows. Runs after each change that is made for a
    /// user, in the same transaction: by a method, and by an app that was offline. It must only read.
    pub fn check<R, E>(&mut self, f: impl Fn(&Tx<P>, &Change<R>) -> Result<(), E> + Send + Sync + 'static)
    where
        R: Row<Contract = P::Contract>,
        E: ContractError,
    {
        self.offer.checks.push(follow(f));
    }

    /// Does more in the transaction of a change that was made for a user and is allowed, e.g. gives a
    /// new row its number, or starts a job. An error undoes the change.
    ///
    /// It may write to all rows of the plugin. What it writes is not checked and does not call this again.
    pub fn on_change<R, E>(&mut self, f: impl Fn(&Tx<P>, &Change<R>) -> Result<(), E> + Send + Sync + 'static)
    where
        R: Row<Contract = P::Contract>,
        E: ContractError,
    {
        self.offer.changes.push(follow(f));
    }

    /// Apps with an older version of the contract than this cannot sync the plugin's tables until they
    /// are updated. They keep their data and unsent edits. Needed before something old is removed.
    pub fn minimum_app(&mut self, version: &'static str) {
        self.offer.minimum_app = Some(version);
    }

    /// SQL that changes a table that stays on the server. New tables and columns need none. It runs
    /// once per workspace, in the order of registration. Never change or remove one.
    pub fn migration(&mut self, sql: &'static str) {
        self.offer.migrations.push(sql);
    }

    /// Declares a stored sync table deliberately removed by this plugin's migration. The table's
    /// stable sync id stays reserved; no table or trigger is created for it again.
    pub fn retired_table(&mut self, name: &'static str) {
        self.offer.retired.push(name);
    }

    /// Deliberately widens one synced table from its exact old owner-only kind to the workspace.
    /// The contract must retain the same id columns and now use `visible = "workspace"`. Existing
    /// rows are replayed and current devices reload the table without losing their unsent edits.
    pub fn share_table(&mut self, name: &'static str, old: &'static str) {
        self.offer.shared.push((name, old));
    }

    /// Schema invariants for server-only tables, run on both fresh and existing workspaces.
    /// Keep this idempotent (`CREATE UNIQUE INDEX IF NOT EXISTS`, triggers, etc.). A migration
    /// must make existing data valid before a later schema version adds the invariant.
    pub fn schema(&mut self, sql: &'static str) {
        self.offer.schema.push(sql);
    }
}

/// See [`Registrar::search`].
pub struct Search<'a, R> {
    info: &'a mut SearchInfo,
    row: PhantomData<fn() -> R>,
}
impl<R: Row> Search<'_, R> {
    /// A column of `R`, or of another table with the same id and the same `visible`. A child with the id of `R`
    /// as its only id works too. In a `Json` column, only the texts count.
    pub fn text<O, T>(self, column: Column<O, T>) -> Self
    where
        O: Row<Contract = R::Contract, Key = R::Key>,
        T: SearchText,
    {
        self.info.columns.push(SearchColumn { table: O::info(), name: column.name(), json: T::JSON });
        self
    }
}

fn follow<P: Plugin, R: Row, E: ContractError>(f: impl Fn(&Tx<P>, &Change<R>) -> Result<(), E> + Send + Sync + 'static) -> (String, Check) {
    let read = |v: Option<Vec<_>>| v.map(R::from_values).transpose();
    let check: Check = Box::new(move |tx, old, new| {
        let change = Change { old: read(old)?, new: read(new)? };
        f(&Tx::new(tx), &change).map_err(E::into_error)
    });
    (R::info().full_name(), check)
}

/// A request without fields may be sent as `{}`, `null` or not at all.
pub(crate) fn read<M: Request>(v: Value) -> Result<M, Error> {
    let other = match &v {
        Value::Null => Some(Value::Object(Map::new())),
        Value::Object(o) if o.is_empty() => Some(Value::Null),
        _ => None,
    };
    M::deserialize(v)
        .or_else(|e| other.and_then(|v| M::deserialize(v).ok()).ok_or(e))
        .map_err(|e| Error::new("invalid_params", e.to_string()))
}

impl<E> From<Failure> for CallError<E>
where
    E: ContractError,
{
    fn from(f: Failure) -> Self {
        match f {
            Failure::Method(e) => CallError::Method(open(e)),
            Failure::Other(e) => CallError::Other(e),
        }
    }
}
