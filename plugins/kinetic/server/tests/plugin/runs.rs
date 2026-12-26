use crate::*;

#[tokio::test]
async fn a_chain() {
    let t = T::new().await;
    let g = chain(vec![
        set("a", json!({ "n": "{{ trigger.n + 1 }}", "text": "Hi {{ trigger.name }}" })),
        set("b", json!({ "twice": "{{ steps.a.n * 2 }}", "all": "{{ steps.a }}", "flow": "{{ run.workflow.name }}" })),
    ]);
    let v = t.result(g, json!({ "n": 1, "name": "Asha" })).await;
    assert_eq!(v, json!({ "twice": 4, "all": { "n": 2, "text": "Hi Asha" }, "flow": "Test" }));
}

#[tokio::test]
async fn ways_and_merge() {
    let t = T::new().await;
    let steps = vec![
        does("big", Does::If { test: "trigger.n > 10".into() }),
        set("yes", json!("big")),
        set("no", json!("small")),
        does("sort", Does::Switch { cases: vec![Case { name: "one".into(), test: "trigger.n == 1".into() }, Case { name: "two".into(), test: "{{ trigger.n == 2 }}".into() }] }),
        set("other", json!(["x"])),
        does("all", Does::Merge { how: Merge::Together }),
    ];
    let lines = vec![
        line("start", None, "_big"), line("_big", Some("true"), "_yes"), line("_big", Some("false"), "_no"), line("start", None, "_sort"), line("_sort", Some("otherwise"), "_other"),
        line("_yes", None, "_all"), line("_no", None, "_all"), line("_other", None, "_all"),
    ];
    let g = Graph { triggers: vec![by_hand()], steps, lines, notes: vec![] };
    assert_eq!(t.result(g.clone(), json!({ "n": 11 })).await, json!({ "yes": "big", "other": ["x"] }));
    assert_eq!(t.result(g.clone(), json!({ "n": 2 })).await, json!({ "no": "small" }));
    let mut list = g.clone();
    list.steps[5].does = Does::Merge { how: Merge::List };
    assert_eq!(t.result(list.clone(), json!({ "n": 5 })).await, json!(["small", "x"]));
    list.steps[5].does = Does::Merge { how: Merge::First };
    assert_eq!(t.result(list, json!({ "n": 5 })).await, json!("small"));
}

#[tokio::test]
async fn loops() {
    let t = T::new().await;
    for at_once in [1, 3, 10] {
        let g = chain(vec![
            for_each("each", "{{ trigger.rows }}", at_once, None),
            inside("each", for_each("cells", "{{ entry }}", at_once, Some("{{ steps.cell.v }}"))),
            Step { inside: Some("_cells".into()), ..set("cell", json!({ "v": "{{ loops.each.round }}{{ round }}={{ entry }}" })) },
            set("end", json!("{{ steps.each }}")),
        ]);
        let v = t.result(g, json!({ "rows": [["a", "b"], [], ["c"], ["d", "e", "f"]] })).await;
        assert_eq!(v, json!([["00=a", "01=b"], [], ["20=c"], ["30=d", "31=e", "32=f"]]));
    }
}
#[tokio::test]
async fn a_loop_with_two_ends_and_a_missing_way() {
    let t = T::new().await;
    let mut g = chain(vec![
        for_each("each", "{{ range(3) | list }}", 2, None),
        inside("each", does("odd", Does::If { test: "entry is odd".into() })),
        inside("each", set("a", json!("{{ entry }}"))),
        inside("each", set("b", json!("even"))),
        set("end", json!("{{ steps.each }}")),
    ]);
    g.lines.extend([line("_odd", Some("true"), "_a"), line("_odd", Some("false"), "_b")]);
    assert_eq!(t.result(g, Value::Null).await, json!(["even", 1, "even"]));
}
#[tokio::test]
async fn too_many_rounds_and_no_list() {
    let t = T::new().await;
    for (list, why) in [("{{ range(1001) | list }}", "1000 rounds"), ("{{ 5 }}", "no list")] {
        let id = t.published(chain(vec![for_each("each", list, 1, None), inside("each", set("a", json!(1)))])).await;
        let run = t.start(id, Value::Null).await;
        t.jobs().await;
        let r = t.run(run).await;
        assert_eq!(r.state(), RunState::Failed);
        assert!(r.d.info.about.as_ref().unwrap().contains(why), "{:?}", r.d.info);
        assert_eq!(r.d.info.step.as_deref(), Some("_each"));
    }
}

