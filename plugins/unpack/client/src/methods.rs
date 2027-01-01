use crate::{Unpack, store::Store};
use serde_json::{Map, Value as Json};
use twodb_contract::{Error, Request, Result, Row};
use unpack_api::*;
use unpack_core::store::Rows;
use unpack_core::{
    activity, attach_photo, change_quantity, delete_bin, delete_item, delete_location, export_csv, find_code, generate_labels, import_csv,
    inventory, move_items, next_label, order_photos, put_back_bin, remove_bin_item, remove_photo, save_bin, save_bin_item, save_item,
    save_location, take_out_bin,
};

pub(crate) fn read<M: Request>(value: Json) -> Result<M> {
    serde_json::from_value(if value.is_null() { Json::Object(Map::new()) } else { value })
        .map_err(|e| Error::new("invalid_params", e.to_string()))
}
fn json(value: impl serde::Serialize) -> Result<Json> {
    serde_json::to_value(value).map_err(Error::internal)
}

macro_rules! local {
    ($($name:ident: $request:ty => $f:expr;)*) => {$(
        pub async fn $name(&self, request: $request) -> Result<<$request as twodb_contract::Returns>::Output> {
            let workspace = self.workspace.clone();
            tokio::task::spawn_blocking(move || workspace.edit(|tx| $f(&Store(tx), request))).await.unwrap_or_else(|e| Err(Error::internal(e)))
        }
    )*};
}

impl Unpack {
    local! {
        inventory: Inventory => inventory;
        save_item: SaveItem => save_item;
        change_quantity: ChangeQuantity => change_quantity;
        delete_item: DeleteItem => delete_item;
        move_items: MoveItems => move_items;
        save_location: SaveLocation => save_location;
        delete_location: DeleteLocation => delete_location;
        attach_photo: AttachPhoto => attach_photo;
        remove_photo: RemovePhoto => remove_photo;
        order_photos: OrderPhotos => order_photos;
        generate_labels: GenerateLabels => generate_labels;
        next_label: NextLabel => |s: &Store, _: NextLabel| next_label(s);
        label_history: LabelHistory => |s: &Store, _: LabelHistory| s.all(LabelHistoryRow::query());
        find_code: FindCode => find_code;
        activity: ReadActivity => activity;
        import_csv: ImportCsv => import_csv;
        export_csv: ExportCsv => export_csv;
        save_bin: SaveBin => save_bin;
        delete_bin: DeleteBin => delete_bin;
        save_bin_item: SaveBinItem => save_bin_item;
        remove_bin_item: RemoveBinItem => remove_bin_item;
        take_out_bin: TakeOutBin => take_out_bin;
        put_back_bin: PutBackBin => put_back_bin;
    }
}

pub(crate) async fn call_json(client: &Unpack, method: &str, params: Json) -> Result<Json> {
    macro_rules! dispatch {
        ($($name:ident: $request:ident;)*) => { match method { $(<$request as Request>::NAME => json(client.$name(read::<$request>(params)?).await?),)* _ => client.workspace.call_json(method, params).await } };
    }
    dispatch! {
        inventory: Inventory; save_item: SaveItem; change_quantity: ChangeQuantity; delete_item: DeleteItem; move_items: MoveItems;
        save_location: SaveLocation; delete_location: DeleteLocation; attach_photo: AttachPhoto;
        remove_photo: RemovePhoto; order_photos: OrderPhotos; generate_labels: GenerateLabels; next_label: NextLabel;
        label_history: LabelHistory; find_code: FindCode; activity: ReadActivity; import_csv: ImportCsv; export_csv: ExportCsv;
        save_bin: SaveBin; delete_bin: DeleteBin; save_bin_item: SaveBinItem; remove_bin_item: RemoveBinItem;
        take_out_bin: TakeOutBin; put_back_bin: PutBackBin;
    }
}
