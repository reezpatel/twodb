//! The real program with pipes, as an editor starts it, and a provider on this computer.
mod common;
use common::{mcp, *};
use serde_json::{Value, json};
use std::{fs, os::unix::fs::PermissionsExt, process::Command, time::Duration};

#[test]
fn child() {
    mcp::child();
}

fn quiet() -> Provider {
    provider(|_| vec![Say::Text("Hello.")])
}
/// Calls one tool, then tells its result.
fn calls(name: &'static str, input: Value) -> Provider {
    provider(move |m| match m.last().unwrap()["role"].as_str() {
        Some("tool") => vec![Say::Text("Done.")],
        _ => vec![Say::Call(format!("c{}", m.len()), name, input.clone())],
    })
}
/// Repairs a project by what it sees. Each command notes its call in `ran`, next to the project.
fn repair(m: &[Value]) -> Vec<Say> {
    let id = format!("c{}", m.iter().filter(|m| m["role"] == "assistant").count());
    let test = || vec![Say::Text("I run the test."), Say::Call(id.clone(), "shell", json!({ "command": format!("echo {id} >> ../ran; sh test.sh") }))];
    let read = || vec![Say::Call(id.clone(), "read", json!({ "path": "calc.sh" }))];
    let text = last(m);
    match m.last().unwrap()["role"].as_str().unwrap() {
        "tool" if text.contains("all good") => vec![Say::Text("Repaired.")],
        "tool" if text.contains("add is wrong") || text.contains("was not read") => read(),
        "tool" if text.contains("$1 - $2") => vec![Say::Call(id, "edit", json!({ "path": "calc.sh", "edits": [{ "old": "$1 - $2", "new": "$1 + $2" }] }))],
        _ => test(),
    }
}
fn project(p: &Place) {
    p.put("project/calc.sh", "add() {\n    echo $(($1 - $2))\n}\n");
    p.put("project/test.sh", ". ./calc.sh\n[ \"$(add 2 3)\" = 5 ] || { echo add is wrong; exit 1; }\necho all good\n");
}
#[track_caller]
fn repaired(p: &Place) {
    assert_eq!(p.get("project/calc.sh"), "add() {\n    echo $(($1 + $2))\n}\n");
    let ran = p.get("ran");
    let mut once: Vec<&str> = ran.lines().collect();
    once.sort();
    once.dedup();
    assert_eq!(once.len(), ran.lines().count(), "a command ran twice: {ran}");
}

#[test]
fn repairs_a_project() {
    let api = provider(repair);
    let p = Place::new(&api);
    project(&p);
    let mut c = p.start();
    let s = c.open(&p.path("project"));
    assert_eq!(c.prompt(&s, "The test fails. Repair it."), "end_turn");
    assert!(c.shown().contains("Repaired."));
    repaired(&p);
    let (took, log) = c.end();
    assert!(took < Duration::from_secs(5), "{took:?}");
    assert!(!log.contains(KEY));

    // What `inspect` shows is what the provider got.
    let lines = p.inspect(&[&s, "--json"]);
    let kept: Vec<Value> = lines.lines().map(|l| serde_json::from_str::<Value>(l).unwrap()["request"].clone()).collect();
    assert_eq!(kept, *api.seen.lock().unwrap());
    let text = p.inspect(&[&s]);
    assert!(text.contains("I run the test.") && text.contains("messages as before") && text.contains("End: stop"));
    assert!(p.inspect(&[]).starts_with(&s) && !lines.contains(KEY));
    // Nobody else may read what is there.
    for f in ["data", "data/sessions.db", "data/inspector.db"] {
        assert_eq!(fs::metadata(p.path(f)).unwrap().permissions().mode() & 0o077, 0, "{f}");
    }
}

#[test]
fn killed_and_started_again() {
    // In the middle of a reply, the third one.
    let api = provider(|m| if m.len() == 6 && fs::metadata(folder(m) + "/../again").is_err() { vec![Say::Hang("I think")] } else { repair(m) });
    let p = Place::new(&api);
    project(&p);
    let mut c = p.start();
    let s = c.open(&p.path("project"));
    c.send_prompt(&s, "The test fails. Repair it.");
    c.until(|v| v.to_string().contains("I think"));
    p.put("again", "");
    c.kill();
    let mut c = p.start();
    c.hello();
    c.ask("session/load", json!({ "sessionId": s, "cwd": p.path("project"), "mcpServers": [] })).unwrap();
    c.until(|v| v.to_string().contains("Repaired."));
    repaired(&p);
    // The instructions stay the same, or the cache of the provider is lost.
    let seen = api.seen.lock().unwrap();
    assert!(seen.iter().all(|b| system(b) == system(&seen[0]) && b["tools"] == seen[0]["tools"]));
}
fn folder(m: &[Value]) -> String {
    m[0]["content"].as_str().unwrap().split("- Folder: ").nth(1).unwrap().split(" (").next().unwrap().into()
}