#[tokio::test]
async fn failures() {
    let t = T::new().await;
    let fails = |f| Step { if_failed: f, ..does("bad", Does::Fail { text: "No {{ trigger.n }}".into() }) };
    // Stops.
    let mut g = chain(vec![fails(IfFailed::Stop), does("wait", Does::Wait { until: Until::Seconds { seconds: "60".into() } })]);
    g.lines[1].from = "start".into();
    let id = t.published(g).await;
    let run = t.start(id, json!({ "n": 7 })).await;
    t.jobs().await;
    let r = t.run(run).await;
    assert_eq!((r.state(), r.d.info.about.as_deref(), r.step("wait").state != StepState::Done), (RunState::Failed, Some("No 7"), true));
    // Goes on.
    assert_eq!(t.result(chain(vec![fails(IfFailed::GoOn), set("after", json!("{{ steps.bad.error }}"))]), json!({ "n": 7 })).await, json!("No 7"));
    // The other way.
    let mut g = chain(vec![fails(IfFailed::OtherWay), set("after", json!("{{ steps.bad.error }}"))]);
    g.lines[1].way = Some("failed".into());
    assert_eq!(t.result(g, json!({ "n": 8 })).await, json!("No 8"));
    // A missing field is an error with its place.
    let id = t.published(chain(vec![set("a", json!({ "x": "{{ trigger.nothing }}" }))])).await;
    let run = t.start(id, json!({})).await;
    t.jobs().await;
    assert!(t.run(run).await.step("a").error.as_ref().unwrap().contains("x: {{ trigger.nothing }}"));
}

#[tokio::test]
async fn it_is_tried_again() {
    let t = T::new().await;
    let s = Step { tries: 2, ..http("ask", "GET", t.world.url("/shaky")) };
    let id = t.published(chain(vec![s])).await;
    let run = t.start(id, Value::Null).await;
    t.jobs().await;
    let r = t.run(run).await;
    let s = r.step("ask");
    assert_eq!((s.state, s.tries, t.world.count("/shaky")), (StepState::Ready, 1, 1));
    assert!(s.error.as_ref().unwrap().contains("it is down"));
    t.pass(11).await;
    assert_eq!(t.world.count("/shaky"), 2);
    t.pass(61).await;
    let r = t.run(run).await;
    assert_eq!((r.state(), r.output("ask").await["body"].clone()), (RunState::Done, json!({ "count": 3 })));

    // As long as the server asks for.
    let id = t.published(chain(vec![Step { tries: 1, ..http("ask", "GET", t.world.url("/later")) }])).await;
    let run = t.start(id, Value::Null).await;
    t.jobs().await;
    t.pass(60).await;
    assert_eq!(t.world.count("/later"), 1);
    t.pass(45).await;
    assert_eq!(t.run(run).await.state(), RunState::Done);
}

#[tokio::test]
async fn waiting() {
    let t = T::new().await;
    let g = chain(vec![does("wait", Does::Wait { until: Until::Seconds { seconds: "{{ trigger.n * 60 }}".into() } }), set("end", json!("over"))]);
    let id = t.published(g).await;
    let run = t.start(id, json!({ "n": 5 })).await;
    t.jobs().await;
    let r = t.run(run).await;
    assert_eq!((r.state(), r.d.info.step.as_deref()), (RunState::Waiting, Some("_wait")));
    t.pass(4 * 60).await;
    assert_eq!(t.run(run).await.state(), RunState::Waiting);
    t.pass(2 * 60).await;
    assert_eq!(t.run(run).await.state(), RunState::Done);
}

