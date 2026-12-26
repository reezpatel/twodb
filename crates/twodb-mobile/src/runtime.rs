//! All work runs here, never on the thread of the caller. A panic in it becomes an error.
use crate::Result;
use std::{future::Future, sync::{Once, OnceLock}, task::Poll, time::Duration};
use tokio::runtime::{Builder, Runtime};
use tracing::{Event, Level, Metadata, Subscriber, field::{Field, Visit}, span};
use twodb_contract::Error;

/// A thread that has called Kotlin belongs to Java from then on, and Android ends the whole app if such a thread ends. So none
/// ever does. They sleep and cost nothing.
const FOREVER: Duration = Duration::from_secs(100 * 365 * 24 * 3600);
const MOST: usize = 16;

/// Lets go once. Whoever waits is told on the thread that asks.
///
/// On Android, only threads of Java find the classes of the app; those of Rust find them if somebody has looked them up before.
/// UniFFI looks them up when they are used first, so this must be the first thing that Kotlin waits for.
pub(crate) async fn look_up_classes() {
    let mut told = false;
    std::future::poll_fn(|cx| {
        if told { return Poll::Ready(()) }
        told = true;
        cx.waker().wake_by_ref();
        Poll::Pending
    })
    .await
}
/// One for the process: it lives as long as the app. Without work, its threads sleep.
fn runtime() -> &'static Runtime {
    static ONE: OnceLock<Runtime> = OnceLock::new();
    ONE.get_or_init(|| {
        // Two are enough for the network. Reading and writing has threads of its own.
        let mut b = Builder::new_multi_thread();
        b.worker_threads(2).max_blocking_threads(MOST).thread_keep_alive(FOREVER).thread_name("twodb").enable_all();
        b.build().unwrap_or_else(|e| {
            // A phone without room for two more threads. One that belongs to nobody still answers.
            tracing::error!("no threads: {e}");
            Builder::new_multi_thread().worker_threads(1).thread_keep_alive(FOREVER).enable_all().build().expect("the system gives no thread at all")
        })
    })
}
fn broken(e: tokio::task::JoinError) -> crate::PhoneError {
    Error::internal(if e.is_panic() { "a panic in the Rust part".to_string() } else { e.to_string() }).into()
}
/// It ends when nobody waits for it any more.
struct Task<T>(tokio::task::JoinHandle<T>);
impl<T> Drop for Task<T> {
    fn drop(&mut self) {
        self.0.abort();
    }
}
/// Stops when Kotlin does not wait any more, such as for the next piece of a stream.
pub(crate) async fn run<T: Send + 'static>(work: impl Future<Output = Result<T>> + Send + 'static) -> Result<T> {
    (&mut Task(runtime().spawn(work)).0).await.unwrap_or_else(|e| Err(broken(e)))
}
/// Goes on to the end also if Kotlin does not wait any more, such as for something that must not be done halfway.
pub(crate) async fn finish<T: Send + 'static>(work: impl Future<Output = Result<T>> + Send + 'static) -> Result<T> {
    runtime().spawn(work).await.unwrap_or_else(|e| Err(broken(e)))
}
pub(crate) async fn blocking<T: Send + 'static>(work: impl FnOnce() -> Result<T> + Send + 'static) -> Result<T> {
    runtime().spawn_blocking(work).await.unwrap_or_else(|e| Err(broken(e)))
}
/// For the few things that take no time and need the runtime.
pub(crate) fn inside<T>(work: impl FnOnce() -> T) -> T {
    let _in = runtime().enter();
    work()
}

