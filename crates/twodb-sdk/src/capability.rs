//! One type per capability of the manifest. `plugin!` implements [`Has`](crate::Has) for those
//! that are declared. The list with their names is in `twodb-macros/src/manifest.rs`.
macro_rules! capabilities {
    ($($name:ident)*) => { $(#[derive(Debug)] pub struct $name;)* };
}
capabilities! {
    ActAsAgent ActAsUser
    Blob BlobBucket Bus Db DbDdl Domains FsMount FsWorkdir HttpApi HttpBrowser HttpFetch HttpInbound HttpPublic
    Kv KvEncrypted KvServer NetConnect Push Queue Realtime Rtc SandboxWorker Scheduler Workers
}
