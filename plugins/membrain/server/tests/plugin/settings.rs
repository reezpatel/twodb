//! Prompts, skills and what else can be set.
use crate::{model::asked, *};

#[tokio::test]
async fn preference() {
    let t = T::new().await;
    let p = t.preference(|p| (p.instructions, p.language, p.closed_tools) = ("Call me Captain.".into(), "Hindi".into(), vec!["cord.*".into(), "cord.*".into()])).await;
    assert_eq!((p.revision, p.closed_tools.len()), (1, 1));
    let save = async |p: Preference| code(t.asha().call(SavePreference { preference: p }).await);
    assert_eq!(save(Preference { revision: 0, ..p.clone() }).await, "membrain.changed");
    for wrong in [
        Preference { zone: "Mars".into(), ..p.clone() },
        Preference { folder: "../x".into(), ..p.clone() },
        Preference { closed_tools: vec!["*".into()], ..p.clone() },
        Preference { machine: Some(Id::new()), ..p.clone() },
    ] {
        assert_eq!(save(wrong).await, "membrain.wrong");
    }
    t.say("say settings are read").await;
    let system = asked("say settings are read")[0]["messages"][0]["content"].as_str().unwrap().to_owned();
    assert!(system.contains("Call me Captain.") && system.contains("Write in Hindi."), "{system}");
    // Ben has his own.
    assert_eq!(t.who("ben").call(GetSettings {}).await.unwrap().preference.instructions, "");
}

#[tokio::test]
async fn prompts_and_skills() {
    let t = T::new().await;
    let prompt = PromptInfo { id: Id::new(), revision: 0, name: "greet".into(), description: "Greets".into(), text: "say Hello $1".into() };
    let saved = t.asha().call(SavePrompt { prompt: prompt.clone() }).await.unwrap();
    assert_eq!(saved.revision, 1);
    assert_eq!(code(t.asha().call(SavePrompt { prompt: PromptInfo { id: Id::new(), name: "Greet".into(), ..prompt.clone() } }).await), "membrain.wrong");
    assert_eq!(code(t.asha().call(SavePrompt { prompt: prompt.clone() }).await), "membrain.changed");
    assert_eq!(code(t.asha().call(SavePrompt { prompt: PromptInfo { id: Id::new(), name: "a b".into(), ..prompt.clone() } }).await), "membrain.wrong");
    t.say("/greet Ben").await;
    assert!(asked("/greet Ben")[0].to_string().contains("say Hello Ben"));

    let file = |path: &str| SkillFile { path: path.into(), text: "Dear all".into() };
    let skill = |files| SkillInfo { id: Id::new(), revision: 0, name: "mail".into(), description: "How to write mail".into(), text: "Be short.".into(), files, enabled: true };
    for path in ["../x", "/x", "a//b", "a\\b", ""] {
        assert_eq!(code(t.asha().call(SaveSkill { skill: skill(vec![file(path)]) }).await), "membrain.wrong", "{path}");
    }
    let s = t.asha().call(SaveSkill { skill: skill(vec![file("examples/one.md")]) }).await.unwrap();
    let all = t.say(&call("read_skill", json!({ "name": "mail" }))).await;
    assert!(all[0].text.contains("Be short.") && all[0].text.contains("examples/one.md"), "{}", all[0].text);
    let all = t.say(&call("read_skill_file", json!({ "skill": "mail", "path": "examples/one.md" }))).await;
    assert_eq!(all[0].text, "ok: Dear all");
    // Nobody else can delete it.
    t.who("ben").call(DeleteSkill { id: s.id }).await.unwrap();
    assert_eq!(t.asha().call(GetSettings {}).await.unwrap().skills.len(), 1);
    t.asha().call(DeleteSkill { id: s.id }).await.unwrap();
    assert!(t.asha().call(GetSettings {}).await.unwrap().skills.is_empty());
}

#[tokio::test]
async fn references() {
    let t = T::new().await;
    t.say(&format!("{}\nsay ok", call("spawn_niri", json!({ "name": "Benefits", "task": "say x", "reply": false })))).await;
    let found = t.asha().call(FindReferences { text: "BEN".into() }).await.unwrap();
    assert_eq!(found.iter().map(|r| (r.kind, &*r.name)).collect::<Vec<_>>(), [(ReferenceKind::Person, "ben"), (ReferenceKind::Niri, "Benefits")]);
    assert_eq!(t.who("ben").call(FindReferences { text: "benef".into() }).await.unwrap(), []);
}
