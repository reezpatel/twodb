# twodb-sdk-test

Runs plugins inside a test, without a server.

```rust,ignore
#[tokio::test]
async fn creates_an_item() {
    let t = TestKernel::start(|k| k.plugin::<Example>()).await;
    let asha = t.as_user("asha").in_space("work");

    let item = asha.call(CreateItem { title: "Hi".into() }).await.unwrap();
    assert_eq!(item.title, "Hi");

    let e = asha.call(CreateItem { title: String::new() }).await.unwrap_err();
    assert_eq!(e.code, "example.title_empty");
}
```

| Call as | How |
|---|---|
| An app: through JSON, public methods only | `t.as_user("asha")` |
| The owner of the workspace | `t.as_owner()` |
| A super admin who has just signed in | `t.as_user("asha").super_admin()` |
| A script with an API key | `t.as_user("asha").api_key()` |
| For a method with `stream` | `.stream(request)` instead of `.call(request)`: all pieces, and how it ended |
| With selected spaces | `.in_space("work")`; repeat it for several |
| From inside the server, to reach internal methods | `t.as_user("asha").inside()` |
| The server's own work, without a user | `t.as_system()` |

An app that works offline:

```rust,ignore
let mut phone = t.device::<example_api::Contract>("asha").await;
phone.sync().await;
phone.insert(&item, &[t.space("work").await]);        // offline
phone.run("UPDATE example__item SET title = 'New'");  // or SQL
let report = phone.sync().await;                      // `report.refused` has what was not allowed
let items: Vec<ItemRow> = phone.all();
```

`t.device_with("asha", "0.1.0", &[..])` is an app of another version. `phone.limit(&["example"], &["example__item"])` makes it sync with a key that has limits.

- `start` fails the test if the plugins do not fit together. Add every plugin that is required.
- Users become members and spaces are created when a test first names them. `user("asha")` and `t.space("work").await` give their ids.
- Each test has its own workspace in a temporary folder.
- **Nothing runs in the background.** `t.run_jobs().await` runs all jobs, events and schedules that are due, and gives back what went wrong. `t.wait(time)` lets time pass first. Workers do not run.
- `t.kernel().pushed()` gives all notifications of plugins. None is sent.
- `t.emitted::<ItemCreated>().await` gives all events of a type, also if no plugin listens.
- Files are kept in memory. `t.files().upload(&link, bytes)` and `t.files().download(&link)` do what an app does.
- `t.workspace()` gives the workspace, and `t.kernel()` gives the kernel itself, e.g. to send raw JSON.
