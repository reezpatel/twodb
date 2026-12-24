//! Nothing that was written in Engage gets lost, and undo works, whatever happens. See `engage.rs`.
mod common;
mod made_up;

#[tokio::test(flavor = "multi_thread")]
async fn nothing_that_was_written_is_lost() {
    made_up::in_a_browser("engage_unsaved.mjs").await;
}
