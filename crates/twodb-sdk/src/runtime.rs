//! The connection between plugins and the kernel. Plugins do not use this.
use crate::{Error, MethodInfo, Principal, Scope};
use futures_util::future::BoxFuture;
use serde_json::Value;
use std::{any::Any, sync::Arc};

/// A request, reply or error whose type only the two plugins know. Calls between plugins are not
/// turned into JSON.
pub type Boxed = Box<dyn Any + Send>;

pub enum Failure {
    /// The method's own error type.
    Method(Boxed),
    Other(Error),
}

/// Implemented by the kernel.
pub trait Host: Send + Sync {
    fn call(&self, method: &'static str, request: Boxed, context: Context) -> BoxFuture<'static, Result<Boxed, Failure>>;
}

#[derive(Clone)]
pub struct Context {
    pub host: Arc<dyn Host>,
    pub caller: Principal,
    pub scope: Scope,
    /// How many calls led to this one.
    pub depth: u32,
}

/// A method with its types hidden, so the kernel can keep all of them in one list.
pub struct Handler {
    pub info: MethodInfo,
    pub run: Box<dyn Fn(Context, Boxed) -> BoxFuture<'static, Result<Boxed, Failure>> + Send + Sync>,
    pub request_from_json: fn(Value) -> Result<Boxed, Error>,
    pub reply_to_json: fn(Boxed) -> Result<Value, Error>,
    pub error: fn(Boxed) -> Error,
}

/// The kernel only connects a request with the handler of the same method, so the types match.
pub fn open<T: 'static>(b: Boxed) -> T {
    *b.downcast().expect("two methods have the same name")
}