#[tokio::test]
async fn approvals() {
    let t = T::new().await;
    let ask = does("ask", Does::Approval { text: "Send {{ trigger.n }}?".into(), tell: vec![user("ben")], seconds: Some(3600) });
    let mut g = chain(vec![ask, set("yes", json!("{{ steps.ask.note }}")), set("no", json!("rejected")), set("late", json!("late"))]);
    g.lines = vec![line("start", None, "_ask"), line("_ask", None, "_yes"), line("_ask", Some("rejected"), "_no"), line("_ask", Some("late"), "_late")];
    let id = t.published(g).await;
    for (yes, step) in [(true, "yes"), (false, "no")] {
        let run = t.start(id, json!({ "n": 3 })).await;
        t.jobs().await;
        assert_eq!(t.run(run).await.state(), RunState::Waiting);
        let open = t.who("ben").call(ListApprovals { open: true, before: None }).await.unwrap();
        assert_eq!((open.len(), &*open[0].text), (1, "Send 3?"));
        assert_eq!(t.who("ben").call(Start {}).await.unwrap().approvals, 1);
        let a = open[0].id;
        refused(t.asha().api_key().call(AnswerApproval { id: a, yes, note: String::new() }).await, "interactive_only");
        t.who("ben").call(AnswerApproval { id: a, yes, note: "fine".into() }).await.unwrap();
        refused(t.asha().call(AnswerApproval { id: a, yes: !yes, note: String::new() }).await, "kinetic.answered");
        t.jobs().await;
        let r = t.run(run).await;
        assert_eq!((r.state(), r.step(step).state), (RunState::Done, StepState::Done));
        assert_eq!(r.output("ask").await["by"]["name"], "ben");
    }
    // The first told Ben, and only him.
    let told: Vec<_> = t.k.kernel().pushed().into_iter().filter(|p| p.plugin == "kinetic").collect();
    assert!(told.len() == 2 && told.iter().all(|p| p.user == user("ben") && p.body["page"].as_str().unwrap().starts_with("/approvals/")), "{told:?}");
    let run = t.start(id, json!({ "n": 4 })).await;
    t.jobs().await;
    t.pass(3601).await;
    let r = t.run(run).await;
    assert_eq!((r.state(), r.step("late").state), (RunState::Done, StepState::Done));
    assert_eq!(t.asha().call(ListApprovals { open: true, before: None }).await.unwrap().len(), 0);
}

#[tokio::test]
async fn one_after_the_other() {
    let t = T::new().await;
    let g = chain(vec![does("wait", Does::Wait { until: Until::Seconds { seconds: "60".into() } })]);
    let id = t.published(g.clone()).await;
    let runs = [t.start(id, json!(1)).await, t.start(id, json!(2)).await, t.start(id, json!(3)).await];
    t.jobs().await;
    let states = async || {
        let mut all = vec![];
        for r in runs {
            all.push(t.run(r).await.state());
        }
        all
    };
    use RunState::*;
    assert_eq!(states().await, [Waiting, Queued, Queued]);
    t.pass(61).await;
    assert_eq!(states().await, [Done, Waiting, Queued]);
    // A stopped one makes room, too.
    t.asha().call(StopRun { id: runs[1] }).await.unwrap();
    t.jobs().await;
    assert_eq!(states().await, [Done, Stopped, Waiting]);
    refused(t.asha().call(StopRun { id: runs[1] }).await, "kinetic.over");

    let id = t.create_with(g, Rules { too_many: TooMany::LeaveOut, at_once: 2, ..Rules::default() }).await;
    t.publish("asha", id).await;
    t.start(id, json!(1)).await;
    t.start(id, json!(2)).await;
    refused(t.asha().call(StartRun { id: Id::new(), workflow: id, input: Json(Value::Null), draft: false, trigger: None }).await, "kinetic.too_many");
}