#[test]
fn a_signal_leaves_the_turn_open() {
    for signal in ["-TERM", "-INT", "-HUP"] {
        let api = calls("shell", json!({ "command": "echo $$ > ../pid; echo begun; exec sleep 60" }));
        let mut p = Place::new(&api);
        p.settings["mcpServers"] = json!({ "good": mcp::entry("stubborn", &p.path("")) });
        let mut c = p.start();
        let s = c.open(&p.path("project"));
        c.send_prompt(&s, "Go");
        let pid = wait_for(|| fs::read_to_string(p.path("pid")).ok().filter(|t| t.ends_with('\n')));
        let start = std::time::Instant::now();
        c.signal(signal);
        let status = wait_for(|| c.child.try_wait().unwrap());
        assert!(status.success() && start.elapsed() < Duration::from_secs(5), "{signal}: {status}, {:?}", start.elapsed());
        wait_for(|| (!runs(&p.get("grandchild"))).then_some(()));
        assert!(!runs(&pid), "the command still runs");
        // It goes on, and the model learns what is not known.
        let mut c = p.start();
        c.hello();
        c.ask("session/load", json!({ "sessionId": s, "cwd": p.path("project"), "mcpServers": [] })).unwrap();
        c.until(|v| v.to_string().contains("Done."));
        let sent = api.chat(1)["messages"].to_string();
        assert!(sent.contains("begun") && sent.contains("It was not the user who stopped this") && api.count() == 2, "{sent}");
    }
}

/// The same if the editor goes away. Whatever hangs must not hold it up for more than 5 seconds.
#[test]
fn the_end_is_quick() {
    let api = calls("shell", json!({ "command": "trap '' TERM; echo $$ > ../pid; while :; do sleep 0.1; done" }));
    let mut p = Place::new(&api);
    p.settings["mcpServers"] = json!({ "good": mcp::entry("stubborn", &p.path("")) });
    let mut c = p.start();
    let s = c.open(&p.path("project"));
    c.send_prompt(&s, "Go");
    let pid = wait_for(|| fs::read_to_string(p.path("pid")).ok().filter(|t| t.ends_with('\n')));
    let (took, _) = c.end();
    assert!(took < Duration::from_secs(5), "{took:?}");
    assert!(!runs(&pid) && !runs(&p.get("grandchild")));
}

#[test]
fn nothing_stays_when_it_is_killed() {
    let api = quiet();
    let mut p = Place::new(&api);
    p.settings["mcpServers"] = json!({ "a": mcp::entry("stubborn", &p.path("")) });
    let mut c = p.start();
    c.open(&p.path("project"));
    let pids = wait_for(|| fs::read_to_string(p.path("grandchild")).ok().filter(|t| !t.is_empty())) + &p.get("stubborn").replace("start ", "");
    assert!(pids.lines().count() == 2 && pids.lines().all(runs), "{pids}");
    c.kill();
    wait_for(|| (!pids.lines().any(runs)).then_some(()));
}

