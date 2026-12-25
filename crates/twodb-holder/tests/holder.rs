//! The real program with real programs in it. Everything a test starts is gone afterwards, see `World::drop`.
use std::{
    fs,
    os::unix::fs::PermissionsExt,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    time::{Duration, Instant},
};
use tempfile::TempDir;
use tokio::time::{sleep, timeout};
use twodb_holder::{Holder, Piece, Problem, Run, Size, Start, State, Watching};

struct World {
    data: TempDir,
    holder: Holder,
}
impl World {
    fn new() -> Self {
        let data = tempfile::tempdir().unwrap();
        let holder = Holder::new(data.path().join("holder"), program());
        World { data, holder }
    }
    fn again(&self) -> Holder {
        Holder::new(self.data.path().join("holder"), program())
    }
    async fn job(&self, id: &str, command: &str) -> Run {
        self.holder.start(self.sh(id, command)).await.unwrap()
    }
    fn sh(&self, id: &str, command: &str) -> Start {
        Start {
            id: id.into(),
            folder: self.data.path().to_str().unwrap().into(),
            program: ["sh", "-c", command].map(String::from).into(),
            env: env(),
            title: "A title".into(),
            command: command.into(),
            session: Some("s1".into()),
            terminal: None,
        }
    }
    async fn state(&self, id: &str) -> State {
        self.holder.list().await.unwrap().into_iter().find(|r| r.id == id).unwrap().state
    }
    /// Everything until the end.
    async fn output(&self, id: &str) -> (String, State) {
        let mut w = self.holder.watch(id, 0).await.unwrap();
        let (mut out, mut state) = (vec![], None);
        while let Some(p) = next(&mut w).await {
            match p {
                Piece::Output { at, data } => {
                    assert_eq!(at, out.len() as u64);
                    out.extend(data);
                }
                Piece::Over { state: s } => state = Some(s),
                Piece::Size(_) => {}
            }
        }
        (String::from_utf8(out).unwrap(), state.unwrap())
    }
    fn file(&self, name: &str) -> PathBuf {
        self.data.path().join(name)
    }
}
impl Drop for World {
    fn drop(&mut self) {
        // All that has our folder as its own, or in its arguments. Nothing else can have it.
        let ours = self.data.path().to_str().unwrap().to_owned();
        for _ in 0..3 {
            for p in processes(&ours) {
                let _ = Command::new("kill").args(["-9", &p.to_string()]).stderr(Stdio::null()).status();
            }
        }
    }
}
/// Without `/proc`: from what `ps` and `lsof` tell.
#[cfg(not(target_os = "linux"))]
fn processes(folder: &str) -> Vec<u32> {
    let out = |c: &str, a: &[&str]| String::from_utf8_lossy(&Command::new(c).args(a).output().unwrap().stdout).into_owned();
    let mut all: Vec<u32> = out("/bin/ps", &["-axwwo", "pid=,command="]).lines().filter(|l| l.contains(folder)).filter_map(|l| l.split_whitespace().next()?.parse().ok()).collect();
    let mut p = 0;
    for l in out("/usr/sbin/lsof", &["-a", "-d", "cwd", "-F", "pn"]).lines() {
        match l.split_at(1) {
            ("p", n) => p = n.parse().unwrap(),
            ("n", at) if at.contains(folder) => all.push(p),
            _ => {}
        }
    }
    all.retain(|p| *p != std::process::id());
    all.sort();
    all.dedup();
    all
}
#[cfg(target_os = "linux")]
fn processes(folder: &str) -> Vec<u32> {
    let all = fs::read_dir("/proc").unwrap().flatten().filter_map(|e| e.file_name().to_str()?.parse::<u32>().ok());
    all.filter(|p| {
        let args = fs::read(format!("/proc/{p}/cmdline")).unwrap_or_default();
        let cwd = fs::read_link(format!("/proc/{p}/cwd")).unwrap_or_default();
        *p != std::process::id() && (String::from_utf8_lossy(&args).contains(folder) || cwd.starts_with(folder))
    })
    .collect()
}
fn program() -> PathBuf {
    env!("CARGO_BIN_EXE_twodb-holder").into()
}
fn env() -> Vec<(String, String)> {
    vec![("PATH".into(), std::env::var("PATH").unwrap()), ("TERM".into(), "xterm".into())]
}
async fn next(w: &mut Watching) -> Option<Piece> {
    timeout(Duration::from_secs(20), w.next()).await.expect("nothing came").unwrap()
}
/// Reads until the text was there.
async fn until(w: &mut Watching, text: &str) -> String {
    let mut out = String::new();
    while !out.contains(text) {
        match next(w).await.unwrap_or_else(|| panic!("no {text:?} in {out:?}")) {
            Piece::Output { data, .. } => out.push_str(&String::from_utf8_lossy(&data)),
            Piece::Over { .. } => panic!("no {text:?} in {out:?}"),
            Piece::Size(_) => {}
        }
    }
    out
}
fn alive(pid: &str) -> bool {
    let o = Command::new("ps").args(["-o", "stat=", "-p", pid.trim()]).output().unwrap();
    let state = String::from_utf8(o.stdout).unwrap();
    !state.trim().is_empty() && !state.trim().starts_with(['Z', 'X'])
}
async fn written(file: &Path) -> String {
    for _ in 0..500 {
        if let Ok(t) = fs::read_to_string(file)
            && t.ends_with('\n')
        {
            return t.trim().into();
        }
        sleep(Duration::from_millis(20)).await;
    }
    panic!("{file:?} was not written")
}

