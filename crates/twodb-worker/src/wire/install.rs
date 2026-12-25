//! Gets code-server the first time somebody opens the editor. Only this version, as its checksums are written here; it lies in the data
//! folder of the worker, so nothing on the machine changes.
use futures_util::StreamExt;
use sha2::{Digest, Sha256};
use std::{
    fs, io,
    path::{Path, PathBuf},
    sync::Arc,
    time::Duration,
};
use tokio::{io::AsyncWriteExt, sync::watch, time::Instant};
use tokio_util::sync::CancellationToken;

/// To change it, take the checksums from `https://api.github.com/repos/coder/code-server/releases/latest`.
const VERSION: &str = "4.151.0";
/// So long the same error is told, so that every app that waits hears of it. Then it is tried again.
const TOLD: Duration = Duration::from_secs(3);

struct Package {
    /// Also the only folder that is in it.
    name: String,
    address: String,
    sha256: String,
    size: u64,
}
fn package() -> Option<Package> {
    let (system, sha256, size) = match (std::env::consts::OS, std::env::consts::ARCH) {
        ("linux", "x86_64") => ("linux-amd64", "91df6a8166151ff511b353a9e6b55eb07ac510c72f22d1ec2b6283e97a3bdd1a", 223_948_752),
        ("linux", "aarch64") => ("linux-arm64", "c63a93feaf4f902ca3af7a0ce784777d0a0abbcfcf29376a722406696b75b4ef", 224_300_164),
        ("macos", "x86_64") => ("macos-amd64", "91fd50e7cc3671f37975b97d4ae47fd91d8e5a4a65fcc4a8c6b15dfa6b8457f8", 230_105_176),
        ("macos", "aarch64") => ("macos-arm64", "8c52d4e66586bd2ba4c5d29ebd013d9a6a6f0e66f4d7ce65f56c9d09aa78cdc5", 215_624_849),
        _ => return None,
    };
    let name = format!("code-server-{VERSION}-{system}");
    Some(Package { address: format!("https://github.com/coder/code-server/releases/download/v{VERSION}/{name}.tar.gz"), name, sha256: sha256.into(), size })
}

#[derive(Clone)]
enum State {
    Nothing,
    /// So many bytes are here.
    Getting(u64),
    Failed(Instant, String),
}
#[derive(Clone)]
pub(super) struct Install(Arc<Inner>);
struct Inner {
    folder: PathBuf,
    package: Option<Package>,
    now: watch::Sender<State>,
}

