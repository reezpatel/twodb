use crate::{
    CallError, ContractError, Cx, Error, Method, MethodInfo, Plugin,
    runtime::{Failure, Handler, open},
};
use serde_json::{Map, Value};
use std::{future::Future, marker::PhantomData};

/// Collects what a plugin offers.
pub struct Registrar<P> {
    handlers: Vec<Handler>,
    plugin: PhantomData<P>,
}

impl<P: Plugin> Registrar<P> {
    #[doc(hidden)]
    pub fn collect() -> Vec<Handler> {
        let mut r = Registrar { handlers: vec![], plugin: PhantomData::<P> };
        P::register(&mut r);
        r.handlers
    }

    /// Answers a method of the plugin's own contract. The type of the second parameter says which.
    pub fn method<M, F, R>(&mut self, f: F)
    where
        M: Method<Contract = P::Contract>,
        F: Fn(Cx<P>, M) -> R + Send + Sync + 'static,
        R: Future<Output = Result<M::Output, M::Error>> + Send + 'static,
    {
        self.handlers.push(Handler {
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
}

/// A request without fields may be sent as `{}`, `null` or not at all.
fn read<M: Method>(v: Value) -> Result<M, Error> {
    let other = match &v {
        Value::Null => Some(Value::Object(Map::new())),
        Value::Object(o) if o.is_empty() => Some(Value::Null),
        _ => None,
    };
    M::deserialize(v).or_else(|e| other.and_then(|v| M::deserialize(v).ok()).ok_or(e)).map_err(|e| Error::new("invalid_params", e.to_string()))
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