#[tokio::test(flavor = "multi_thread")]
async fn a_job_from_start_to_end() {
    let w = World::new();
    let run = w.job("a", "echo one; echo two >&2; pwd; exit 3").await;
    assert_eq!((run.session.as_deref(), &*run.title, run.state), (Some("s1"), "A title", State::Running));
    let (out, state) = w.output("a").await;
    assert_eq!(out, format!("one\ntwo\n{}\n", w.data.path().canonicalize().unwrap().display()));
    assert!(matches!(state, State::Ended { code: Some(3), at } if at >= run.started));
    assert_eq!(w.state("a").await, state);
    // Sent twice, e.g. after a lost connection: started once.
    assert_eq!(w.job("a", "echo again").await.state, state);
    w.holder.remove("a").await.unwrap();
    assert_eq!(w.holder.list().await.unwrap(), []);
    assert_eq!(w.holder.watch("a", 0).await.unwrap().next().await, Err(Problem::Missing));
    assert_eq!(fs::read_dir(w.file("holder/runs")).unwrap().count(), 0);
}

#[tokio::test(flavor = "multi_thread")]
async fn only_for_this_user() {
    let w = World::new();
    w.holder.about().await.unwrap();
    let mode = |f: &str| fs::metadata(w.file(f)).unwrap().permissions().mode() & 0o777;
    assert_eq!((mode("holder"), mode("holder/socket"), mode("holder/runs")), (0o700, 0o600, 0o700));
}

#[tokio::test(flavor = "multi_thread")]
async fn what_cannot_be_started() {
    let w = World::new();
    let try_with = async |change: fn(&mut Start)| {
        let mut s = w.sh("x", "true");
        change(&mut s);
        match w.holder.start(s).await {
            Err(Problem::Wrong(why)) => why,
            other => panic!("{other:?}"),
        }
    };
    assert!(try_with(|s| s.program = vec!["/no/such/program".into()]).await.contains("Nothing was started"));
    assert!(try_with(|s| s.program = vec![]).await.contains("program is missing"));
    assert!(try_with(|s| s.folder = "/no/such/folder".into()).await.contains("There is no folder"));
    for id in ["", "../x", "a/b", ".", "a b"] {
        let e = w.holder.start(Start { id: id.into(), ..w.sh("x", "true") }).await;
        assert!(matches!(e, Err(Problem::Wrong(_))), "{id}");
    }
    assert_eq!(w.holder.list().await.unwrap(), []);
    // The id is free again.
    w.job("x", "true").await;
}