impl Install {
    pub fn new(folder: PathBuf) -> Self {
        Self::of(folder, package())
    }
    fn of(folder: PathBuf, package: Option<Package>) -> Self {
        Install(Arc::new(Inner { folder, package, now: watch::Sender::new(State::Nothing) }))
    }
    /// If it is there.
    pub fn program(&self) -> Option<PathBuf> {
        let p = self.0.folder.join(&self.0.package.as_ref()?.name).join("bin/code-server");
        p.is_file().then_some(p)
    }
    /// Begins, unless it goes on already or has just failed. How many bytes are here, and how many there are. `None`: it is there.
    pub fn go_on(&self, stop: &CancellationToken) -> Result<Option<(u64, u64)>, String> {
        let Some(p) = &self.0.package else {
            return Err("There is no code-server for this kind of machine. If you have built one, write its place into the settings of the worker as `editor`.".into());
        };
        let mut failed = None;
        let mut got = 0;
        let begins = self.0.now.send_if_modified(|now| {
            match now {
                State::Getting(n) => got = *n,
                State::Failed(at, why) if at.elapsed() < TOLD => failed = Some(why.clone()),
                // Looked at only here, so that nobody begins when it has just been finished.
                _ if self.program().is_some() => got = u64::MAX,
                _ => {
                    *now = State::Getting(0);
                    return true;
                }
            }
            false
        });
        if let Some(why) = failed {
            return Err(why);
        }
        if begins {
            let (me, stop) = (self.clone(), stop.clone());
            tokio::spawn(async move {
                let done = tokio::select! {
                    r = me.get() => r,
                    _ = stop.cancelled() => Err("The worker is ending.".into()),
                };
                me.0.now.send_replace(match done {
                    Ok(()) => State::Nothing,
                    Err(why) => {
                        tracing::warn!("The editor is not installed: {why}");
                        State::Failed(Instant::now(), why)
                    }
                });
            });
        }
        Ok((got != u64::MAX).then_some((got, p.size)))
    }
    /// Returns when it is there.
    pub async fn wait(&self, stop: &CancellationToken) -> Result<PathBuf, String> {
        let mut now = self.0.now.subscribe();
        while self.go_on(stop)?.is_some() {
            let _ = now.wait_for(|s| !matches!(s, State::Getting(_))).await;
        }
        self.program().ok_or_else(|| "The editor is not there any more.".into())
    }
    async fn get(&self) -> Result<(), String> {
        let i = &self.0;
        let p = i.package.as_ref().ok_or("There is none for this machine.")?;
        let cannot = |e: io::Error| format!("The editor (code-server) cannot be saved: {e}.");
        // What is left of an earlier try or version. The editor does not run now.
        match fs::remove_dir_all(&i.folder) {
            Err(e) if e.kind() != io::ErrorKind::NotFound => return Err(cannot(e)),
            _ => fs::create_dir_all(&i.folder).map_err(cannot)?,
        }
        tracing::info!("Gets the editor from {}", p.address);
        let (file, new) = (i.folder.join("package"), i.folder.join("new"));
        self.download(p, &file).await?;
        let from = fs::File::open(&file).map_err(cannot)?;
        let to = new.clone();
        let unpack = move || tar::Archive::new(flate2::read::GzDecoder::new(io::BufReader::new(from))).unpack(to);
        tokio::task::spawn_blocking(unpack).await.map_err(|e| e.to_string())?.map_err(cannot)?;
        // Only now it has its name, so it is never there in parts.
        fs::rename(new.join(&p.name), i.folder.join(&p.name)).map_err(cannot)?;
        let _ = fs::remove_file(&file);
        let _ = fs::remove_dir(&new);
        Ok(())
    }
    async fn download(&self, p: &Package, file: &Path) -> Result<(), String> {
        let lost = |e: reqwest::Error| {
            // The first text says only that it failed.
            let mut why: &dyn std::error::Error = &e;
            while let Some(w) = why.source() {
                why = w;
            }
            format!("The editor (code-server) cannot be downloaded: {why}.")
        };
        let cannot = |e: io::Error| format!("The editor (code-server) cannot be saved: {e}.");
        let http = reqwest::Client::builder().connect_timeout(Duration::from_secs(20)).read_timeout(Duration::from_secs(60)).build().map_err(lost)?;
        let mut pieces = http.get(&p.address).send().await.and_then(|r| r.error_for_status()).map_err(lost)?.bytes_stream();
        let mut to = tokio::fs::File::create(file).await.map_err(cannot)?;
        let (mut hash, mut got) = (Sha256::new(), 0);
        while let Some(piece) = pieces.next().await {
            let piece = piece.map_err(lost)?;
            got += piece.len() as u64;
            if got > p.size {
                break;
            }
            hash.update(&piece);
            to.write_all(&piece).await.map_err(cannot)?;
            self.0.now.send_replace(State::Getting(got));
        }
        to.flush().await.map_err(cannot)?;
        let hash: String = hash.finalize().iter().map(|b| format!("{b:02x}")).collect();
        if got != p.size || hash != p.sha256 {
            return Err("The editor (code-server) that was downloaded is not the right one, so it is not used. Try it again.".into());
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering::SeqCst};

    fn packed(name: &str) -> Vec<u8> {
        let mut t = tar::Builder::new(flate2::write::GzEncoder::new(vec![], flate2::Compression::fast()));
        let mut h = tar::Header::new_gnu();
        let text = b"#!/bin/sh\necho runs\n";
        h.set_size(text.len() as u64);
        h.set_mode(0o755);
        t.append_data(&mut h, format!("{name}/bin/code-server"), &text[..]).unwrap();
        t.into_inner().unwrap().finish().unwrap()
    }
    /// Gives the replies one after the other, the last one again and again.
    async fn site(replies: Vec<(u16, Vec<u8>)>) -> (String, Arc<AtomicUsize>) {
        let count = Arc::new(AtomicUsize::new(0));
        let n = count.clone();
        let app = axum::Router::new().fallback(async move || {
            let (status, body) = replies[n.fetch_add(1, SeqCst).min(replies.len() - 1)].clone();
            (axum::http::StatusCode::from_u16(status).unwrap(), body)
        });
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = format!("http://{}/x.tar.gz", l.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(l, app).await });
        (address, count)
    }
    fn install(folder: &Path, address: String, right: &[u8]) -> Install {
        let sha256 = Sha256::digest(right).iter().map(|b| format!("{b:02x}")).collect();
        Install::of(folder.join("program"), Some(Package { name: "cs-2".into(), address, sha256, size: right.len() as u64 }))
    }