#[tokio::test]
async fn a_run_ends_in_time() {
    let t = T::new().await;
    let g = chain(vec![does("wait", Does::Wait { until: Until::Seconds { seconds: "6000".into() } })]);
    let id = t.create_with(g, Rules { time_limit: 600, ..Rules::default() }).await;
    t.publish("asha", id).await;
    let run = t.start(id, Value::Null).await;
    t.jobs().await;
    t.pass(601).await;
    let r = t.run(run).await;
    assert_eq!((r.state(), r.step("wait").state), (RunState::Failed, StepState::Stopped));
}

#[tokio::test]
async fn workflows_call_each_other() {
    let t = T::new().await;
    let inner = t.published(chain(vec![set("a", json!({ "got": "{{ trigger.n }}" }))])).await;
    let call = |id, wait| does("other", Does::Workflow { workflow: id, input: Json(json!({ "n": "{{ trigger.n }}" })), wait });
    let v = t.result(chain(vec![call(inner, true), set("end", json!("{{ steps.other.got }}"))]), json!({ "n": 9 })).await;
    assert_eq!(v, json!(9));
    let v = t.result(chain(vec![call(inner, false)]), json!({ "n": 9 })).await;
    assert!(v["run"].is_string());
    // One that fails.
    let bad = t.published(chain(vec![does("bad", Does::Fail { text: "broken".into() })])).await;
    let id = t.published(chain(vec![call(bad, true)])).await;
    let run = t.start(id, json!({ "n": 1 })).await;
    t.jobs().await;
    assert!(t.run(run).await.d.info.about.unwrap().contains("broken"));
    // Itself: it ends by itself.
    let id = t.create(chain(vec![set("x", json!(1))])).await;
    let w = t.asha().call(GetWorkflow { id }).await.unwrap();
    t.asha().call(SaveDraft { id, revision: w.revision, graph: chain(vec![call(id, false)]), rules: Rules { at_once: 20, ..Rules::default() } }).await.unwrap();
    t.publish("asha", id).await;
    t.start(id, json!({ "n": 1 })).await;
    t.jobs().await;
    let runs = t.runs(id).await;
    assert_eq!((runs.len(), runs.iter().filter(|r| r.state == RunState::Failed).count()), (5, 1));
    // Stopping the first one stops what it waits for.
    let slow = t.published(chain(vec![does("wait", Does::Wait { until: Until::Seconds { seconds: "60".into() } })])).await;
    let id = t.published(chain(vec![call(slow, true)])).await;
    let run = t.start(id, json!({ "n": 1 })).await;
    t.jobs().await;
    let child = t.run(run).await.step("other").child.unwrap();
    assert_eq!(t.run(child).await.state(), RunState::Waiting);
    t.asha().call(StopRun { id: run }).await.unwrap();
    assert_eq!(t.run(child).await.state(), RunState::Stopped);
}

