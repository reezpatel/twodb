//! What a person says about themselves.
use crate::{checks::own, not_found, store::{Changes, Rows, save}};
use cord_api::*;
use twodb_contract::prelude::*;

/// What counts for somebody who never chose anything.
pub fn standard(user: UserId) -> PreferenceRow {
    PreferenceRow { id: preference_id(user), user_id: user, receipts: true, presence: true, preview: "all".into(), quiet_from: None, quiet_to: None, time_zone: "UTC".into() }
}
pub fn preference(s: &impl Rows) -> Result<Option<PreferenceRow>> {
    s.get(&preference_id(s.user()?))
}
/// Whether the user lets others see what they have read. Only then they see it of others.
pub(crate) fn shows_receipts(s: &impl Rows) -> Result<bool> {
    Ok(preference(s)?.is_none_or(|p| p.receipts))
}

pub fn save_person(s: &impl Changes, r: SavePerson) -> Result<()> {
    let me = s.user()?;
    if s.get::<PersonRow>(&me)?.is_none() {
        return Err(not_found());
    }
    s.edit(&me, |p: &mut PersonRow| (p.about, p.picture) = (r.about.trim().into(), r.picture)).map(drop)
}
pub fn save_preference(s: &impl Changes, r: SavePreference) -> Result<()> {
    own(s, r.preference.user_id)?;
    save(s, r.preference)
}