#[tokio::test(flavor = "multi_thread")]
async fn gets_only_the_given_environment() {
    let w = World::new();
    // The holder itself has none of ours either.
    let about = w.holder.about().await.unwrap();
    #[cfg(target_os = "linux")]
    assert_eq!(fs::read(format!("/proc/{}/environ", about.process)).unwrap(), b"");
    #[cfg(not(target_os = "linux"))]
    assert!(!String::from_utf8_lossy(&Command::new("/bin/ps").args(["-wwE", "-o", "command=", "-p", &about.process.to_string()]).output().unwrap().stdout).contains("PATH="));
    w.job("a", "env").await;
    let (out, _) = w.output("a").await;
    let given = |out: &str| {
        let names = out.lines().map(|l| l.split('=').next().unwrap().to_owned());
        let names: Vec<_> = names.filter(|n| !["PWD", "SHLVL", "_", "OLDPWD"].contains(&&**n)).collect();
        assert!(names.iter().all(|n| ["PATH", "TERM", "TWODB_RUN"].contains(&&**n)), "{names:?}");
    };
    given(&out);
    // Started as a service, it has an environment.
    let other = World::new();
    fs::create_dir(other.file("holder")).unwrap();
    let mut service = Command::new(program()).arg("--data").arg(other.file("holder")).env("SECRET", "x").spawn().unwrap();
    while !other.file("holder/socket").exists() {
        sleep(Duration::from_millis(10)).await;
    }
    other.job("a", "env").await;
    given(&other.output("a").await.0);
    drop(other);
    service.wait().unwrap();
}

#[tokio::test(flavor = "multi_thread")]
async fn input_and_its_end() {
    let w = World::new();
    w.job("a", "cat; echo over").await;
    let big = "x".repeat(300_000);
    w.holder.write("a", b"hello\n", false).await.unwrap();
    w.holder.write("a", big.as_bytes(), true).await.unwrap();
    assert_eq!(w.output("a").await.0, format!("hello\n{big}over\n"));
    assert!(matches!(w.holder.write("a", b"x", false).await, Err(Problem::Wrong(_))));
    assert_eq!(w.holder.write("b", b"x", false).await, Err(Problem::Missing));
    // One that does not read does not fill up our memory, and can still be stopped.
    w.job("c", "sleep 100").await;
    let piece = vec![b'x'; 200_000];
    let mut refused = false;
    for _ in 0..10 {
        refused |= w.holder.write("c", &piece, false).await.is_err();
    }
    assert!(refused);
    assert!(matches!(w.holder.resize("c", Size { columns: 1, rows: 1 }).await, Err(Problem::Wrong(_))));
    w.holder.stop("c").await.unwrap();
}