#[tokio::test]
async fn again() {
    let t = T::new().await;
    let count = |name: &str| http(name, "POST", t.world.url(&format!("/count-{name}")));
    let mut g = chain(vec![
        count("first"),
        for_each("each", "{{ range(4) | list }}", 2, None),
        inside("each", http("ask", "GET", t.world.url("/{{ 'shaky' if round == 2 else 'count' }}-{{ round }}"))),
        inside("each", set("got", json!("{{ round }}"))),
        set("end", json!("{{ steps.each }}")),
    ]);
    g.lines.push(line("_ask", None, "_got"));
    let id = t.published(g).await;
    let mut run = t.start(id, Value::Null).await;
    t.jobs().await;
    for _ in 0..2 {
        assert_eq!(t.run(run).await.state(), RunState::Failed);
        let new = Id::new();
        for _ in 0..2 {
            // The same id starts one only.
            t.asha().call(RunAgain { id: run, new, from_failed: true }).await.unwrap();
        }
        t.jobs().await;
        run = new;
    }
    let r = t.run(run).await;
    assert_eq!((r.state(), r.output("end").await), (RunState::Done, json!([0, 1, 2, 3])), "{:?}", r.d);
    assert!(r.step("first").copied && !r.step("end").copied);
    assert_eq!((t.world.count("/count-first"), t.world.count("/count-0"), t.world.count("/shaky-2")), (1, 1, 3));
    // From the start, everything again.
    let new = Id::new();
    t.asha().call(RunAgain { id: run, new, from_failed: false }).await.unwrap();
    t.jobs().await;
    assert_eq!((t.run(new).await.state(), t.world.count("/count-first")), (RunState::Done, 2));
}

#[tokio::test]
async fn failures_are_told() {
    let t = T::new().await;
    let chat = t.asha().call(cord_api::OpenDirect { user: user("ben") }).await.unwrap().chat.id;
    let rules = Rules { if_failed: IfRunFails { push: vec![user("ben")], chat: Some(Id::from_bytes(chat.to_bytes())) }, at_once: 20, ..Rules::default() };
    let id = t.create_with(chain(vec![does("bad", Does::Fail { text: "broken".into() })]), rules).await;
    t.publish("asha", id).await;
    for _ in 0..19 {
        t.start(id, Value::Null).await;
    }
    t.jobs().await;
    let told = || t.k.kernel().pushed().into_iter().filter(|p| p.plugin == "kinetic" && p.user == user("ben")).count();
    // Once in an hour.
    assert_eq!(told(), 1);
    let all = t.who("ben").call(cord_api::ListMessages { chat, thread: None, before: None, after: None, around: None, count: 10 }).await.unwrap().messages;
    assert_eq!((all.len(), all[0].message.sender_id, all[0].message.text.contains("broken")), (1, user("asha"), true));
    // The 20th switches it off.
    t.start(id, Value::Null).await;
    t.jobs().await;
    let w = t.asha().call(GetWorkflow { id }).await.unwrap().info;
    assert!(!w.active && w.paused.unwrap().contains("20 runs"));
    refused(t.asha().call(StartRun { id: Id::new(), workflow: id, input: Json(Value::Null), draft: false, trigger: None }).await, "kinetic.switched_off");
    t.asha().call(SetActive { id, active: true }).await.unwrap();
}

#[tokio::test]
async fn old_runs_go() {
    let t = T::new().await;
    let id = t.create_with(chain(vec![set("a", json!(1))]), Rules { keep: 7, ..Rules::default() }).await;
    t.publish("asha", id).await;
    for _ in 0..3 {
        t.start(id, Value::Null).await;
    }
    t.jobs().await;
    t.pass(5 * 24 * 3600).await;
    t.start(id, Value::Null).await;
    t.jobs().await;
    assert_eq!(t.runs(id).await.len(), 4);
    t.pass(3 * 24 * 3600).await;
    assert_eq!(t.runs(id).await.len(), 1);
}

#[tokio::test]
async fn live() {
    let t = T::new().await;
    let id = t.published(chain(vec![set("a", json!(1))])).await;
    let run = Id::new();
    let watch = async {
        let asha = t.asha();
        tokio::time::timeout(Duration::from_secs(3), asha.stream(WatchRuns { run: None })).await
    };
    // The stream itself has no end, so only that it begins and does not fail.
    let (r, _) = tokio::join!(watch, async {
        t.asha().call(StartRun { id: run, workflow: id, input: Json(Value::Null), draft: false, trigger: None }).await.unwrap();
        t.jobs().await;
    });
    assert!(r.is_err(), "it ended");
}