    #[tokio::test]
    async fn once_for_all_who_wait() {
        let (dir, right, stop) = (tempfile::tempdir().unwrap(), packed("cs-2"), CancellationToken::new());
        let (address, count) = site(vec![(200, right.clone())]).await;
        // An older version, and a try that was broken off.
        fs::create_dir_all(dir.path().join("program/cs-1/bin")).unwrap();
        fs::create_dir_all(dir.path().join("program/new/cs-2/bin")).unwrap();
        let i = install(dir.path(), address, &right);
        assert_eq!(i.go_on(&stop).unwrap(), Some((0, right.len() as u64)));
        let (a, b) = tokio::join!(i.wait(&stop), i.wait(&stop));
        assert_eq!((a.clone(), count.load(SeqCst)), (b, 1));
        let out = std::process::Command::new(a.unwrap()).output().unwrap();
        assert_eq!(out.stdout, b"runs\n");
        assert_eq!(i.go_on(&stop).unwrap(), None);
        let names: Vec<_> = fs::read_dir(dir.path().join("program")).unwrap().map(|f| f.unwrap().file_name()).collect();
        assert_eq!(names, ["cs-2"]);
        // After a restart too.
        assert!(install(dir.path(), "http://127.0.0.1:1".into(), &right).wait(&stop).await.is_ok());
        assert_eq!(count.load(SeqCst), 1);
    }

    #[tokio::test]
    async fn only_the_right_one() {
        let (dir, right, stop) = (tempfile::tempdir().unwrap(), packed("cs-2"), CancellationToken::new());
        let mut other = right.clone();
        *other.last_mut().unwrap() ^= 1;
        let longer = [&right[..], b"x"].concat();
        for (reply, why) in [((200, other), "not the right one"), ((200, right[..99].to_vec()), "not the right one"), ((200, longer), "not the right one"), ((404, vec![]), "cannot be downloaded")] {
            let (address, _) = site(vec![reply]).await;
            let i = install(dir.path(), address, &right);
            let e = i.wait(&stop).await.unwrap_err();
            assert!(e.contains(why), "{e}");
            assert!(i.program().is_none() && !dir.path().join("program/new").exists());
        }
    }

    #[tokio::test]
    async fn it_can_be_tried_again() {
        let (dir, right, stop) = (tempfile::tempdir().unwrap(), packed("cs-2"), CancellationToken::new());
        let (address, count) = site(vec![(500, vec![]), (200, right.clone())]).await;
        let i = install(dir.path(), address, &right);
        assert!(i.wait(&stop).await.is_err());
        // Everybody who waits hears of it.
        assert!(i.go_on(&stop).is_err() && i.go_on(&stop).is_err());
        assert_eq!(count.load(SeqCst), 1);
        tokio::time::sleep(TOLD).await;
        i.wait(&stop).await.unwrap();
    }

    #[tokio::test]
    async fn the_worker_does_not_wait_for_it() {
        let (dir, stop) = (tempfile::tempdir().unwrap(), CancellationToken::new());
        let silent = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let i = install(dir.path(), format!("http://{}/", silent.local_addr().unwrap()), b"x");
        i.go_on(&stop).unwrap();
        stop.cancel();
        let e = tokio::time::timeout(Duration::from_secs(5), i.wait(&stop)).await.unwrap().unwrap_err();
        assert_eq!(e, "The worker is ending.");
    }
}