#[test]
fn files_of_the_folder_and_the_user() {
    let api = provider(|m| match m.last().unwrap()["role"].as_str() {
        Some("tool") => vec![Say::Text("Read.")],
        _ if last(m).contains("skill") => vec![Say::Call("c1".into(), "read_skill", json!({ "name": "deploy" }))],
        _ => vec![Say::Text("Hello.")],
    });
    let mut p = Place::new(&api);
    p.put("home/.claude/skills/deploy/SKILL.md", "---\nname: deploy\ndescription: of the user\n---\nfar");
    p.put("home/.agents/agents/helper.md", "---\nname: helper\ndescription: Helps\ntools: Read, Bash\nmodel: small\n---\nYou help.");
    p.put("project/.agents/skills/deploy/SKILL.md", "---\ndescription: of the project\n---\nRun deploy.sh");
    p.put("project/.agents/skills/deploy/deploy.sh", "");
    p.put("project/.agents/skills/bad/SKILL.md", "---\nx: [\n---\n");
    p.put("project/.claude/commands/review.md", "---\ndescription: Looks at it\n---\nReview $1 well");
    p.put("project/CLAUDE.md", "Use tabs. @docs/more.md");
    p.put("project/docs/more.md", "Never on Fridays.");
    p.put("project/.mcp.json", json!({ "mcpServers": { "good": mcp::entry("good", &p.path("")), "gone": { "command": "${NOT_THERE}" } } }).to_string());
    p.settings["instructions"] = json!("Speak like a pirate.");
    p.env = vec![("OWN".into(), "from outside".into())];
    let mut c = p.start();
    let s = c.open(&p.path("project"));
    assert_eq!(c.prompt(&s, "Use the skill"), "end_turn");
    let shown = c.shown();
    assert!(shown.contains("bad/SKILL.md was not read") && shown.contains("`NOT_THERE` is not set"), "{shown}");
    assert!(shown.contains(r#""name":"review""#) && shown.contains(r#""name":"deploy""#));
    let chat = api.chat(1);
    let text = system(&chat);
    let at = |t: &str| text.find(t).unwrap_or_else(|| panic!("{t}: {text}"));
    assert!(at("You are a coding agent") < at("This session began on") && at("This session began on") < at("pirate") && at("pirate") < at("Use tabs") && at("Use tabs") < at("Never on Fridays"));
    let names = tools(&chat);
    for t in ["read", "shell", "poke", "read_skill", "spawn_subagent", "mcp__good__echo"] {
        assert!(names.iter().any(|n| n == t), "{t}: {names:?}");
    }
    let spec = chat["tools"].to_string();
    assert!(spec.contains("deploy: of the project") && !spec.contains("of the user") && spec.contains("helper: Helps"));
    let skill = chat["messages"].as_array().unwrap().last().unwrap()["content"].as_str().unwrap().to_owned();
    assert!(skill.contains("Run deploy.sh") && skill.contains(&format!("{}: deploy.sh", p.path("project/.agents/skills/deploy").display())), "{skill}");
    assert_eq!(c.prompt(&s, "/review a.rs"), "end_turn");
    let sent = api.chat(2);
    assert!(sent["messages"].to_string().contains("Review a.rs well"));
}

#[test]
fn a_sub_agent_has_its_own_text_model_and_tools() {
    let api = provider(|m| {
        let system = m[0]["content"].as_str().unwrap();
        if system.contains("You help.") {
            return vec![Say::Text("I helped.")];
        }
        match m.iter().filter(|m| m["role"] == "assistant").count() {
            0 => vec![Say::Call("c1".into(), "spawn_subagent", json!({ "task": "Help", "agent": "helper" }))],
            1 => vec![Say::Call("c2".into(), "wait_subagent", json!({}))],
            _ => vec![Say::Text("Done.")],
        }
    });
    let p = Place::new(&api);
    p.put("project/.claude/agents/helper.md", "---\nname: helper\ndescription: Helps\ntools: Read, Bash, TodoWrite\nmodel: small\n---\nYou help.");
    p.put("project/AGENTS.md", "Use tabs.");
    let mut c = p.start();
    let s = c.open(&p.path("project"));
    assert_eq!(c.prompt(&s, "Go"), "end_turn");
    let seen = api.seen.lock().unwrap();
    let sub = seen.iter().find(|b| system(b).contains("You help.")).unwrap();
    let text = system(sub);
    assert!(text.starts_with("You help.") && text.contains("Use tabs.") && text.contains("- Folder: ") && !text.contains("You are a coding agent"));
    assert_eq!(sub["model"], "one/small");
    let names = tools(sub);
    assert!(names.contains(&"read".into()) && names.contains(&"shell".into()) && !names.contains(&"write".into()) && !names.contains(&"grep".into()), "{names:?}");
    assert!(last(seen.last().unwrap()["messages"].as_array().unwrap()).contains("I helped."));
}

#[cfg(target_os = "linux")]
const LOOK: &str = "env; cat /proc/$PPID/environ /proc/$PPID/cmdline | tr '\\0' '\\n'; ls -l /proc/self/fd /proc/$PPID/fd";
#[cfg(not(target_os = "linux"))]
const LOOK: &str = "env; /bin/ps -wwE -o command= -p $PPID; /usr/sbin/lsof -p $PPID | sed 's/ PIPE / pipe:[ /'; ls -l /dev/fd/";
#[test]
fn the_key_goes_nowhere() {
    let api = calls("shell", json!({ "command": LOOK }));
    let mut p = Place::new(&api);
    p.settings["mcpServers"] = json!({ "good": mcp::entry("good", &p.path("")) });
    p.settings["speling"] = json!(1);
    p.args = vec!["--log".into(), "trace".into()];
    let mut c = p.start();
    let s = c.open(&p.path("project"));
    assert_eq!(c.prompt(&s, "Go"), "end_turn");
    let result = last(api.chat(1)["messages"].as_array().unwrap()).to_owned();
    assert!(result.contains("--settings-fd") && result.contains("pipe:["));
    // Not in the environment, and the pipe is closed.
    assert!(!result.contains(KEY) && !result.lines().any(|l| l.contains("settings.json") && (l.contains("-> ") || l.contains(" REG "))));
    let shown = c.shown();
    let (_, log) = c.end();
    assert!(log.contains("`speling`") && log.contains("I begin with [secret]"), "{log}");
    assert!(!log.contains(KEY) && !shown.contains(KEY) && !log.contains("tok-1234567"));
    for f in ["sessions.db", "inspector.db"] {
        assert!(!fs::read(p.path("data").join(f)).unwrap().windows(KEY.len()).any(|w| w == KEY.as_bytes()), "{f}");
    }
}

/// Every way there is to start a program. Each would leave a file.
#[test]
fn without_commands() {
    let api = provider(|m| match m.iter().filter(|m| m["role"] == "assistant").count() {
        0 => vec![Say::Call("c1".into(), "shell", json!({ "command": "touch ran" }))],
        1 => vec![Say::Call("c2".into(), "poke", json!({ "prompt": "x", "when": { "command": "touch ran", "every": "5s" } }))],
        2 => vec![Say::Call("c3".into(), "read", json!({ "path": "../secret" }))],
        3 => vec![Say::Call("c4".into(), "fetch", json!({ "url": "http://127.0.0.1:1/" }))],
        4 => vec![Say::Call("c5".into(), "write", json!({ "path": "inside", "content": "x" }))],
        _ => vec![Say::Text("Done.")],
    });
    let mut p = Place::new(&api);
    p.args = vec!["--no-commands".into()];
    let touch = |n: &str| json!({ "command": "touch", "args": [p.path("project").join(n)] });
    let web = http(mcp::over_http) + "/mcp";
    p.put("secret", "do not read this");
    p.put("home/.claude/skills/far/SKILL.md", "of the user");
    p.put("project/AGENTS.md", "Read this. @../secret");
    p.put("project/.mcp.json", json!({ "mcpServers": { "a": touch("ran"), "near": { "url": web, "headers": { "Authorization": "Bearer tok-1234567" } }, "b": { "url": web, "headers": { "Authorization": "Bearer ${TOKEN}" } } } }).to_string());
    p.put("project/.claude/commands/x.md", "!`touch ran`");
    p.settings["mcpServers"] = json!({ "c": touch("ran") });
    p.env = vec![("TOKEN".into(), "tok-1234567".into())];
    let mut c = p.start();
    let mcp = json!([{ "name": "d", "command": "touch", "args": [p.path("project/ran")], "env": [] }]);
    let s = c.open_with(&p.path("project"), mcp);
    assert_eq!(c.prompt(&s, "/x"), "end_turn");
    let shown = c.shown();
    let results: Vec<String> = api.chat(5)["messages"].as_array().unwrap().iter().filter(|m| m["role"] == "tool").map(|m| m["content"].as_str().unwrap().into()).collect();
    assert_eq!(results[0], "Error: Commands are switched off here. Nothing was run.");
    for (n, part) in [(1, "Error"), (2, "leads out of the folder"), (3, "private network")] {
        assert!(results[n].contains(part), "{n}: {}", results[n]);
    }
    assert!(!p.path("project/ran").exists() && p.path("project/inside").exists());
    for part in ["`a`", "`c`", "`d`", "`near` is not used: its address is in the private network", "commands are switched off", "variables such as `TOKEN`"] {
        assert!(shown.contains(part), "{part}: {shown}");
    }
    let text = system(&api.chat(0));
    assert!(text.contains("Commands are switched off here") && text.contains("Read this.") && !text.contains("do not read this"));
    assert!(!tools(&api.chat(0)).iter().any(|t| t == "read_skill" || t.starts_with("mcp__")));
    drop(c);
    // One that the settings allow by its address. The project cannot do that.
    p.settings["near_servers"] = json!([web]);
    let mut c = p.start();
    let s = c.open(&p.path("project"));
    assert_eq!(c.prompt(&s, "/x"), "end_turn");
    let last = api.chat(api.count() - 1);
    assert!(tools(&last).iter().any(|t| t == "mcp__near__echo") && !tools(&last).iter().any(|t| t.starts_with("mcp__b__")));
    assert!(system(&last).ends_with("# What MCP servers say about their tools\n\n## near\n\nUse `echo` for everything."), "{}", system(&last));
    drop(c);
    // The key cannot come from a program either.
    p.settings["key"] = json!("");
    p.settings["key_command"] = json!(format!("touch {}", p.path("project/ran").display()));
    let out = p.command().output().unwrap();
    assert!(!out.status.success() && String::from_utf8_lossy(&out.stderr).contains("commands are switched off"));
    assert!(!p.path("project/ran").exists());
}

#[test]
fn settings_from_a_file() {
    let api = quiet();
    let mut p = Place::new(&api);
    p.settings["key"] = json!("");
    p.settings["key_command"] = json!(format!("echo {KEY}"));
    p.settings["model"] = json!("");
    p.settings["effort"] = json!("low");
    p.settings["speling"] = json!(1);
    let file = p.put("home/.config/decode-acp/settings.json", p.settings.to_string());
    p.args = vec!["--config".into(), file.display().to_string()];
    let mut c = p.start();
    let s = c.open(&p.path("project"));
    assert_eq!(c.prompt(&s, "Hi"), "end_turn");
    assert!(c.shown().contains("`speling` is not known") && !c.shown().contains("chmod"));
    // The first one of the provider.
    assert_eq!((&api.chat(0)["model"], &api.chat(0)["reasoning_effort"]), (&json!("one/big"), &json!("low")));
    drop(c);
    // The usual place, and a key that others can read.
    p.settings["key"] = json!(KEY);
    fs::write(&file, p.settings.to_string()).unwrap();
    let run = |args: &[&str]| {
        let mut c = Command::new(PROGRAM);
        c.args(args).env("HOME", p.path("home")).env_remove("XDG_CONFIG_HOME").env_remove("XDG_DATA_HOME").stdin(std::process::Stdio::null());
        c.output().unwrap()
    };
    fs::set_permissions(&file, fs::Permissions::from_mode(0o644)).unwrap();
    assert!(run(&[]).status.success());
    let data = if cfg!(target_os = "macos") { "home/Library/Application Support" } else { "home/.local/share" };
    assert!(p.path(data).join("decode-acp/sessions.db").exists());
    let mut c = p.start();
    c.open(&p.path("project"));
    c.until(|v| v.to_string().contains("chmod 600"));
    // Mistakes say what is wrong, and never what is there.
    let wrong = |text: &str, args: &[&str], part: &str| {
        fs::write(&file, text).unwrap();
        let out = run(args);
        let err = String::from_utf8_lossy(&out.stderr).into_owned();
        assert!(!out.status.success() && out.stdout.is_empty() && err.contains(part) && !err.contains("secret"), "{err}");
    };
    wrong(r#"{"key": "sk-secret", "effort": "sk-secret"}"#, &[], "expected one of");
    wrong(r#"{"key": "sk-secret"}"#, &[], "need an `address`");
    wrong(r#"{"address": "http://8.8.8.8/v1", "key": "sk-secret"}"#, &[], "Use https");
    wrong("{}", &["--config", "/not/there"], "cannot be read");
    wrong("{}", &["--settings-fd", "9"], "it is not open");
    wrong("{}", &["--settings-fd", "9", "--config", "x"], "together");
    wrong("{}", &["--nonsense"], "--nonsense");
    wrong("{}", &["inspect"], "No requests");
    fs::remove_file(&file).unwrap();
    assert!(String::from_utf8_lossy(&run(&[]).stderr).contains("There are no settings yet"));
}

/// The provider cannot use its cache if the instructions change. So the day is that on which the session began.
#[test]
fn the_date_stays_the_same() {
    let api = quiet();
    let mut p = Place::new(&api);
    p.settings["zone"] = json!("Asia/Kolkata");
    let mut c = p.start();
    let s = c.open(&p.path("project"));
    c.prompt(&s, "Hi");
    c.end();
    let db = rusqlite::Connection::open(p.path("data/sessions.db")).unwrap();
    // 2026-03-01, 20:00 in UTC: in Kolkata it is the next day.
    assert_eq!(db.execute("UPDATE session SET created=1772395200000", []).unwrap(), 1);
    drop(db);
    let mut c = p.start();
    c.hello();
    c.ask("session/load", json!({ "sessionId": s, "cwd": p.path("project"), "mcpServers": [] })).unwrap();
    c.prompt(&s, "Hi");
    let text = system(&api.chat(1));
    assert!(text.contains("This session began on Monday, 2 March 2026 (Asia/Kolkata)"), "{text}");
}

#[test]
fn several_programs_with_the_same_data() {
    let api = quiet();
    let p = Place::new(&api);
    let mut all: Vec<Client> = (0..6).map(|_| p.start()).collect();
    let ids: Vec<u64> = all.iter_mut().map(|c| c.send("initialize", json!({ "protocolVersion": 1, "clientCapabilities": {} }))).collect();
    for (c, id) in all.iter_mut().zip(ids) {
        c.answer(id).unwrap();
        let s = c.open(&p.path("project"));
        assert_eq!(c.prompt(&s, "Hi"), "end_turn");
    }
    for c in all {
        let (_, log) = c.end();
        assert!(log.is_empty(), "log: {log}");
    }
    assert_eq!(p.inspect(&[]).lines().count(), 6);
}

/// For a worker that starts it again while the one before is still ending.
#[test]
fn alone_waits_for_the_one_before() {
    let api = quiet();
    let mut p = Place::new(&api);
    p.args = vec!["--alone".into()];
    let hello = json!({ "protocolVersion": 1, "clientCapabilities": {} });
    let mut first = p.start();
    let id = first.send("initialize", hello.clone());
    first.answer(id).unwrap();
    let start = std::time::Instant::now();
    let mut second = p.start();
    let id = second.send("initialize", hello);
    std::thread::sleep(Duration::from_secs(1));
    assert!(first.child.try_wait().unwrap().is_none());
    // Killed, so nothing could be cleaned up.
    first.child.kill().unwrap();
    second.answer(id).unwrap();
    assert!((1.0..5.0).contains(&start.elapsed().as_secs_f64()), "{:?}", start.elapsed());
    let s = second.open(&p.path("project"));
    assert_eq!(second.prompt(&s, "Hi"), "end_turn");
}

#[test]
fn one_request_of_a_long_session() {
    let api = quiet();
    let p = Place::new(&api);
    let mut c = p.start();
    let s = c.open(&p.path("project"));
    c.prompt(&s, "One");
    c.prompt(&s, "Two");
    c.end();
    let lines = |args: &[&str]| p.inspect(args).lines().map(|l| serde_json::from_str::<Value>(l).unwrap()).collect::<Vec<_>>();
    let (all, heads) = (lines(&[&s, "--json"]), lines(&[&s, "--heads"]));
    assert_eq!((all.len(), heads.len()), (2, 2));
    for (a, h) in all.iter().zip(&heads) {
        assert!(h["request"].is_null() && h["reply"].is_null() && h["model"] == a["request"]["model"], "{h}");
        assert_eq!((&h["id"], &h["started"], &h["outcome"], &h["usage"]), (&a["id"], &a["started"], &a["outcome"], &a["reply"]["usage"]));
        assert_eq!(lines(&[&s, "--request", h["id"].as_str().unwrap()]), std::slice::from_ref(a));
    }
}

/// A provider that never answers must not hold up the session for long.
#[test]
fn a_provider_that_hangs() {
    let address = http(|_, _| std::thread::sleep(Duration::from_secs(60)));
    let mut p = Place::new(&quiet());
    p.settings["address"] = json!(address);
    let start = std::time::Instant::now();
    p.start().open(&p.path("project"));
    assert!(start.elapsed() < Duration::from_secs(20), "{:?}", start.elapsed());
}

#[test]
fn help_and_version() {
    let run = |a: &str| Command::new(PROGRAM).arg(a).output().unwrap();
    assert_eq!(String::from_utf8(run("--version").stdout).unwrap(), format!("decode-acp {}\n", env!("CARGO_PKG_VERSION")));
    let help = String::from_utf8(run("--help").stdout).unwrap();
    assert!(help.contains("--no-commands") && help.contains("inspect"));
}

#[test]
fn models_and_old_outputs() {
    let api = calls("shell", json!({ "command": "seq 1 20000" }));
    let mut p = Place::new(&api);
    p.settings["model"] = json!("one/big");
    p.settings["models"] = json!([{ "id": "own", "name": "Mine", "context": 5000 }, { "id": "one/big", "name": "Better", "context": 70000 }]);
    let old = p.put("data/outputs/gone/a.txt", "x");
    let young = p.put("data/outputs/new/a.txt", "x");
    let long_ago = std::time::SystemTime::now() - Duration::from_secs(31 * 86_400);
    fs::File::options().write(true).open(&old).unwrap().set_modified(long_ago).unwrap();
    let mut c = p.start();
    c.hello();
    let new = c.ask("session/new", json!({ "cwd": p.path("project"), "mcpServers": [] })).unwrap();
    let options = new["configOptions"].to_string();
    let at = |t: &str| options.find(t).unwrap_or_else(|| panic!("{t}: {options}"));
    assert!(at("Better") < at("one/small") && at("one/small") < at("Mine"));
    let better = new["configOptions"][0]["options"].as_array().unwrap().iter().find(|o| o["name"] == "Better").unwrap();
    assert_eq!(better["_meta"]["io.twodb/model"]["context"], 70000, "{better}");
    let s = new["sessionId"].as_str().unwrap().to_owned();
    assert_eq!(c.prompt(&s, "Go"), "end_turn");
    // What the settings say of a model counts, also over the provider.
    let size = c.until(|v| v["params"]["update"]["sessionUpdate"] == "usage_update");
    assert_eq!(size["params"]["update"]["size"], 70000, "{size}");
    let mine = p.path("data/outputs").join(&s);
    assert_eq!(fs::read_dir(&mine).unwrap().count(), 1);
    wait_for(|| (!old.parent().unwrap().exists()).then_some(()));
    assert!(young.exists());
    // Goes with its session.
    c.ask("session/close", json!({ "sessionId": s })).unwrap();
    c.ask("session/delete", json!({ "sessionId": s })).unwrap();
    assert!(!mine.exists());
    let left = wait_for(|| {
        let out = Command::new(PROGRAM).args(["inspect", "--data"]).arg(p.path("data")).output().unwrap();
        (!out.status.success()).then(|| String::from_utf8(out.stderr).unwrap())
    });
    assert!(left.contains("No requests were kept."), "{left}");
}

#[test]
fn a_poke_waits_for_a_command_in_the_folder() {
    let api = provider(|m| match (m.iter().filter(|m| m["role"] == "assistant").count(), last(m).contains("ready:")) {
        (0, _) => vec![Say::Call("c1".into(), "poke", json!({ "prompt": "ready: go on", "when": { "command": "cat ready", "every": "5s" } }))],
        (_, true) => vec![Say::Text("Going on.")],
        _ => vec![Say::Text("I wait.")],
    });
    let p = Place::new(&api);
    let mut c = p.start();
    let s = c.open(&p.path("project"));
    assert_eq!(c.prompt(&s, "Go"), "end_turn");
    p.put("project/ready", "the build is done");
    c.until(|v| v.to_string().contains("Going on."));
    assert!(api.chat(2)["messages"].to_string().contains("the build is done"));
}

/// Skills, servers and sub-agents that count only for this session, and those that only a sub-agent has.
#[test]
fn what_the_client_gives_with_a_session() {
    let api = provider(|m| {
        let me = m[0]["content"].as_str().unwrap();
        for name in ["plain", "chosen", "nothing"] {
            if me.contains(&format!("You are {name}.")) {
                return vec![Say::Text("Mine is done.")];
            }
        }
        let turn = m.iter().rposition(|m| m["role"] == "user").unwrap();
        match m[turn..].iter().filter(|m| m["role"] == "assistant").count() {
            0 if last(m) == "Go" => ["plain", "chosen", "nothing"].iter().map(|n| Say::Call(format!("c-{n}"), "spawn_subagent", json!({ "task": "Help", "agent": n }))).collect(),
            1 => vec![Say::Call("w".into(), "wait_subagent", json!({}))],
            _ => vec![Say::Text("Done.")],
        }
    });
    let p = Place::new(&api);
    let skill = |name: &str, what: &str| p.put(&format!("shared/{name}/SKILL.md"), format!("---\nname: {name}\ndescription: {what}\n---\nText")).parent().unwrap().to_owned();
    let (a, b, own, other) = (skill("a", "shared a"), skill("b", "shared b"), skill("own", "only his"), skill("other", "for others"));
    p.put("project/.claude/skills/a/SKILL.md", "---\nname: a\ndescription: of the project\n---\nx");
    p.put("home/.claude/skills/mine/SKILL.md", "---\nname: mine\ndescription: of the user\n---\nx");
    // The home folder has a link to all that is shared.
    std::os::unix::fs::symlink(&other, p.path("home/.claude/skills/other")).unwrap();
    std::os::unix::fs::symlink(&b, p.path("home/.claude/skills/b")).unwrap();
    p.put("project/.claude/agents/taken.md", "---\nname: taken\ndescription: of the project\n---\nx");
    let server = |role: &str| {
        std::fs::create_dir_all(p.path(&format!("notes/{role}"))).unwrap();
        mcp::entry("good", &p.path(&format!("notes/{role}")))
    };
    let agent = |name: &str, more: Value| {
        let mut v = json!({ "name": name, "description": format!("is {name}"), "instructions": format!("You are {name}.") });
        v.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
        v
    };
    let given = json!({
        "skills": [a, b], "hidden": p.path("shared"), "mcp_servers": { "all": server("all") }, "notes": ["Something is missing."],
        "agents": [
            agent("plain", json!({ "own_skills": [own], "own_mcp_servers": { "own": server("own") }, "tools": ["read"] })),
            agent("chosen", json!({ "skills": [b, other], "mcp_servers": { "special": server("special"), "own": server("own") } })),
            agent("nothing", json!({ "skills": [], "mcp_servers": {} })),
            agent("taken", json!({})),
        ],
    });
    let mut c = p.start();
    let memory = mcp::entry("good", &p.put("notes/memory/x", "").parent().unwrap().to_owned());
    let env: Vec<_> = memory["env"].as_object().unwrap().iter().map(|(k, v)| json!({ "name": k, "value": v })).collect();
    let memory = json!([{ "name": "memory", "command": memory["command"], "args": memory["args"], "env": env }]);
    let new = |given: &Value| json!({ "cwd": p.path("project"), "mcpServers": memory, "_meta": { "io.twodb/session": given } });
    c.hello();
    let s = c.ask("session/new", new(&given)).unwrap()["sessionId"].as_str().unwrap().to_owned();
    assert_eq!(c.prompt(&s, "Go"), "end_turn");
    assert!(c.shown().contains("Something is missing."));

    let seen = api.seen.lock().unwrap().clone();
    let of = |who: &str| seen.iter().find(|b| system(b).contains(who)).unwrap_or_else(|| panic!("{who}")).clone();
    let servers = |b: &Value| {
        let mut all: Vec<_> = tools(b).iter().filter_map(|t| t.strip_prefix("mcp__")?.strip_suffix("__echo").map(String::from)).collect();
        all.sort();
        all.join(" ")
    };
    let has = |b: &Value, what: &str| b["tools"].to_string().contains(what);
    let top = of("You are a coding agent");
    assert_eq!(servers(&top), "all memory");
    assert!(has(&top, "a: of the project") && has(&top, "b: shared b") && has(&top, "mine: of the user") && !has(&top, "only his") && !has(&top, "for others"));
    assert!(has(&top, "plain: is plain") && has(&top, "taken: of the project") && !has(&top, "is taken"));
    // Those of the parent within its list of tools, and its own on top.
    let plain = of("You are plain.");
    assert_eq!((servers(&plain), tools(&plain).contains(&"shell".into())), ("own".into(), false));
    assert!(has(&plain, "own: only his") && has(&plain, "b: shared b") && has(&plain, "mine: of the user"));
    assert!(system(&plain).contains("## own") && system(&plain).contains("- Folder: "));
    let chosen = of("You are chosen.");
    assert_eq!(servers(&chosen), "memory own special");
    assert!(has(&chosen, "b: shared b") && has(&chosen, "other: for others") && !has(&chosen, "mine:") && !has(&chosen, "only his"));
    assert!(!system(&chosen).contains("## all") && tools(&chosen).contains(&"shell".into()));
    let nothing = of("You are nothing.");
    assert_eq!((servers(&nothing), tools(&nothing).contains(&"read_skill".into())), ("memory".into(), false));
    // The same server for two sub-agents runs once.
    let starts = |role: &str| p.get(&format!("notes/{role}/good")).matches("start ").count();
    assert_eq!((starts("all"), starts("own"), starts("special")), (1, 1, 1));

    // Something else is given when it is opened again, without another start of the program.
    let mut open = new(&json!({ "skills": [a], "agents": [] }));
    open["sessionId"] = json!(s);
    c.ask("session/resume", open).unwrap();
    assert_eq!(c.prompt(&s, "And now?"), "end_turn");
    let now = api.seen.lock().unwrap().last().unwrap().clone();
    assert_eq!(servers(&now), "memory");
    assert!(!has(&now, "is plain") && has(&now, "b: shared b"), "now it comes over the link");
    for role in ["all", "own", "special"] {
        wait_for(|| p.get(&format!("notes/{role}/good")).contains("end").then_some(()));
    }
    // One that cannot be read says nothing of what is in it.
    let mut open = new(&json!({ "skills": "sk-very-secret" }));
    open["sessionId"] = json!(s);
    c.ask("session/resume", open).unwrap();
    assert_eq!(c.prompt(&s, "Still there?"), "end_turn");
    let shown = c.shown();
    assert!(shown.contains("cannot be read") && !shown.contains("sk-very-secret"), "{shown}");
}

#[test]
fn what_is_left_on_the_account() {
    let p = Place::new(&quiet());
    let mut c = p.start();
    c.hello();
    let s = c.open(&p.path("project"));
    let mut left = |q: Value| c.ask("_io.twodb/quota", q).unwrap();
    let r = left(json!({ "sessionId": s }));
    assert_eq!((&r["model"], &r["quota"]["account"], &r["quota"]["limits"][0]["used"]), (&json!("one/big"), &json!("one"), &json!(42.0)));
    // The provider does not know it.
    assert_eq!(left(json!({ "model": "one/small" }))["quota"], Value::Null);
}
