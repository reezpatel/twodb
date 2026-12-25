//! Pull requests, with `gh`.
use super::{Folders, Result, lock, program::Run, wrong};
use serde::Deserialize;
use std::time::{Duration, Instant};
use tokio::process::Command;
use worker_api::{PullRequestInfo, WorkerError};

const KEPT: Duration = Duration::from_secs(60);
const FIELDS: &str = "title,state,isDraft,mergeable,reviewDecision,statusCheckRollup,comments";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct View {
    title: String,
    state: String,
    is_draft: bool,
    mergeable: String,
    review_decision: Option<String>,
    status_check_rollup: Option<Vec<Check>>,
    #[serde(default)]
    comments: Vec<serde::de::IgnoredAny>,
}
/// There are two kinds: one has `status` and `conclusion`, the other one `state`.
#[derive(Deserialize)]
struct Check {
    status: Option<String>,
    conclusion: Option<String>,
    state: Option<String>,
}

impl Folders {
    /// Checks an address, and takes away what comes after the number.
    pub fn pull_request_url(url: &str) -> Result<String> {
        let ok = || {
            let rest = url.trim().strip_prefix("https://")?;
            let rest = rest.split(['?', '#']).next()?;
            let parts: Vec<&str> = rest.split('/').collect();
            let &[host, owner, repo, "pull", number, ..] = &parts[..] else { return None };
            let name = |n: &str| !n.is_empty() && n.len() <= 100 && !n.starts_with(['-', '.']) && n.chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c));
            let digits = !number.is_empty() && number.len() < 12 && number.bytes().all(|b| b.is_ascii_digit());
            (name(host) && host.contains('.') && name(owner) && name(repo) && digits).then(|| format!("https://{host}/{owner}/{repo}/pull/{number}"))
        };
        ok().ok_or_else(|| wrong("This is not the address of a pull request, such as https://github.com/owner/repo/pull/12."))
    }

    /// Their state, at most a minute old. Without `gh` they are only links.
    pub async fn pull_requests(&self, urls: Vec<String>) -> Vec<PullRequestInfo> {
        let mut all = vec![];
        for some in urls.chunks(8) {
            let asked: Vec<_> = some.iter().map(|u| tokio::spawn(self.clone().pull_request(u.clone()))).collect();
            for (a, url) in asked.into_iter().zip(some) {
                all.push(a.await.unwrap_or_else(|e| only_link(url, e.to_string())));
            }
        }
        all
    }
    async fn pull_request(self, url: String) -> PullRequestInfo {
        if let Some((at, p)) = lock(&self.0.pulls).get(&url)
            && at.elapsed() < KEPT
        {
            return p.clone();
        }
        let info = self.look(&url).await.unwrap_or_else(|e| match e {
            WorkerError::GitFailed { why } | WorkerError::Wrong { why } => only_link(&url, why),
            WorkerError::CommandsOff => only_link(&url, "Commands are switched off on this worker.".into()),
            e => only_link(&url, e.to_string()),
        });
        let mut all = lock(&self.0.pulls);
        all.retain(|_, (at, _)| at.elapsed() < KEPT);
        all.insert(url, (Instant::now(), info.clone()));
        info
    }
    async fn look(&self, url: &str) -> Result<PullRequestInfo> {
        // Never something else, as this is an argument of a program.
        let link = Self::pull_request_url(url)?;
        let mut c = Command::new(&self.0.gh);
        c.envs([("GH_PROMPT_DISABLED", "1"), ("GH_NO_UPDATE_NOTIFIER", "1"), ("NO_COLOR", "1")]).env_remove("GH_DEBUG").env_remove("GH_REPO");
        let run = Run { limit: Duration::from_secs(20), ..Run::new(&self.0.s.data, ["pr", "view", &link, "--json", FIELDS]) };
        let ran = self.0.run("gh", c, run).await?;
        if ran.code != Some(0) {
            return Err(wrong(ran.err));
        }
        let v: View = serde_json::from_slice(&ran.out).map_err(|e| wrong(format!("The answer of `gh` cannot be read: {e}.")))?;
        let state = if v.state == "OPEN" && v.is_draft { "draft".into() } else { v.state.to_lowercase() };
        let review = match v.review_decision.as_deref() {
            Some("REVIEW_REQUIRED") => Some("required".into()),
            Some("") | None => None,
            Some(d) => Some(d.to_lowercase()),
        };
        let can_merge = match &v.mergeable[..] {
            "MERGEABLE" => Some(true),
            "CONFLICTING" => Some(false),
            _ => None,
        };
        Ok(PullRequestInfo {
            url: url.into(),
            title: Some(v.title),
            state: Some(state),
            checks: checks(&v.status_check_rollup.unwrap_or_default()).map(Into::into),
            review,
            can_merge,
            comments: Some(v.comments.len() as u32),
            problem: None,
        })
    }
}
fn checks(all: &[Check]) -> Option<&'static str> {
    let is = |c: &Check, words: &[&str]| [&c.conclusion, &c.state].into_iter().flatten().any(|w| words.contains(&&w[..]));
    let failed = ["FAILURE", "ERROR", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE"];
    let running = |c: &Check| c.status.as_deref().is_some_and(|s| s != "COMPLETED") || is(c, &["PENDING", "EXPECTED"]);
    match all {
        [] => None,
        _ if all.iter().any(|c| is(c, &failed)) => Some("failed"),
        _ if all.iter().any(running) => Some("running"),
        _ => Some("passed"),
    }
}
fn only_link(url: &str, problem: String) -> PullRequestInfo {
    PullRequestInfo { url: url.into(), title: None, state: None, checks: None, review: None, can_merge: None, comments: None, problem: Some(problem) }
}
