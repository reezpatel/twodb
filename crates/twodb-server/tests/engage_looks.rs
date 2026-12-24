//! How all screens of Engage look: measured in a real browser, wide and as small as a phone. See `engage.rs`.
mod common;
mod made_up;

#[tokio::test(flavor = "multi_thread")]
async fn all_screens() {
    made_up::in_a_browser("engage_looks.mjs").await;
}
