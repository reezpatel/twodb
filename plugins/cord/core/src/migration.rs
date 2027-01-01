//! Removal of message threads after their messages became part of the ordinary chat sequence.
//!
//! `thread_id` and `also_in_chat` stay in the additive storage schema for old encrypted apps,
//! but are not used by current code. This migration only removes the retired private-following
//! table, whose rows cannot be represented by the current contract.

/// Once-only SQL, shared by the server and native app workspaces.
pub const RETIRED_FOLLOWING_TABLE: &str = "cord__my_thread";
pub const REMOVE_THREADS: &str = "DROP TABLE IF EXISTS cord__my_thread;";

/// Native devices can have unsent edits or a partially sent batch for this private table. Discard
/// only those records; message edits and all other Cord sync state stay untouched.
pub const REMOVE_THREADS_ON_DEVICE: &str = r#"
    DELETE FROM _sync_sent WHERE n = 1 AND EXISTS(SELECT 1 FROM _sync_sent s WHERE s.batch = _sync_sent.batch AND s.t = (SELECT t FROM _sync_schema WHERE c = 0 AND name = 'cord__my_thread'));
    DELETE FROM _sync_out WHERE k >> 56 = (SELECT t FROM _sync_schema WHERE c = 0 AND name = 'cord__my_thread');
    DELETE FROM _sync_deleted WHERE t = (SELECT t FROM _sync_schema WHERE c = 0 AND name = 'cord__my_thread');
    DELETE FROM _sync_missing WHERE t = (SELECT t FROM _sync_schema WHERE c = 0 AND name = 'cord__my_thread');
    DELETE FROM _sync_window WHERE t = (SELECT t FROM _sync_schema WHERE c = 0 AND name = 'cord__my_thread');
    DELETE FROM _sync_load WHERE t = (SELECT t FROM _sync_schema WHERE c = 0 AND name = 'cord__my_thread');
    DELETE FROM _sync_stale WHERE t = (SELECT t FROM _sync_schema WHERE c = 0 AND name = 'cord__my_thread');
    DELETE FROM _sync_sent WHERE t = (SELECT t FROM _sync_schema WHERE c = 0 AND name = 'cord__my_thread');
    DROP TABLE IF EXISTS cord__my_thread;
"#;

#[cfg(test)]
mod tests {
    use super::{REMOVE_THREADS, REMOVE_THREADS_ON_DEVICE};
    use rusqlite::Connection;

    #[test]
    fn removes_only_the_retired_following_table() {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch(
            "CREATE TABLE cord__my_thread(user_id TEXT, message_id TEXT, chat_id TEXT, follows INTEGER, read INTEGER);
             INSERT INTO cord__my_thread VALUES('user', 'message', 'chat', 1, 4);
             CREATE TABLE cord__message(id TEXT PRIMARY KEY, thread_id TEXT, also_in_chat INTEGER);
             INSERT INTO cord__message VALUES('message', NULL, 0);
             CREATE TABLE _sync_schema(t INTEGER, c INTEGER, name TEXT, kind TEXT, PRIMARY KEY(t,c));
             INSERT INTO _sync_schema VALUES(0, 0, 'cord__message', 'id all'), (1, 0, 'cord__my_thread', 'user_id,message_id user:user_id');
             CREATE TABLE _sync_out(k INTEGER PRIMARY KEY, batch INTEGER);
             INSERT INTO _sync_out VALUES((1 << 56) + 1, 1), ((0 << 56) + 1, 1);
             CREATE TABLE _sync_deleted(t INTEGER, id TEXT, batch INTEGER);
             INSERT INTO _sync_deleted VALUES(1, 'message', 1);
             CREATE TABLE _sync_sent(n INTEGER PRIMARY KEY, batch INTEGER, schema INTEGER, kind INTEGER, t INTEGER, id TEXT, body BLOB);
             INSERT INTO _sync_sent VALUES(1, 1, 0, 0, 0, '', ''), (2, 1, 0, 1, 1, 'message', '');",
        )
        .unwrap();
        db.execute_batch(REMOVE_THREADS).unwrap();
        assert_eq!(db.query_row("SELECT count(*) FROM sqlite_schema WHERE type = 'table' AND name = 'cord__my_thread'", [], |r| r.get::<_, i64>(0)).unwrap(), 0);
        assert_eq!(db.query_row("SELECT count(*) FROM cord__message", [], |r| r.get::<_, i64>(0)).unwrap(), 1);
        // It is also safe on a new workspace, or if a previous attempt was interrupted.
        db.execute_batch(REMOVE_THREADS).unwrap();
    }

