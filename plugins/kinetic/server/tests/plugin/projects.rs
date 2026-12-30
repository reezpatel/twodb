//! Projects keep their folders and workflows together, also those from before there were any.
use crate::*;

#[tokio::test]
async fn moving_and_deleting() {
    let t = T::new().await;
    let folder = Id::new();
    t.asha().call(SaveFolder { id: folder, project: t.project, parent: None, name: "F".into() }).await.unwrap();
    let id = t.published(chain(vec![does("wait", Does::Wait { until: Until::Seconds { seconds: "600".into() } })])).await;
    let w = t.asha().call(ChangeWorkflow { id, name: "W".into(), description: String::new(), project: t.project, folder: Some(folder) }).await.unwrap();
    assert_eq!((w.project, w.folder), (t.project, Some(folder)));
    let run = t.start(id, Value::Null).await;
    t.jobs().await;
    // Another space takes all of it along. Its name can stay.
    let (work, home) = (t.k.space("Work").await, t.k.space("Home").await);
    let at_home = t.k.as_user("asha").in_space("Home");
    t.asha().call(SaveProject { id: t.project, name: "Moved".into(), space: home }).await.unwrap();
    let there = at_home.call(Start {}).await.unwrap();
    assert_eq!((there.projects[0].space, there.folders.len(), there.workflows[0].space), (home, 1, home));
    let here = t.asha().call(Start {}).await.unwrap();
    assert_eq!((here.projects.len(), here.folders.len(), here.workflows.len()), (0, 0, 0));
    // A copy is beside it, and a file goes where it is told.
    let copy = t.asha().call(CopyWorkflow { id, to: Id::new() }).await.unwrap().info;
    assert_eq!((copy.project, copy.space, copy.folder), (t.project, home, Some(folder)));
    let other = Id::new();
    t.asha().call(SaveProject { id: other, name: "Other".into(), space: work }).await.unwrap();
    refused(t.asha().call(CreateWorkflow { id: Id::new(), name: "X".into(), project: other, folder: Some(folder), template: None }).await, "kinetic.wrong");
    refused(t.asha().call(CreateWorkflow { id: Id::new(), name: "X".into(), project: Id::new(), folder: None, template: None }).await, "kinetic.wrong");
    refused(t.asha().call(SaveProject { id: other, name: " ".into(), space: work }).await, "kinetic.wrong");
    let stays = Id::new();
    t.asha().call(CreateWorkflow { id: stays, name: "Stays".into(), project: other, folder: None, template: None }).await.unwrap();
    refused(t.asha().api_key().call(DeleteProject { id: t.project }).await, "interactive_only");
    t.asha().call(DeleteProject { id: t.project }).await.unwrap();
    t.jobs().await;
    refused(t.asha().call(GetRun { id: run }).await, "kinetic.missing");
    refused(t.asha().call(GetWorkflow { id }).await, "kinetic.missing");
    let left = at_home.call(Start {}).await.unwrap();
    assert_eq!((left.projects.len(), left.folders.len(), left.workflows.len()), (0, 0, 0));
    assert_eq!(t.asha().call(GetWorkflow { id: stays }).await.unwrap().info.name, "Stays");
    // The space of a project goes with all that is in it.
    t.k.workspace().delete_space(user("the owner"), work).await.unwrap();
    t.jobs().await;
    assert_eq!(at_home.call(Start {}).await.unwrap().projects.len(), 0);
    refused(t.asha().in_space("Home").call(GetWorkflow { id: stays }).await, "kinetic.missing");
}

/// The tables as they were before, with what was in them.
const BEFORE: &str = "
    DROP INDEX _kernel_kinetic__folder_by_project_id;
    DROP INDEX _kernel_kinetic__workflow_by_project_id;
    ALTER TABLE kinetic__folder DROP COLUMN project_id;
    ALTER TABLE kinetic__workflow DROP COLUMN project_id;
    DROP TABLE kinetic__project;
    DROP TABLE kinetic__project__space;
    UPDATE _kernel_migration SET done = 0 WHERE plugin = 'kinetic';";

#[tokio::test]
async fn from_before() {
    let folder = tempfile::tempdir().unwrap();
    let start = async || {
        TestKernel::start_in(folder.path(), |k| k.plugin::<tworouter::TwoRouter>().plugin::<decode::Decode>().plugin::<dispatch::Dispatch>().plugin::<tacktick::Tacktick>().plugin::<cord::Cord>().plugin::<Kinetic>()).await
    };
    let (outer, inner, loose, home_one) = (Id::new(), Id::new(), Id::new(), Id::new());
    let k = start().await;
    let asha = k.as_user("asha").in_space("Work");
    asha.call(Start {}).await.unwrap();
    let (work, home) = (k.space("Work").await, k.space("Home").await);
    k.space("Unused").await;
    let (a, b) = (Id::new(), Id::new());
    asha.call(SaveProject { id: a, name: "Gone".into(), space: work }).await.unwrap();
    asha.call(SaveProject { id: b, name: "Gone".into(), space: home }).await.unwrap();
    asha.call(SaveFolder { id: outer, project: a, parent: None, name: "Outer".into() }).await.unwrap();
    asha.call(SaveFolder { id: inner, project: a, parent: Some(outer), name: "Inner".into() }).await.unwrap();
    let filed = Id::new();
    for (id, project, folder) in [(filed, a, Some(inner)), (loose, a, None), (home_one, b, None)] {
        asha.call(CreateWorkflow { id, name: "W".into(), project, folder, template: None }).await.unwrap();
    }
    let _ = k.run_jobs().await;
    k.workspace().transaction(|c| c.execute_batch(BEFORE).map_err(Error::internal)).await.unwrap();
    drop(asha);
    drop(k);

    let k = start().await;
    let asha = k.as_user("asha").in_space("Work");
    let o = asha.call(Start {}).await.unwrap();
    assert_eq!(o.projects.iter().map(|p| (&*p.name, p.space)).collect::<Vec<_>>(), [("Work", work)]);
    let project = o.projects[0].id;
    assert!(o.folders.len() == 2 && o.folders.iter().all(|f| f.project == project));
    assert_eq!(o.folders.iter().find(|f| f.id == inner).unwrap().parent, Some(outer));
    let of = |id| o.workflows.iter().find(|w| w.id == id).unwrap();
    assert_eq!((of(filed).project, of(filed).folder, of(loose).folder, o.workflows.len()), (project, Some(inner), None, 2));
    let there = k.as_user("asha").in_space("Home").call(Start {}).await.unwrap();
    assert_eq!((&*there.projects[0].name, there.workflows[0].id, there.workflows[0].project), ("Home", home_one, there.projects[0].id));
    // They work like all others.
    asha.call(SaveProject { id: project, name: "Named".into(), space: home }).await.unwrap();
    assert_eq!(k.as_user("asha").in_space("Home").call(Start {}).await.unwrap().workflows.len(), 3);
    // Only once: what was named stays so.
    drop(asha);
    drop(k);
    let k = start().await;
    let names: Vec<_> = k.as_user("asha").in_space("Home").call(Start {}).await.unwrap().projects.into_iter().map(|p| p.name).collect();
    assert_eq!(names, ["Home", "Named"]);
}
