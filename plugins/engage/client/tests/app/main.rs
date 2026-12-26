//! Devices against a real server in the same process. Its providers of mail are made up, as in the tests of the plugin.
mod common;
#[path = "../../../core/tests/provider/google_things.rs"]
#[allow(dead_code)]
mod google_things;
#[path = "../../../server/tests/plugin/made_up.rs"]
#[allow(dead_code)]
mod made_up;
mod device;
mod files;
mod kill;
mod offline;
mod phone_contacts;
mod play;
mod reminders;
mod rules;
mod same;
mod sms;
mod speed;