    #[test]
    fn a_device_discards_only_the_retired_tables_pending_sync_state() {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch(
            "CREATE TABLE cord__my_thread(user_id TEXT, message_id TEXT, chat_id TEXT, follows INTEGER, read INTEGER);
             CREATE TABLE cord__message(id TEXT PRIMARY KEY, thread_id TEXT, also_in_chat INTEGER);
             INSERT INTO cord__message VALUES('message', NULL, 0);
             CREATE TABLE _sync_schema(t INTEGER, c INTEGER, name TEXT, kind TEXT, PRIMARY KEY(t,c));
             INSERT INTO _sync_schema VALUES(0, 0, 'cord__message', 'id all'), (1, 0, 'cord__my_thread', 'user_id,message_id user:user_id');
             CREATE TABLE _sync_out(k INTEGER PRIMARY KEY, batch INTEGER);
             INSERT INTO _sync_out VALUES((1 << 56) + 1, 1), ((0 << 56) + 1, 1);
             CREATE TABLE _sync_deleted(t INTEGER, id TEXT, batch INTEGER);
             INSERT INTO _sync_deleted VALUES(1, 'message', 1), (0, 'keep', 1);
             CREATE TABLE _sync_missing(t INTEGER PRIMARY KEY);
             CREATE TABLE _sync_window(t INTEGER PRIMARY KEY, since INTEGER);
             CREATE TABLE _sync_load(n INTEGER PRIMARY KEY, t INTEGER, after INTEGER, scopes TEXT);
             CREATE TABLE _sync_stale(t INTEGER, id TEXT, PRIMARY KEY(t,id));
             INSERT INTO _sync_missing VALUES(1), (0);
             INSERT INTO _sync_window VALUES(1, 1), (0, 1);
             INSERT INTO _sync_load VALUES(1, 1, 0, ''), (2, 0, 0, '');
             INSERT INTO _sync_stale VALUES(1, 'message'), (0, 'keep');
             CREATE TABLE _sync_sent(n INTEGER PRIMARY KEY, batch INTEGER, schema INTEGER, kind INTEGER, t INTEGER, id TEXT, body BLOB);
             INSERT INTO _sync_sent VALUES(1, 1, 0, 0, 0, '', ''), (2, 1, 0, 1, 1, 'message', '');",
        )
        .unwrap();
        db.execute_batch(REMOVE_THREADS_ON_DEVICE).unwrap();
        assert_eq!(db.query_row("SELECT count(*) FROM cord__message", [], |r| r.get::<_, i64>(0)).unwrap(), 1);
        assert_eq!(db.query_row("SELECT count(*) FROM _sync_out", [], |r| r.get::<_, i64>(0)).unwrap(), 1);
        assert_eq!(db.query_row("SELECT group_concat(t) FROM _sync_deleted", [], |r| r.get::<_, String>(0)).unwrap(), "0");
        for table in ["_sync_missing", "_sync_window", "_sync_load", "_sync_stale", "_sync_sent"] {
            assert_eq!(db.query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r.get::<_, i64>(0)).unwrap(), if table == "_sync_missing" || table == "_sync_window" || table == "_sync_load" || table == "_sync_stale" { 1 } else { 0 }, "{table}");
        }
    }
}
