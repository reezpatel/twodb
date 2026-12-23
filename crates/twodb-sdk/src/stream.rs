//! Methods that give back many pieces.
use crate::{CallError, Error, Result, StreamMethod, runtime::{Boxed, Failure, open}};
use futures_util::future::BoxFuture;
use std::marker::PhantomData;
use tokio::sync::mpsc;

/// So many pieces wait for a slow caller. Then the method waits.
pub(crate) const WAITING: usize = 8;

/// Where a method with `stream` puts its pieces.
pub struct Out<T> {
    to: mpsc::Sender<Boxed>,
    piece: PhantomData<fn(T)>,
}
impl<T: Send + 'static> Out<T> {
    pub(crate) fn new(to: mpsc::Sender<Boxed>) -> Self {
        Out { to, piece: PhantomData }
    }
    /// Waits if the caller is slow.
    pub async fn send(&mut self, piece: T) -> Result<()> {
        self.to.send(Box::new(piece)).await.map_err(|_| Error::new("stream.closed", "Nobody is listening any more."))
    }
}

/// The pieces of a method, see [`Cx::stream`](crate::Cx::stream). The method only runs while somebody
/// waits in `next`, and stops when this is dropped.
pub struct Pieces<M: StreamMethod> {
    work: Option<BoxFuture<'static, Result<Boxed, Failure>>>,
    from: mpsc::Receiver<Boxed>,
    error: Option<Failure>,
    method: PhantomData<fn(M)>,
}
impl<M: StreamMethod> Pieces<M> {
    #[doc(hidden)]
    pub fn new(start: impl FnOnce(mpsc::Sender<Boxed>) -> BoxFuture<'static, Result<Boxed, Failure>>) -> Self {
        let (to, from) = mpsc::channel(WAITING);
        Pieces { work: Some(start(to)), from, error: None, method: PhantomData }
    }

    /// The next piece, or `None` at the end. An error is always the last one.
    pub async fn next(&mut self) -> Option<Result<M::Item, CallError<M::Error>>> {
        while let Some(work) = &mut self.work {
            tokio::select! {
                biased;
                Some(piece) = self.from.recv() => return Some(Ok(open(piece))),
                done = work => {
                    self.error = done.err();
                    self.work = None;
                }
            }
        }
        match self.from.try_recv() {
            Ok(piece) => Some(Ok(open(piece))),
            Err(_) => self.error.take().map(|e| Err(e.into())),
        }
    }
    /// All of them together.
    pub async fn collect(mut self) -> Result<Vec<M::Item>, CallError<M::Error>> {
        let mut all = vec![];
        while let Some(piece) = self.next().await {
            all.push(piece?);
        }
        Ok(all)
    }
}
