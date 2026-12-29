//! Fincal's native app: local calls are answered by fincal-client; sync is handled by twodb-app.
use fincal_client::{Fincal, api::ListSuggestions, settings};
use serde_json::Value;
use std::sync::Arc;
use twodb_app::{Kind, Pending, Plugin, client::Workspace, window::Window};
use twodb_contract::{Result, SpaceId};

const ALL: &[&str] = &[
    "fincal__account",
    "fincal__reconciliation",
    "fincal__transaction",
    "fincal__transaction_tag",
    "fincal__transaction_field",
    "fincal__transaction_file",
    "fincal__category",
    "fincal__payee",
    "fincal__repeat",
    "fincal__budget",
    "fincal__envelope",
    "fincal__envelope_entry",
    "fincal__goal",
    "fincal__goal_entry",
    "fincal__holding",
    "fincal__trade",
    "fincal__holding_value",
    "fincal__loan",
    "fincal__instrument",
    "fincal__net_worth",
    "fincal__plan",
    "fincal__suggestion",
    "fincal__preference",
    "fincal__setting",
];

pub const KIND: Kind = Kind {
    plugin: "fincal",
    name: "Fincal",
    link: "twodb-fincal://signed-in",
    links: &["/engage/"],
    areas: &[
        ("accounts", ALL),
        ("transactions", ALL),
        ("planning", ALL),
        ("wealth", ALL),
        ("reports", ALL),
        ("suggestions", ALL),
        ("settings", ALL),
    ],
    settings,
    open: |workspace| Arc::new(Here(Fincal::new(workspace))),
};

struct Here(Fincal);
impl Plugin for Here {
    fn workspace(&self) -> &Workspace {
        self.0.workspace()
    }
    fn call<'a>(&'a self, method: &'a str, params: Value, spaces: &'a [SpaceId]) -> Pending<'a, Result<Value>> {
        Box::pin(async move { self.0.call_json_in(method, params, spaces).await })
    }
    fn run(self: Arc<Self>, out: twodb_app::Outside) -> Pending<'static, ()> {
        Box::pin(async move {
            let mut changes = match self.0.workspace().watch(&["fincal__suggestion"]) {
                Ok(w) => w,
                Err(_) => return,
            };
            loop {
                let page = self.0.suggestions(ListSuggestions { state: "waiting".into(), after: None, count: 1 }).await;
                if let Ok(page) = page {
                    out.badge(page.total as u32);
                }
                if changes.next().await.is_none() {
                    break;
                }
            }
        })
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    Window { kind: KIND, menu: &[] }.run(tauri::generate_context!())
}
