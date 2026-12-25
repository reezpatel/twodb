//! Everything that tools do at the moment. When the program ends, it is stopped, and the end waits until it is cleaned up: whatever was
//! only dropped would leave its programs behind.
use agent_core::{Output, Tool, ToolCx, ToolInfo};
use async_trait::async_trait;
use serde_json::Value;
use std::{future::Future, sync::Arc};
use tokio_util::{sync::CancellationToken, task::TaskTracker};

#[derive(Clone, Default)]
pub struct Running {
    over: CancellationToken,
    tasks: TaskTracker,
}
impl Running {
    /// Goes on cleaning up in the background if the result is not wanted any more.
    pub async fn run<T, F>(&self, cancel: &CancellationToken, work: impl FnOnce(CancellationToken) -> F) -> T
    where
        T: Send + 'static,
        F: Future<Output = T> + Send + 'static,
    {
        let (own, over) = (cancel.child_token(), self.over.clone());
        let _guard = own.clone().drop_guard();
        let work = work(own.clone());
        let task = self.tasks.spawn(async move {
            tokio::pin!(work);
            tokio::select! {
                done = &mut work => return done,
                _ = over.cancelled() => own.cancel(),
            }
            work.await
        });
        match task.await {
            Ok(done) => done,
            Err(e) if e.is_panic() => std::panic::resume_unwind(e.into_panic()),
            // The runtime ends, so nobody waits for this.
            Err(_) => std::future::pending().await,
        }
    }
    /// Stops all of it and waits.
    pub async fn end(&self) {
        self.over.cancel();
        self.tasks.close();
        self.tasks.wait().await;
    }
    pub fn tool(&self, tool: Arc<dyn Tool>) -> Arc<dyn Tool> {
        Arc::new(One { tool, running: self.clone() })
    }
}

struct One {
    tool: Arc<dyn Tool>,
    running: Running,
}
#[async_trait]
impl Tool for One {
    fn info(&self) -> ToolInfo {
        self.tool.info()
    }
    fn reads_only(&self) -> bool {
        self.tool.reads_only()
    }
    async fn run(&self, mut cx: ToolCx, input: Value) -> Output {
        let (tool, cancel) = (self.tool.clone(), cx.cancel.clone());
        let mut out = self.running.run(&cancel, |own| {
            cx.cancel = own;
            async move { tool.run(cx, input).await }
        }).await;
        if out.failed && self.running.over.is_cancelled() {
            out.text.push_str("\n[The program you work in was ended meanwhile. It was not the user who stopped this.]");
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{sync::atomic::{AtomicBool, Ordering::SeqCst}, time::Duration};

    /// Needs a moment to clean up, also if nobody waits for it.
    fn slow(done: &Arc<AtomicBool>) -> impl FnOnce(CancellationToken) -> std::pin::Pin<Box<dyn Future<Output = ()> + Send>> + use<> {
        let done = done.clone();
        move |cancel| Box::pin(async move {
            cancel.cancelled().await;
            tokio::time::sleep(Duration::from_millis(100)).await;
            done.store(true, SeqCst);
        })
    }
    #[tokio::test]
    async fn the_end_waits_for_cleaning_up() {
        let (r, never) = (Running::default(), CancellationToken::new());
        let (dropped, waited) = (Arc::new(AtomicBool::new(false)), Arc::new(AtomicBool::new(false)));
        assert!(tokio::time::timeout(Duration::from_millis(10), r.run(&never, slow(&dropped))).await.is_err());
        let (other, work) = (r.clone(), slow(&waited));
        let waiting = tokio::spawn(async move { other.run(&CancellationToken::new(), work).await });
        tokio::time::sleep(Duration::from_millis(10)).await;
        r.end().await;
        assert!(dropped.load(SeqCst) && waited.load(SeqCst));
        waiting.await.unwrap();
        assert!(tokio::spawn(async move { r.run(&never, |_| async { panic!("x") }).await }).await.unwrap_err().is_panic());
    }
}
