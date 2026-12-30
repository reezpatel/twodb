//! Online calls and local calls share `unpack-core`; these functions only provide the SDK transaction.
use crate::{Cx, store::Store};
use twodb_contract::Returns;
use twodb_sdk::prelude::*;
use unpack_api::*;
use unpack_core::store::Rows;
use unpack_core::{
    activity, attach_photo, change_quantity, delete_item, delete_location, export_csv, find_code, generate_labels, import_csv, inventory,
    move_items, next_label, order_photos, remove_photo, save_item, save_location, set_archived,
};

pub fn register(r: &mut Registrar<crate::Unpack>) {
    r.method(read_inventory);
    r.method(write_item);
    r.method(quantity);
    r.method(remove_item);
    r.method(move_stock);
    r.method(write_location);
    r.method(remove_location);
    r.method(archive);
    r.method(add_photo);
    r.method(remove_image);
    r.method(order_images);
    r.method(labels);
    r.method(label_history);
    r.method(next);
    r.method(resolve);
    r.method(read_activity);
    r.method(csv_import);
    r.method(csv_export);
}

macro_rules! reads {
    ($($name:ident: $request:ty => $f:expr;)*) => {$(
        async fn $name(cx: Cx, request: $request) -> Result<<$request as Returns>::Output> {
            cx.db().tx(move |tx| $f(&Store(tx), request)).await
        }
    )*};
}
macro_rules! writes {
    ($($name:ident: $request:ty => $f:expr;)*) => {$(
        async fn $name(cx: Cx, request: $request) -> Result<<$request as Returns>::Output> {
            cx.db().tx(move |tx| $f(&Store(tx), request)).await
        }
    )*};
}
reads! {
    read_inventory: Inventory => inventory;
    label_history: LabelHistory => |s: &Store, _: LabelHistory| s.all(LabelHistoryRow::query());
    next: NextLabel => |s: &Store, _: NextLabel| next_label(s);
    resolve: FindCode => find_code;
    read_activity: ReadActivity => activity;
    csv_export: ExportCsv => export_csv;
}
writes! {
    write_item: SaveItem => save_item;
    quantity: ChangeQuantity => change_quantity;
    remove_item: DeleteItem => delete_item;
    move_stock: MoveItems => move_items;
    write_location: SaveLocation => save_location;
    remove_location: DeleteLocation => delete_location;
    archive: SetArchived => set_archived;
    add_photo: AttachPhoto => attach_photo;
    remove_image: RemovePhoto => remove_photo;
    order_images: OrderPhotos => order_photos;
    labels: GenerateLabels => generate_labels;
    csv_import: ImportCsv => import_csv;
}
