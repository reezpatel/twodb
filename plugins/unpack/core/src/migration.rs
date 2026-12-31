//! Permanent removal of the former archive feature's data. Archived places are roots of recursive deletion.
//!
//! The retired columns remain wire/storage-only. On a device db-sync triggers turn the deletions into
//! ordinary outgoing changes. On the server the migration also marks their photo files for storage cleanup.

pub const LEGACY_QUANTITY: &str = r#"
    CREATE TRIGGER IF NOT EXISTS unpack_legacy_quantity
    AFTER UPDATE OF quantity ON unpack__item
    WHEN OLD.quantity <> NEW.quantity AND OLD.quantity_milli = 0 AND NEW.quantity_milli = 0
    BEGIN
        UPDATE unpack__item SET quantity_milli = 0 WHERE id = NEW.id;
    END
"#;

const ROWS: &str = r#"
    CREATE TEMP TABLE unpack_removed_location(id TEXT PRIMARY KEY);
    CREATE TEMP TABLE unpack_removed_item(id TEXT PRIMARY KEY);
    CREATE TEMP TABLE unpack_removed_file(id TEXT PRIMARY KEY);
    INSERT INTO unpack_removed_location
        WITH RECURSIVE old(id) AS (
            SELECT id FROM unpack__location WHERE archived
            UNION
            SELECT l.id FROM unpack__location l JOIN old o ON l.parent_id = o.id
        ) SELECT id FROM old;
    INSERT INTO unpack_removed_item SELECT id FROM unpack__item WHERE archived OR location_id IN (SELECT id FROM unpack_removed_location);
    INSERT OR IGNORE INTO unpack_removed_file SELECT file FROM unpack__item_photo
        WHERE item_id IN (SELECT id FROM unpack_removed_item) AND file IS NOT NULL;
    INSERT OR IGNORE INTO unpack_removed_file SELECT photo FROM unpack__location
        WHERE id IN (SELECT id FROM unpack_removed_location) AND photo IS NOT NULL;
    DELETE FROM unpack__item_photo WHERE item_id IN (SELECT id FROM unpack_removed_item);
    DELETE FROM unpack__label_claim WHERE (kind = 'item' AND target IN (SELECT id FROM unpack_removed_item))
        OR (kind = 'location' AND target IN (SELECT id FROM unpack_removed_location));
    DELETE FROM unpack__activity WHERE (target_kind = 'item' AND target IN (SELECT id FROM unpack_removed_item))
        OR (target_kind = 'location' AND target IN (SELECT id FROM unpack_removed_location));
    DELETE FROM unpack__item WHERE id IN (SELECT id FROM unpack_removed_item);
    DELETE FROM unpack__location WHERE id IN (SELECT id FROM unpack_removed_location);
"#;
const FINISH: &str = "DROP TABLE unpack_removed_file; DROP TABLE unpack_removed_item; DROP TABLE unpack_removed_location;";
const SERVER_FILES: &str = "UPDATE _kernel_file SET deleted = unixepoch(), place = '' WHERE id IN (SELECT id FROM unpack_removed_file);";
const DEVICE_FILES: &str = r#"
    DELETE FROM _client_upload WHERE file IN (SELECT id FROM unpack_removed_file);
    DELETE FROM _client_kept WHERE file IN (SELECT id FROM unpack_removed_file);
"#;

/// Once-only migrations on the server or an encrypted native workspace. A new database has no archived
/// rows, so running these on first open is safe and also covers databases from before migration markers.
pub fn migrations(server: bool) -> [&'static str; 3] {
    [ROWS, if server { SERVER_FILES } else { DEVICE_FILES }, FINISH]
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::Connection;

    #[test]
    fn archived_places_delete_descendants_items_photos_labels_and_file_references() {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch(r#"
            CREATE TABLE unpack__location(id TEXT PRIMARY KEY, parent_id TEXT, photo TEXT, archived INTEGER NOT NULL);
            CREATE TABLE unpack__item(id TEXT PRIMARY KEY, location_id TEXT, archived INTEGER NOT NULL);
            CREATE TABLE unpack__item_photo(item_id TEXT, id TEXT, file TEXT);
            CREATE TABLE unpack__label_claim(kind TEXT, target TEXT);
            CREATE TABLE unpack__activity(target_kind TEXT, target TEXT);
            CREATE TABLE _client_upload(file TEXT PRIMARY KEY);
            CREATE TABLE _client_kept(name TEXT PRIMARY KEY, file TEXT);
            INSERT INTO unpack__location VALUES ('keep', NULL, NULL, 0), ('old', NULL, 'place-file', 1), ('child', 'old', NULL, 0), ('free', 'keep', NULL, 0);
            INSERT INTO unpack__item VALUES ('keep-item', 'keep', 0), ('old-item', NULL, 1), ('nested', 'child', 0), ('free-item', 'free', 0);
            INSERT INTO unpack__item_photo SELECT id, id || '-photo', id || '-file' FROM unpack__item;
            INSERT INTO unpack__label_claim SELECT 'item', id FROM unpack__item;
            INSERT INTO unpack__label_claim SELECT 'location', id FROM unpack__location;
            INSERT INTO unpack__activity SELECT 'item', id FROM unpack__item;
            INSERT INTO unpack__activity SELECT 'location', id FROM unpack__location;
            INSERT INTO _client_upload SELECT file FROM unpack__item_photo;
            INSERT INTO _client_kept SELECT file, file FROM unpack__item_photo;
            INSERT INTO _client_kept VALUES('place', 'place-file');
        "#).unwrap();
        for sql in migrations(false) {
            db.execute_batch(sql).unwrap();
        }
        for (table, column, wanted) in [
            ("unpack__location", "id", "free,keep"),
            ("unpack__item", "id", "free-item,keep-item"),
            ("unpack__item_photo", "item_id", "free-item,keep-item"),
            ("unpack__label_claim", "target", "free,free-item,keep,keep-item"),
            ("unpack__activity", "target", "free,free-item,keep,keep-item"),
            ("_client_upload", "file", "free-item-file,keep-item-file"),
            ("_client_kept", "file", "free-item-file,keep-item-file"),
        ] {
            let actual = db
                .prepare(&format!("SELECT group_concat(value) FROM (SELECT {column} value FROM {table} ORDER BY 1)"))
                .unwrap()
                .query_row([], |r| r.get::<_, String>(0))
                .unwrap();
            assert_eq!(actual, wanted, "{table}");
        }
    }
}
