//! Which method does what.
use super::{Worker, door::Caller, rpc::params};
use serde::Serialize;
use serde_json::Value;
use tokio::sync::mpsc;
use twodb_contract::{ContractError, ContractInfo, Error, Request, Result, Returns, Streams};
use worker_api::*;

pub(super) fn json(v: impl Serialize) -> Value {
    serde_json::to_value(v).unwrap_or_default()
}
pub(super) fn streams(method: &str) -> bool {
    Contract::METHODS.iter().any(|m| m.name == method && m.stream)
}
fn unknown(method: &str) -> Error {
    Error::new("method_not_found", format!("There is no method {method}."))
}
/// Checks that the function gives what the contract says.
fn done<M: Returns>(r: Result<M::Output, M::Error>) -> Result<Value> {
    r.map(json).map_err(ContractError::into_error)
}

macro_rules! answer {
    ($method:expr, $params:expr, { $($m:ident $q:ident => $work:expr,)* }) => {
        match $method {
            $(<$m as Request>::NAME => {
                let $q: $m = params($params)?;
                done::<$m>($work)
            })*
            other => Err(unknown(other)),
        }
    };
}

pub(super) async fn call(w: Worker, caller: Caller, method: &str, p: Value) -> Result<Value> {
    let (s, f, r, h) = (&w.0.sessions, &w.0.folders, &w.0.runs, &w.0.together.hub);
    let (device, app) = (caller.device, caller.app);
    answer!(method, p, {
        Info _q => Ok(w.info()),
        ListAgents _q => Ok(s.agents()),
        CheckAgent q => s.check_agent(&q.agent).await.map_err(ContractError::into_error),
        Commands q => s.commands(q).await.map_err(ContractError::into_error),
        Find q => Ok(f.find(q).await),

        ListSessions q => Ok(s.list(q.archived)),
        CreateSession q => w.create(q).await,
        Prompt q => w.prompt(q, device).await,
        SendNow q => s.send_now(&q.session).await,
        ChangeQueue q => w.change_queue(q).await,
        Cancel q => s.cancel(&q.session).await,
        AnswerQuestion q => s.answer(q, device).await,
        WakeUp q => s.wake(&q.session).await,
        SetOption q => s.set_option(q).await,
        Seen q => s.seen(q).await,
        Rename q => s.rename(q).await,
        SetTag q => s.set_tag(q).await,
        Archive q => s.archive(q).await,
        DeleteSession q => w.delete(&q.session).await,
        ReadNotes q => s.read_notes(&q.session).await,
        WriteNotes q => s.write_notes(q).await,
        ListPokes q => s.pokes(&q.session).await,
        AddPoke q => s.add_poke(q).await,
        ChangePoke q => s.change_poke(q).await,
        Inspect q => s.inspect(q).await,
        ReadQuota q => s.quota(&q.session).await,

        ListCheckpoints q => f.checkpoints(q).await,
        AddCheckpoint q => f.add_checkpoint(q, None).await,
        PreviewCheckpoint q => w.preview(q).await,
        RestoreCheckpoint q => w.restore(q).await,

        ListFolders _q => Ok(f.folders().await),
        AddFolder q => f.add_folder(q).await,
        BrowseFolders q => f.browse(q).await,
        ReadFile q => f.read(q).await,
        UploadFile q => f.upload(q).await,
        Changes q => f.changes(q).await,
        FileChange q => f.file_change(q).await,
        Commit q => f.commit(q).await,
        Push q => f.push(q).await,
        PullRequests q => w.pull_requests(&q.session).await,
        LinkPullRequest q => w.link_pull_request(q).await,

        ListRuns q => r.list(q.session.as_deref()).await,
        StartJob q => w.start_job(q).await,
        OpenTerminal q => w.open_terminal(q).await,
        WriteRun q => r.write(&q.run, &q.text, q.end).await,
        ResizeTerminal q => r.resize(&q.run, q.columns, q.rows).await,
        StopRun q => r.stop(&q.run).await,
        RemoveRun q => r.remove(&q.run).await,
        PrepareEditor _q => w.prepare_editor(),
        OpenEditor q => w.open_editor(q, app).await,

        ReadHub _q => h.state().await.map_err(|e| WorkerError::Wrong { why: e.message.into_owned() }),
        SignInHub q => h.sign_in(&q.server).await,
        SignOutHub _q => h.sign_out().await,
    })
}

/// Ends when nobody takes the pieces any more.
pub(super) async fn stream(w: Worker, method: &str, p: Value, to: mpsc::Sender<Value>) -> Result<()> {
    async fn give<M: Streams>(to: &mpsc::Sender<Value>, piece: M::Item) -> bool {
        to.send(json(piece)).await.is_ok()
    }
    match method {
        WatchSessions::NAME => {
            let _: WatchSessions = params(p)?;
            let mut watch = w.0.sessions.watch();
            while let Some(news) = watch.next().await
                && give::<WatchSessions>(&to, news).await
            {}
            Ok(())
        }
        OpenSession::NAME => {
            let q: OpenSession = params(p)?;
            if let Ok(s) = w.0.sessions.info(&q.session) {
                w.0.folders.warm(&s.folder);
            }
            let mut opened = w.0.sessions.open_session(q).await.map_err(ContractError::into_error)?;
            while let Some(piece) = opened.next().await {
                if !give::<OpenSession>(&to, piece.map_err(ContractError::into_error)?).await {
                    break;
                }
            }
            Ok(())
        }
        WatchRun::NAME => {
            let q: WatchRun = params(p)?;
            let (each, mut pieces) = mpsc::channel(1);
            let pass_on = async {
                while let Some(piece) = pieces.recv().await
                    && give::<WatchRun>(&to, piece).await
                {}
                drop(pieces);
            };
            tokio::join!(w.0.runs.watch(&q.run, q.after, each), pass_on).0.map_err(ContractError::into_error)
        }
        other => Err(unknown(other)),
    }
}

#[cfg(test)]
#[test]
fn every_method_is_answered() {
    let here = include_str!("methods.rs");
    // `contract!` names the types in the same order as their names.
    let lib = include_str!("../../../../contracts/worker-api/src/lib.rs");
    let list = lib.split_once("methods = [").unwrap().1.split_once(']').unwrap().0;
    let types: Vec<_> = list.split(',').map(str::trim).filter(|t| !t.is_empty()).collect();
    assert_eq!(types.len(), Contract::METHODS.len());
    for (t, m) in types.iter().zip(Contract::METHODS) {
        // The first message is answered where connections are.
        let known = here.contains(&format!("\n        {t} ")) || here.contains(&format!("\n        {t}::NAME"));
        assert!(m.name == SignIn::NAME || known, "{} is not answered", m.name);
    }
}
