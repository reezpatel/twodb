use crate::store::Rows;
use crate::{error, gone, invalid};
use twodb_contract::{Id, Result, Row, Synced};
use unpack_api::*;

/// Every concrete synced table supplies its own check. There is no runtime downcast and no generic
/// escape hatch: the server and native adapters both call this trait for every changed row.
pub trait Checked: Row<Contract = unpack_api::Contract> + Synced + Clone + PartialEq + Send + Sync + 'static {
    fn check(s: &impl Rows, old: Option<&Self>, new: Option<&Self>) -> Result<()>;
    fn related(_s: &impl Rows, _old: Option<&Self>, _new: Option<&Self>) -> Result<()> {
        Ok(())
    }
}

impl Checked for ItemRow {
    fn check(s: &impl Rows, old: Option<&ItemRow>, new: Option<&ItemRow>) -> Result<()> {
        let Some(new) = new else {
            // Inventory actions delete child photos, claims and activity in the same transaction.
            return Ok(());
        };
        crate::item(new)?;
        if old.is_none() && new.created_by != s.user()? {
            return Err(invalid("A new item must belong to the signed-in user."));
        }
        if old.is_some_and(|o| o.created_by != new.created_by || o.created_at != new.created_at) {
            return Err(invalid("Who created an item and when cannot be changed."));
        }
        if let Some(location) = new.location_id {
            s.get::<LocationRow>(&location)?.ok_or_else(gone)?;
        }
        Ok(())
    }
    fn related(s: &impl Rows, _old: Option<&Self>, new: Option<&Self>) -> Result<()> {
        if let Some(row) = new {
            if let Some(code) = &row.details.0.label {
                let normalized = crate::normalize_label(code).unwrap_or_else(|| code.clone());
                if let Some(claim) = s.get::<LabelClaimRow>(&Id::derived("label", &normalized))?
                    && (claim.kind != "item" || claim.target != row.id.to_string())
                    && !(claim.kind == "free" && claim.target.is_empty())
                {
                    return Err(error("unpack.code_in_use", "That label already belongs to another item or place."));
                }
            }
        }
        Ok(())
    }
}
impl Checked for LocationRow {
    fn check(s: &impl Rows, _old: Option<&LocationRow>, new: Option<&LocationRow>) -> Result<()> {
        let Some(new) = new else {
            // `delete_location` has already rejected or re-homed direct contents before this point.
            // Sync validation still checks the remaining tree after a remote delete.
            return Ok(());
        };
        crate::location(new)?;
        if let Some(parent) = new.parent_id {
            s.get::<LocationRow>(&parent)?.ok_or_else(gone)?;
        }
        let mut all = s.all(LocationRow::query())?;
        if let Some(row) = all.iter_mut().find(|l| l.id == new.id) {
            *row = new.clone();
        } else {
            all.push(new.clone());
        }
        if crate::path(&all, Some(new.id))?.len() > crate::MAX_DEPTH {
            return Err(invalid("Locations can be nested at most 32 levels."));
        }
        for l in &all {
            crate::path(&all, Some(l.id))?;
        }
        Ok(())
    }
    fn related(s: &impl Rows, _old: Option<&Self>, new: Option<&Self>) -> Result<()> {
        if let Some(row) = new {
            if let Some(code) = &row.details.0.code {
                let normalized = crate::normalize_label(code).unwrap_or_else(|| code.clone());
                if let Some(claim) = s.get::<LabelClaimRow>(&Id::derived("label", &normalized))?
                    && (claim.kind != "location" || claim.target != row.id.to_string())
                    && !(claim.kind == "free" && claim.target.is_empty())
                {
                    return Err(error("unpack.code_in_use", "That label already belongs to another item or place."));
                }
            }
        }
        Ok(())
    }
}
impl Checked for ItemPhotoRow {
    fn check(s: &impl Rows, old: Option<&ItemPhotoRow>, new: Option<&ItemPhotoRow>) -> Result<()> {
        let Some(new) = new else {
            return Ok(());
        };
        crate::photo(new)?;
        if s.get::<ItemRow>(&new.item_id)?.is_none() {
            return Err(gone());
        }
        if old.is_none() && s.count(ItemPhotoRow::query().filter(ItemPhotoRow::ITEM_ID.eq(new.item_id)))? >= crate::MAX_PHOTOS as u64 {
            return Err(error("unpack.photo_limit", "An item can have at most 20 photos."));
        }
        Ok(())
    }
}
impl Checked for LabelClaimRow {
    fn check(s: &impl Rows, old: Option<&LabelClaimRow>, new: Option<&LabelClaimRow>) -> Result<()> {
        let Some(new) = new else {
            // Normally claims are released, preserving their history. Deletion is allowed only after
            // the owning item or place has gone, as in the one-time archive purge.
            let Some(old) = old else {
                return Err(gone());
            };
            let orphaned = match old.kind.as_str() {
                "item" => old.target.parse().ok().is_some_and(|id| s.get::<ItemRow>(&id).ok().flatten().is_none()),
                "location" => old.target.parse().ok().is_some_and(|id| s.get::<LocationRow>(&id).ok().flatten().is_none()),
                "free" => old.target.is_empty() && old.batch.is_some_and(|id| s.get::<LabelBatchRow>(&id).ok().flatten().is_none()),
                _ => false,
            };
            return if orphaned { Ok(()) } else { Err(error("unpack.delete_denied", "Label claims cannot be deleted.")) };
        };
        if new.code.trim().is_empty()
            || new.code.len() > 512
            || crate::code(new.code.as_str()).is_empty()
            || new.id != Id::derived("label", &new.code)
        {
            return Err(invalid("A label claim has an invalid code or id."));
        }
        if !["item", "location", "free"].contains(&new.kind.as_str()) {
            return Err(invalid("The label target kind is invalid."));
        }
        if s.all(LabelClaimRow::query())?.iter().any(|c| c.code == new.code && c.id != new.id) {
            return Err(error("unpack.code_in_use", "That label already belongs to another item or place."));
        }
        if let Some(batch) = new.batch
            && s.get::<LabelBatchRow>(&batch)?.is_none()
        {
            return Err(gone());
        }
        if let Some(old) = old {
            if old.code != new.code {
                return Err(invalid("The code of a claim cannot change."));
            }
            if old.kind == "free" && old.target.is_empty() && new.kind == "free" && new.target.is_empty() {
                if new.batch.is_none() || new.created_at - old.created_at < crate::REISSUE_WINDOW_DAYS * 86_400_000 {
                    return Err(invalid("A generated label cannot be reissued within seven days."));
                }
            } else if old.batch != new.batch {
                return Err(invalid("A claim's batch cannot change while it is assigned."));
            }
            if old.kind == new.kind && old.target != new.target {
                return Err(error("unpack.code_in_use", "Release this label before assigning it again."));
            }
            if old.kind != "free" && new.kind != "free" && (old.kind != new.kind || old.target != new.target) {
                return Err(error("unpack.code_in_use", "Release this label before assigning it again."));
            }
        }
        let owned = match new.kind.as_str() {
            "item" => {
                let id = new.target.parse().map_err(|_| invalid("The item id is invalid."))?;
                let item = s.get::<ItemRow>(&id)?.ok_or_else(gone)?;
                item.details
                    .0
                    .label
                    .as_deref()
                    .map(|code| crate::normalize_label(code).unwrap_or_else(|| code.trim().to_string()))
                    .as_deref()
                    == Some(new.code.as_str())
            }
            "location" => {
                let id = new.target.parse().map_err(|_| invalid("The location id is invalid."))?;
                let place = s.get::<LocationRow>(&id)?.ok_or_else(gone)?;
                place
                    .details
                    .0
                    .code
                    .as_deref()
                    .map(|code| crate::normalize_label(code).unwrap_or_else(|| code.trim().to_string()))
                    .as_deref()
                    == Some(new.code.as_str())
            }
            "free" => {
                if !new.target.is_empty() {
                    return Err(invalid("A free label cannot have a target."));
                }
                true
            }
            _ => unreachable!(),
        };
        if !owned {
            return Err(invalid("The label does not belong to this item or place."));
        }
        Ok(())
    }
}
impl Checked for LabelBatchRow {
    fn check(s: &impl Rows, old: Option<&LabelBatchRow>, new: Option<&LabelBatchRow>) -> Result<()> {
        let Some(new) = new else {
            return Err(error("unpack.delete_denied", "Label batches cannot be deleted."));
        };
        if !(1..=1000).contains(&new.count) || new.note.len() > 200 || old.is_none() && new.created_by != s.user()? {
            return Err(invalid("The label batch or its creator is invalid."));
        }
        if old
            .is_some_and(|o| o.count != new.count || o.note != new.note || o.created_by != new.created_by || o.created_at != new.created_at)
        {
            return Err(invalid("A label batch cannot change."));
        }
        Ok(())
    }
}
impl Checked for LabelHistoryRow {
    fn check(s: &impl Rows, old: Option<&LabelHistoryRow>, new: Option<&LabelHistoryRow>) -> Result<()> {
        let Some(new) = new else {
            return Err(error("unpack.delete_denied", "Label history cannot be deleted."));
        };
        if old.is_some_and(|o| o != new) {
            return Err(invalid("Label history cannot change."));
        }
        if new.code.trim().is_empty()
            || s.get::<LabelBatchRow>(&new.batch)?.is_none()
            || new.id != Id::derived("label-history", &format!("{}:{}", new.batch, new.code))
        {
            return Err(invalid("The label history is invalid."));
        }
        if let Some(claim) = s.get::<LabelClaimRow>(&Id::derived("label", &new.code))?
            && claim.batch != Some(new.batch)
        {
            return Err(invalid("The label history does not match its claim."));
        }
        Ok(())
    }
}
impl Checked for ActivityRow {
    fn check(s: &impl Rows, old: Option<&ActivityRow>, new: Option<&ActivityRow>) -> Result<()> {
        let Some(new) = new else {
            // Ordinary activity is append-only. An item, place or bin removal may take its history too.
            let orphaned = old.as_ref().is_some_and(|row| match row.target_kind.as_str() {
                "item" => row.target.parse().ok().and_then(|id| s.get::<ItemRow>(&id).ok().flatten()).is_none(),
                "location" => row.target.parse().ok().and_then(|id| s.get::<LocationRow>(&id).ok().flatten()).is_none(),
                "bin" => row.target.parse().ok().and_then(|id| s.get::<BinRow>(&id).ok().flatten()).is_none(),
                _ => false,
            });
            return if orphaned { Ok(()) } else { Err(error("unpack.delete_denied", "Activity cannot be deleted.")) };
        };
        if old.is_some_and(|o| o != new) {
            return Err(invalid("Activity cannot change."));
        }
        if new.target_name.len() > 200
            || new.detail.len() > 20_000
            || serde_json::from_str::<serde_json::Value>(&new.detail).is_err()
            || new.user_id != Some(s.user()?)
        {
            return Err(invalid("The activity or its author is invalid."));
        }
        if !["item", "location", "bin", "workspace"].contains(&new.target_kind.as_str())
            || !["created", "updated", "quantity", "moved", "labeled", "deleted", "imported", "checked_out", "returned"]
                .contains(&new.action.as_str())
        {
            return Err(invalid("The activity kind or action is invalid."));
        }
        Ok(())
    }
}
impl Checked for BinRow {
    fn check(s: &impl Rows, old: Option<&BinRow>, new: Option<&BinRow>) -> Result<()> {
        let Some(new) = new else {
            return Ok(());
        };
        crate::bin(new)?;
        if old.is_none() && new.created_by != s.user()? {
            return Err(invalid("A new bin must belong to the signed-in user."));
        }
        if old.is_some_and(|o| o.created_by != new.created_by || o.created_at != new.created_at) {
            return Err(invalid("Who created a bin and when cannot be changed."));
        }
        Ok(())
    }
}
impl Checked for BinItemRow {
    fn check(s: &impl Rows, _old: Option<&BinItemRow>, new: Option<&BinItemRow>) -> Result<()> {
        let Some(new) = new else {
            return Ok(());
        };
        crate::bin_item(new)?;
        if s.get::<BinRow>(&new.bin_id)?.is_none() || s.get::<ItemRow>(&new.item_id)?.is_none() {
            return Err(gone());
        }
        Ok(())
    }
}