#[cfg(target_os = "android")]
fn write(level: Level, text: &str) {
    use std::ffi::{CString, c_char, c_int};
    #[link(name = "log")]
    unsafe extern "C" {
        fn __android_log_write(priority: c_int, tag: *const c_char, text: *const c_char) -> c_int;
    }
    let priority = match level { Level::ERROR => 6, Level::WARN => 5, Level::INFO => 4, _ => 3 };
    if let Ok(text) = CString::new(text.replace('\0', " ")) {
        // Both texts live until it returns.
        unsafe { __android_log_write(priority, c"twodb".as_ptr(), text.as_ptr()) };
    }
}
#[cfg(not(target_os = "android"))]
fn write(level: Level, text: &str) {
    eprintln!("{level} {text}");
}
struct Log(Level);
struct Line(String);
impl Visit for Line {
    fn record_debug(&mut self, field: &Field, value: &dyn std::fmt::Debug) {
        let name = if field.name() == "message" { String::new() } else { format!(" {}=", field.name()) };
        self.0 += &format!("{name}{value:?}");
    }
}
impl Subscriber for Log {
    fn enabled(&self, m: &Metadata<'_>) -> bool {
        m.is_event() && *m.level() <= self.0
    }
    fn new_span(&self, _: &span::Attributes<'_>) -> span::Id {
        span::Id::from_u64(1)
    }
    fn record(&self, _: &span::Id, _: &span::Record<'_>) {}
    fn record_follows_from(&self, _: &span::Id, _: &span::Id) {}
    fn event(&self, e: &Event<'_>) {
        let mut line = Line(String::new());
        e.record(&mut line);
        write(*e.metadata().level(), &line.0);
    }
    fn enter(&self, _: &span::Id) {}
    fn exit(&self, _: &span::Id) {}
}

/// Warnings and errors go to the log of the phone, and with `details` everything. No contents of messages are in it. Once at the start of the
/// app; more often does nothing.
#[uniffi::export]
pub fn init_log(details: bool) {
    static ONCE: Once = Once::new();
    ONCE.call_once(|| {
        let _ = tracing::subscriber::set_global_default(Log(if details { Level::DEBUG } else { Level::WARN }));
        // Otherwise it goes to a place that nobody sees on a phone.
        std::panic::set_hook(Box::new(|p| write(Level::ERROR, &format!("panic: {p}"))));
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn a_panic_is_an_error() {
        let code = |r: Result<()>| match r { Err(crate::PhoneError::Failed { code, detail, .. }) => (code, detail.unwrap_or_default()), Ok(()) => panic!("it worked") };
        let wanted = ("internal".to_string(), "a panic in the Rust part".to_string());
        assert_eq!(code(run(async { panic!("one") }).await), wanted);
        assert_eq!(code(finish(async { panic!("two") }).await), wanted);
        assert_eq!(code(blocking(|| panic!("three")).await), wanted);
    }
    /// A thread that ends takes the app with it on Android.
    #[tokio::test]
    async fn threads_stay() {
        let ended = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        struct AtEnd(std::sync::Arc<std::sync::atomic::AtomicBool>);
        impl Drop for AtEnd { fn drop(&mut self) { self.0.store(true, std::sync::atomic::Ordering::SeqCst) } }
        thread_local! { static HERE: std::cell::RefCell<Option<AtEnd>> = const { std::cell::RefCell::new(None) } }
        let e = ended.clone();
        blocking(move || { HERE.with(|h| *h.borrow_mut() = Some(AtEnd(e))); Ok(()) }).await.unwrap();
        // Tokio would end it after 10 seconds.
        tokio::time::sleep(Duration::from_secs(11)).await;
        assert!(!ended.load(std::sync::atomic::Ordering::SeqCst));
    }
    #[test]
    fn classes_are_looked_up_on_the_thread_that_asks() {
        use std::{pin::pin, sync::{Arc, Mutex}, task::{Context, Wake}, thread::{ThreadId, current}};
        struct Told(Mutex<Vec<ThreadId>>);
        impl Wake for Told { fn wake(self: Arc<Self>) { self.0.lock().unwrap().push(current().id()) } }
        let told = Arc::new(Told(Mutex::default()));
        let waker = told.clone().into();
        let (mut work, mut cx) = (pin!(look_up_classes()), Context::from_waker(&waker));
        assert!(work.as_mut().poll(&mut cx).is_pending());
        assert_eq!(*told.0.lock().unwrap(), [current().id()]);
        assert!(work.as_mut().poll(&mut cx).is_ready());
    }
    #[tokio::test]
    async fn what_nobody_waits_for() {
        use std::sync::{Arc, atomic::{AtomicBool, Ordering::SeqCst}};
        let done = [Arc::new(AtomicBool::new(false)), Arc::new(AtomicBool::new(false))];
        let work = |d: &Arc<AtomicBool>| { let d = d.clone(); async move { tokio::time::sleep(Duration::from_millis(100)).await; d.store(true, SeqCst); Ok(()) } };
        let soon = Duration::from_millis(20);
        assert!(tokio::time::timeout(soon, run(work(&done[0]))).await.is_err());
        assert!(tokio::time::timeout(soon, finish(work(&done[1]))).await.is_err());
        tokio::time::sleep(Duration::from_millis(200)).await;
        assert_eq!(done.map(|d| d.load(SeqCst)), [false, true]);
    }
}
