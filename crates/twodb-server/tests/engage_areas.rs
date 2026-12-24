//! Calendar, contacts, SMS, search and settings of Engage in a real browser. See `engage.rs`.
mod common;
mod made_up;

#[tokio::test(flavor = "multi_thread")]
async fn the_other_areas() {
    made_up::in_a_browser("engage_areas.mjs").await;
}
