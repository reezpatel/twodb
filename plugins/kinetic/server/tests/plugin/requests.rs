use crate::*;

fn with(s: Step, c: Id<Credential>) -> Step {
    let Does::Http { method, url, headers, query, body, any_status, .. } = s.does else { panic!() };
    Step { does: Does::Http { method, url, headers, query, body, any_status, credential: Some(c) }, ..s }
}

#[tokio::test]
async fn what_is_sent() {
    let t = T::new().await;
    let s = does("ask", Does::Http {
        method: "POST".into(), url: t.world.url("/echo/{{ trigger.n }}"), headers: [("X-Name".into(), "{{ trigger.name }}".into())].into(), query: [("q".into(), "a b&{{ trigger.n }}".into())].into(),
        body: Some(Json(json!({ "n": "{{ trigger.n }}", "list": ["{{ trigger.name }}"] }))), credential: None, any_status: false,
    });
    let v = t.result(chain(vec![s]), json!({ "n": 5, "name": "Asha" })).await;
    let b = &v["body"];
    let body: Value = serde_json::from_str(b["body"].as_str().unwrap()).unwrap();
    assert_eq!((v["status"].clone(), b["path"].clone(), body), (json!(200), json!("/echo/5?q=a+b%265"), json!({ "n": 5, "list": ["Asha"] })));
    let head = b["head"].as_str().unwrap().to_lowercase();
    assert!(head.contains("x-name: asha") && head.contains("content-type: application/json") && head.contains("idempotency-key: "), "{head}");
}

#[tokio::test]
async fn answers() {
    let t = T::new().await;
    let failed = async |path: &str| {
        let id = t.published(chain(vec![http("ask", "GET", t.world.url(path))])).await;
        let run = t.start(id, Value::Null).await;
        t.jobs().await;
        let r = t.run(run).await;
        assert_eq!(r.state(), RunState::Failed);
        r.d.info.about.unwrap()
    };
    let e = failed("/missing").await;
    assert!(e.contains("404") && e.contains("nothing here"), "{e}");
    assert!(failed("/large").await.contains("1 MB"));
    assert!(failed("/circle").await.contains("again and again"));
    // Any status is fine.
    let mut s = http("ask", "GET", t.world.url("/missing"));
    if let Does::Http { any_status, .. } = &mut s.does {
        *any_status = true;
    }
    assert_eq!(t.result(chain(vec![s]), Value::Null).await["body"], json!("nothing here"));
    // A 303 becomes a GET.
    let v = t.result(chain(vec![http("ask", "POST", t.world.url("/moved"))]), Value::Null).await;
    assert_eq!(v["body"]["method"], "GET");
    // The own network.
    let id = t.published(chain(vec![http("ask", "GET", "http://192.168.1.1/".into())])).await;
    let run = t.start(id, Value::Null).await;
    t.jobs().await;
    assert_eq!(t.run(run).await.state(), RunState::Failed);
}

#[tokio::test]
async fn credentials() {
    let t = T::new().await;
    let save = |id, how, hosts: &[&str], secret: Option<&str>| SaveCredential { id, name: "Key".into(), how, hosts: hosts.iter().map(|h| h.to_string()).collect(), secret: secret.map(Into::into) };
    let c = Id::new();
    let here = format!("127.0.0.1:{}", t.world.port);
    refused(t.asha().call(save(c, How::Bearer, &[&here], None)).await, "kinetic.secret_needed");
    refused(t.asha().call(save(c, How::Bearer, &[], Some("s3cret-value"))).await, "kinetic.wrong");
    refused(t.asha().api_key().call(save(c, How::Bearer, &[&here], Some("s3cret-value"))).await, "interactive_only");
    t.asha().call(save(c, How::Bearer, &[&here], Some("s3cret-value"))).await.unwrap();
    // The answer repeats what was sent, but nobody sees the secret.
    let g = chain(vec![with(http("ask", "GET", t.world.url("/echo")), c)]);
    let id = t.published(g.clone()).await;
    let run = t.start(id, Value::Null).await;
    t.jobs().await;
    let r = t.run(run).await;
    assert!(t.world.last().head.contains("authorization: bearer s3cret-value"));
    let v = r.output("ask").await;
    assert!(v["body"]["head"].as_str().unwrap().contains("Bearer ***"), "{v}");
    let everything = t.k.workspace().transaction(|c| {
        let mut q = c.prepare("SELECT value FROM kinetic__value").map_err(Error::internal)?;
        let all: Vec<String> = q.query_map([], |r| r.get(0)).map_err(Error::internal)?.map(|v| v.unwrap()).collect();
        Ok::<_, Error>(all.join("\n"))
    });
    assert!(!everything.await.unwrap().contains("s3cret-value"));
    let all = t.asha().call(ListCredentials {}).await.unwrap();
    assert_eq!((all.len(), &all[0].used_by), (1, &vec![id]));
    assert!(!json!(all).to_string().contains("s3cret"));
    // Not after a redirect to another host.
    let v = t.result(chain(vec![with(http("ask", "GET", t.world.url("/other")), c)]), Value::Null).await;
    assert!(!t.world.last().head.contains("authorization") && t.world.last().path == "/echo", "{v}");
    // Not to another host at all, and changing the hosts needs the secret again.
    refused(t.asha().call(save(c, How::Bearer, &["example.com"], None)).await, "kinetic.secret_needed");
    t.asha().call(save(c, How::Bearer, &["example.com"], Some("s3cret-value"))).await.unwrap();
    let before = t.world.count("/echo");
    let run = t.start(id, Value::Null).await;
    t.jobs().await;
    let r = t.run(run).await;
    assert_eq!((r.state(), t.world.count("/echo")), (RunState::Failed, before));
    assert!(r.d.info.about.unwrap().contains("may not be sent"));
    // The other kinds.
    t.asha().call(save(c, How::Basic { user: "asha".into() }, &[&here], Some("s3cret-value"))).await.unwrap();
    let v = t.result(g.clone(), Value::Null).await;
    assert!(t.world.last().head.contains("authorization: basic yxnoytpzm2nyzxqtdmfsdwu="));
    assert!(v["body"]["head"].as_str().unwrap().contains("Basic ***"));
    t.asha().call(save(c, How::Header { name: "X-Key".into() }, &[&here], Some("s3cret-value"))).await.unwrap();
    t.result(g.clone(), Value::Null).await;
    assert!(t.world.last().head.contains("x-key: s3cret-value"));
    // One for code is never sent, which publishing says.
    t.asha().call(save(c, How::Plain, &[], Some("s3cret-value"))).await.unwrap();
    let w = t.asha().call(GetWorkflow { id }).await.unwrap();
    assert!(w.problems.iter().any(|p| p.field.as_deref() == Some("credential") && p.stops));
    t.asha().call(DeleteCredential { id: c }).await.unwrap();
    refused(t.asha().call(Publish { id, revision: w.revision, note: String::new() }).await, "kinetic.has_problems");
}