#[tokio::test(flavor = "multi_thread")]
async fn several_watch_and_come_back_without_a_gap() {
    let w = World::new();
    w.job("a", "i=0; while [ $i -lt 300 ]; do echo line $i; i=$((i+1)); sleep 0.005; done").await;
    let all: String = (0..300).map(|i| format!("line {i}\n")).collect();
    let other = tokio::spawn({
        let holder = w.again();
        async move {
            // Comes back again and again, with the place it has.
            let (mut out, mut times) = (vec![], 0);
            loop {
                times += 1;
                let mut watch = holder.watch("a", out.len() as u64).await.unwrap();
                for _ in 0..7 {
                    match next(&mut watch).await.unwrap() {
                        Piece::Output { at, data } => {
                            assert_eq!(at, out.len() as u64);
                            out.extend(data);
                        }
                        Piece::Over { .. } => return (String::from_utf8(out).unwrap(), times),
                        Piece::Size(_) => panic!(),
                    }
                }
            }
        }
    });
    assert_eq!(w.output("a").await.0, all);
    let (out, times) = other.await.unwrap();
    assert_eq!(out, all);
    assert!(times > 3, "{times}");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_slow_watcher_holds_up_nobody() {
    let w = World::new();
    let _slow = {
        w.job("a", "read x; head -c 30000000 /dev/zero; echo done").await;
        w.holder.watch("a", 0).await.unwrap()
    };
    w.holder.write("a", b"\n", false).await.unwrap();
    // More than what is kept, so what comes is the end, and says where it belongs.
    let start = Instant::now();
    while w.state("a").await == State::Running {
        assert!(start.elapsed() < Duration::from_secs(20));
        sleep(Duration::from_millis(20)).await;
    }
    let mut late = w.holder.watch("a", 5).await.unwrap();
    let (mut first, mut end, mut last) = (None, 0, vec![]);
    while let Some(p) = next(&mut late).await {
        if let Piece::Output { at, data } = p {
            assert!(first.is_none() || at == end);
            first.get_or_insert(at);
            (end, last) = (at + data.len() as u64, data);
        }
    }
    assert_eq!(end, 30_000_005);
    assert!((18_000_000..=20_000_005 - 10).contains(&first.unwrap()), "{first:?}");
    assert!(last.ends_with(b"done\n"));
}

#[tokio::test(flavor = "multi_thread")]
async fn stop_ends_everything_it_started() {
    let w = World::new();
    w.job("kind", "trap 'echo bye; exit 0' TERM; echo ready; while :; do sleep 0.05; done").await;
    until(&mut w.holder.watch("kind", 0).await.unwrap(), "ready").await;
    w.holder.stop("kind").await.unwrap();
    let (out, state) = w.output("kind").await;
    assert!(out.ends_with("bye\n") && matches!(state, State::Ended { code: Some(0), .. }), "{out} {state:?}");

    // Does not listen, and has a child that does not listen either.
    w.job("bad", "trap '' TERM; (trap '' TERM; while :; do sleep 0.1; done) & echo $! > child; while :; do sleep 0.1; done").await;
    let child = written(&w.file("child")).await;
    let start = Instant::now();
    tokio::join!(async { w.holder.stop("bad").await.unwrap() }, async { w.holder.stop("bad").await.unwrap() });
    assert!((2..9).contains(&start.elapsed().as_secs()), "{:?}", start.elapsed());
    assert!(!alive(&child));
    assert!(matches!(w.state("bad").await, State::Ended { code: None, .. }));
    // Once more is fine.
    w.holder.stop("bad").await.unwrap();
}

#[tokio::test(flavor = "multi_thread")]
async fn what_a_job_leaves_behind_is_stopped() {
    let w = World::new();
    w.job("a", "sleep 100 & echo $! > child; echo over").await;
    let start = Instant::now();
    assert_eq!(w.output("a").await.0, "over\n");
    assert!(start.elapsed() < Duration::from_secs(8));
    assert!(!alive(&written(&w.file("child")).await));
    // It has left the session and holds the pipe open. This is told as the end all the same.
    w.job("b", "perl -e 'use POSIX; POSIX::setsid(); exec @ARGV' sleep 6 & echo over").await;
    let start = Instant::now();
    assert_eq!(w.output("b").await.0, "over\n");
    assert!(start.elapsed() < Duration::from_secs(4), "{:?}", start.elapsed());
}

#[tokio::test(flavor = "multi_thread")]
async fn a_terminal() {
    let w = World::new();
    let size = Size { columns: 91, rows: 17 };
    w.holder.start(Start { terminal: Some(size), ..w.sh("t", "PS1='$ ' exec sh -i") }).await.unwrap();
    let mut a = w.holder.watch("t", 0).await.unwrap();
    assert_eq!(next(&mut a).await, Some(Piece::Size(size)));
    w.holder.write("t", b"stty size; tty | sed 's/[0-9]//g'\n", false).await.unwrap();
    until(&mut a, "17 91\r\n").await;
    let bigger = Size { columns: 120, rows: 40 };
    w.holder.resize("t", bigger).await.unwrap();
    loop {
        if let Piece::Size(s) = next(&mut a).await.unwrap() {
            assert_eq!(s, bigger);
            break;
        }
    }
    w.holder.write("t", b"stty size; sleep 100\n", false).await.unwrap();
    until(&mut a, "40 120\r\n").await;
    // Ctrl-C reaches the program, not the shell.
    sleep(Duration::from_millis(200)).await;
    w.holder.write("t", b"\x03", false).await.unwrap();
    w.holder.write("t", b"echo still $((40+2))\n", false).await.unwrap();
    until(&mut a, "still 42").await;
    assert!(matches!(w.holder.write("t", b"", true).await, Err(Problem::Wrong(_))));
    // Its jobs have groups of their own.
    w.holder.write("t", b"sleep 100 & echo $! > child\n", false).await.unwrap();
    let child = written(&w.file("child")).await;
    assert!(alive(&child));
    let start = Instant::now();
    w.holder.stop("t").await.unwrap();
    assert!(!alive(&child));
    assert!(start.elapsed() < Duration::from_secs(8));
    // Also one that has a group of its own and does not listen.
    w.holder.start(Start { terminal: Some(size), ..w.sh("v", "exec sh -i") }).await.unwrap();
    w.holder.write("v", b"sh -c 'trap \"\" HUP TERM; echo $$ > deaf; while :; do sleep 0.1; done' &\n", false).await.unwrap();
    let deaf = written(&w.file("deaf")).await;
    w.holder.stop("v").await.unwrap();
    assert!(!alive(&deaf));
    // `exit` ends it by itself.
    w.holder.start(Start { terminal: Some(size), ..w.sh("u", "exec sh -i") }).await.unwrap();
    w.holder.write("u", b"exit 5\n", false).await.unwrap();
    assert!(matches!(w.output("u").await.1, State::Ended { code: Some(5), .. }));
}

#[tokio::test(flavor = "multi_thread")]
async fn goes_on_without_whoever_started_it() {
    let w = World::new();
    let before = w.holder.about().await.unwrap();
    w.job("a", "echo here; read x; echo got $x").await;
    // Not in our session and not in our group, so nothing that ends us ends it.
    let its = rustix::process::Pid::from_raw(before.process as i32);
    assert_eq!(rustix::process::getsid(its).ok(), its);
    let other = w.again();
    assert_eq!(other.about().await.unwrap().process, before.process);
    other.write("a", b"it\n", false).await.unwrap();
    assert_eq!(w.output("a").await.0, "here\ngot it\n");
}

#[tokio::test(flavor = "multi_thread")]
async fn only_one_holder_however_many_start_it() {
    let w = World::new();
    let all: Vec<_> = (0..8).map(|_| w.again()).map(|h| tokio::spawn(async move { h.about().await.unwrap().process })).collect();
    let mut seen = vec![];
    for a in all {
        seen.push(a.await.unwrap());
    }
    seen.dedup();
    assert_eq!(seen.len(), 1);
    for _ in 0..100 {
        if processes(w.file("holder").to_str().unwrap()).len() == 1 {
            return;
        }
        sleep(Duration::from_millis(20)).await;
    }
    panic!("the others did not end");
}

#[tokio::test(flavor = "multi_thread")]
async fn after_its_end_by_force_the_runs_are_lost_but_not_their_output() {
    let w = World::new();
    w.job("old", "echo old").await;
    let old = w.output("old").await.1;
    w.job("a", "sleep 100 & echo $! > child; echo first; sleep 100").await;
    let mut watch = w.holder.watch("a", 0).await.unwrap();
    until(&mut watch, "first").await;
    let child = written(&w.file("child")).await;
    let pid = w.holder.about().await.unwrap().process;
    assert!(Command::new("kill").args(["-9", &pid.to_string()]).status().unwrap().success());
    assert!(matches!(timeout(Duration::from_secs(5), watch.next()).await.unwrap(), Err(Problem::Failed(_))));
    // The next request starts another one.
    assert_eq!(w.state("old").await, old);
    let (out, state) = w.output("a").await;
    assert!(out == "first\n" && matches!(state, State::Lost { .. }), "{out} {state:?}");
    assert_eq!(w.state("a").await, state);
    // What is told to be over is over.
    sleep(Duration::from_millis(100)).await;
    assert!(!alive(&child));
    assert!(matches!(w.holder.write("a", b"x", false).await, Err(Problem::Wrong(_))));
    w.holder.stop("a").await.unwrap();
    // And the one after that says the same.
    let pid = w.holder.about().await.unwrap().process;
    assert!(Command::new("kill").args(["-9", &pid.to_string()]).status().unwrap().success());
    sleep(Duration::from_millis(100)).await;
    assert_eq!(w.state("a").await, state);
    w.holder.remove("a").await.unwrap();
}

#[tokio::test(flavor = "multi_thread")]
async fn ends_in_order() {
    let w = World::new();
    w.job("a", "trap 'echo bye; exit 7' TERM; echo ready; while :; do sleep 0.05; done").await;
    let mut watch = w.holder.watch("a", 0).await.unwrap();
    until(&mut watch, "ready").await;
    let pid = w.holder.about().await.unwrap().process;
    assert!(Command::new("kill").arg(pid.to_string()).status().unwrap().success());
    until(&mut watch, "bye").await;
    assert!(matches!(next(&mut watch).await, Some(Piece::Over { state: State::Ended { code: Some(7), .. } })));
    let (out, state) = w.output("a").await;
    // `sleep` gets the signal too, and some shells then write "Terminated".
    assert!(out.starts_with("ready\n") && out.ends_with("bye\n") && matches!(state, State::Ended { code: Some(7), .. }), "{out} {state:?}");
}

/// What a newer worker does: `Leave` is refused while something runs, and then the next one takes over the same runs.
#[tokio::test(flavor = "multi_thread")]
async fn is_replaced_only_when_nothing_runs() {
    use tokio::{
        io::{AsyncReadExt, AsyncWriteExt},
        net::UnixStream,
    };
    let w = World::new();
    let leave = async || {
        let mut c = UnixStream::connect(w.file("holder/socket")).await.unwrap();
        c.write_all(b"{\"do\":\"leave\"}\n").await.unwrap();
        let mut reply = String::new();
        c.read_to_string(&mut reply).await.unwrap();
        reply
    };
    w.job("a", "read x; echo $x").await;
    let first = w.holder.about().await.unwrap();
    assert_eq!(first.running, 1);
    assert!(leave().await.contains("Something still runs"));
    w.holder.write("a", b"end\n", false).await.unwrap();
    let before = w.output("a").await;
    assert_eq!(leave().await, "{\"ok\":null}\n");
    assert_eq!(w.output("a").await, before);
    assert_ne!(w.holder.about().await.unwrap().process, first.process);
}

#[tokio::test(flavor = "multi_thread")]
async fn nonsense_on_the_socket() {
    use tokio::{io::AsyncWriteExt, net::UnixStream};
    let w = World::new();
    w.holder.about().await.unwrap();
    for text in [&b"\n"[..], b"{}\n", b"{\"do\":\"dance\"}\n", b"\xff\xfe\n", b"{\"do\":\"about\""] {
        let mut c = UnixStream::connect(w.file("holder/socket")).await.unwrap();
        c.write_all(text).await.unwrap();
    }
    w.job("a", "echo fine").await;
    assert_eq!(w.output("a").await.0, "fine\n");
}

/// An older one, made up. The first one says that something runs.
#[tokio::test(flavor = "multi_thread")]
async fn an_older_holder_goes_on_until_it_holds_nothing() {
    use tokio::{
        io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
        net::UnixListener,
    };
    let w = World::new();
    fs::create_dir(w.file("holder")).unwrap();
    let socket = w.file("holder/socket");
    let listener = UnixListener::bind(&socket).unwrap();
    let old = tokio::spawn(async move {
        let (mut leaves, mut starts) = (0, 0);
        while leaves < 2 {
            let (c, _) = listener.accept().await.unwrap();
            let mut c = BufReader::new(c);
            let mut line = String::new();
            c.read_line(&mut line).await.unwrap();
            let reply = if line.contains("about") {
                r#"{"ok":{"version":0,"process":1,"running":1}}"#
            } else if line.contains("leave") {
                leaves += 1;
                if leaves == 1 {
                    r#"{"problem":{"wrong":"Something still runs."}}"#
                } else {
                    fs::remove_file(&socket).unwrap();
                    r#"{"ok":null}"#
                }
            } else {
                assert!(line.contains(r#""do":"start""#));
                starts += 1;
                r#"{"ok":{"id":"old","terminal":false,"folder":"/","session":null,"title":"","command":"","started":1,"state":{"state":"running"}}}"#
            };
            c.write_all(format!("{reply}\n").as_bytes()).await.unwrap();
        }
        starts
    });
    assert_eq!(w.job("a", "echo a").await.id, "old");
    assert_eq!(w.job("b", "echo b").await.id, "b");
    assert_eq!(old.await.unwrap(), 1);
    assert_eq!(w.output("b").await.0, "b\n");
}

/// Otherwise each terminal that ended would keep a handle for ever.
#[tokio::test(flavor = "multi_thread")]
async fn nothing_stays_open_after_the_end() {
    let w = World::new();
    let pid = w.holder.about().await.unwrap().process;
    #[cfg(target_os = "linux")]
    let open = || fs::read_dir(format!("/proc/{pid}/fd")).unwrap().count();
    #[cfg(not(target_os = "linux"))]
    let open = || String::from_utf8_lossy(&Command::new("/usr/sbin/lsof").args(["-p", &pid.to_string()]).output().unwrap().stdout).lines().count();
    let before = open();
    for i in 0..5 {
        w.holder.start(Start { terminal: Some(Size { columns: 80, rows: 24 }), ..w.sh(&format!("t{i}"), "echo x") }).await.unwrap();
        w.holder.write(&format!("t{i}"), b"typed", false).await.ok();
        w.output(&format!("t{i}")).await;
        w.job(&format!("j{i}"), "echo x").await;
        w.output(&format!("j{i}")).await;
    }
    sleep(Duration::from_millis(200)).await;
    assert!(open() <= before + 1, "{} instead of {before}", open());
}

/// The end is told only after all output, however close together they come.
#[tokio::test(flavor = "multi_thread")]
async fn no_output_is_missing_at_the_end() {
    let w = World::new();
    for i in 0..150 {
        let id = format!("j{i}");
        w.job(&id, "read x; echo last words").await;
        let watching = tokio::spawn({
            let (holder, id) = (w.holder.clone(), id.clone());
            async move {
                let (mut watch, mut out, mut over) = (holder.watch(&id, 0).await.unwrap(), vec![], None);
                while let Some(p) = next(&mut watch).await {
                    match p {
                        Piece::Output { data, .. } => out.extend(data),
                        Piece::Over { state } => over = Some(state),
                        Piece::Size(_) => {}
                    }
                }
                (String::from_utf8(out).unwrap(), over.unwrap())
            }
        });
        w.holder.write(&id, b"\n", false).await.unwrap();
        let (out, over) = watching.await.unwrap();
        assert!(out == "last words\n" && matches!(over, State::Ended { code: Some(0), .. }), "{i}: {out:?} {over:?}");
    }
}
