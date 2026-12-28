// Package store owns the local SQLite cache (reads are always served from here).
package store

import (
	"database/sql"
	"fmt"

	_ "modernc.org/sqlite"
)

const schema = `
CREATE TABLE IF NOT EXISTS records (
  key_id       TEXT PRIMARY KEY,
  id           TEXT NOT NULL,
  key          TEXT,
  accept_date  TEXT,
  receive_date TEXT,
  channel      TEXT,
  reporter     TEXT,
  address      TEXT,
  contact      TEXT,
  description  TEXT,
  district     TEXT,
  type         TEXT,
  sub_type     TEXT,
  state        TEXT,
  officer      TEXT,
  remark       TEXT,
  pin          TEXT,
  rev          INTEGER NOT NULL DEFAULT 0,
  updated_at   TEXT,
  deleted_at   TEXT
);
CREATE INDEX IF NOT EXISTS idx_records_accept ON records(accept_date);

CREATE TABLE IF NOT EXISTS lookups (
  kind   TEXT NOT NULL,
  value  TEXT NOT NULL,
  hidden INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (kind, value)
);

CREATE TABLE IF NOT EXISTS change_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  key_id     TEXT NOT NULL,
  action     TEXT NOT NULL,
  officer    TEXT NOT NULL,
  reason     TEXT NOT NULL,
  at         TEXT NOT NULL,
  synced     INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS outbox (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  key_id   TEXT NOT NULL,
  op       TEXT NOT NULL,
  base_rev INTEGER NOT NULL DEFAULT 0,
  payload  TEXT,
  queued   TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sync_state (
  k TEXT PRIMARY KEY,
  v TEXT
);

CREATE TABLE IF NOT EXISTS settings (
  k TEXT PRIMARY KEY,
  v TEXT
);
`

// migrations[i] upgrades a database from user_version i+1 to i+2 (version 1 = the base schema).
// Append only; never edit a shipped step.
var migrations = []string{
	// 2: conflict state on outbox items; stable ids on log entries so pulls can merge the sheet's log tab.
	`ALTER TABLE outbox ADD COLUMN status TEXT NOT NULL DEFAULT 'pending';
	 ALTER TABLE outbox ADD COLUMN error TEXT;
	 ALTER TABLE outbox ADD COLUMN force INTEGER NOT NULL DEFAULT 0;
	 ALTER TABLE change_log ADD COLUMN uid TEXT;
	 UPDATE change_log SET uid = lower(hex(randomblob(16))) WHERE uid IS NULL;
	 CREATE UNIQUE INDEX IF NOT EXISTS idx_change_log_uid ON change_log(uid);`,
	// 3: the `report` and `extra-doc` registers (one table, told apart by register), and which
	// register each outbox item belongs to.
	`CREATE TABLE docs (
	   key_id      TEXT PRIMARY KEY,
	   register    TEXT NOT NULL,
	   id          TEXT NOT NULL,
	   accept_date TEXT,
	   book_date   TEXT,
	   sender      TEXT,
	   book_number TEXT,
	   description TEXT,
	   ref         TEXT,
	   officer     TEXT,
	   pin         TEXT,
	   rev         INTEGER NOT NULL DEFAULT 0,
	   updated_at  TEXT,
	   deleted_at  TEXT
	 );
	 CREATE INDEX idx_docs_register ON docs(register, accept_date);
	 ALTER TABLE outbox ADD COLUMN register TEXT NOT NULL DEFAULT 'record';`,
	// 4: a short Topic headline on records (sheet column R) and letters (column K).
	`ALTER TABLE records ADD COLUMN topic TEXT;
	 ALTER TABLE docs ADD COLUMN topic TEXT;`,
	// 5: ตำบล on records (sheet column AG) and the ตำบล list of each อำเภอ (the `database`
	// tab's SubDistrict / SubDistrictOf columns). Kept apart from lookups: a ตำบล name can
	// repeat across อำเภอ, and lookups are keyed on (kind, value).
	`ALTER TABLE records ADD COLUMN sub_district TEXT;
	 CREATE TABLE subdistricts (
	   district TEXT NOT NULL,
	   name     TEXT NOT NULL,
	   PRIMARY KEY (district, name)
	 );`,
	// 6: จังหวัด on records (sheet column AH), for offices that take complaints from other
	// provinces; blank means the home province.
	`ALTER TABLE records ADD COLUMN province TEXT;`,
	// 7: ผู้ถูกร้อง, the person or business complained about (sheet column AI).
	`ALTER TABLE records ADD COLUMN respondent TEXT;`,
	// 8: a sub-type's problem type, shared through the `database` tab's SubTypeOf column.
	// Before, each device kept it in its own settings (subTypeStyles.parent).
	`ALTER TABLE lookups ADD COLUMN parent TEXT NOT NULL DEFAULT '';
	 UPDATE lookups SET parent = COALESCE((SELECT json_extract(j.value, '$.parent') FROM settings s, json_each(s.v, '$.subTypeStyles') j
	   WHERE s.k = 'app' AND j.key = lookups.value), '') WHERE kind = 'SubType';
	 INSERT INTO sync_state (k, v) SELECT 'offer_parents', '1' WHERE EXISTS (SELECT 1 FROM lookups WHERE parent <> '')
	   ON CONFLICT(k) DO UPDATE SET v = '1';`,
}

// Open opens (and migrates) the SQLite database at path.
func Open(path string) (*sql.DB, error) {
	db, err := sql.Open("sqlite", path+"?_pragma=journal_mode(WAL)&_pragma=busy_timeout(5000)")
	if err != nil {
		return nil, err
	}
	// One connection: SQLite serializes writers anyway, and this keeps BEGIN/COMMIT and
	// PRAGMA user_version on the same connection.
	db.SetMaxOpenConns(1)
	if err := migrate(db); err != nil {
		db.Close()
		return nil, err
	}
	return db, nil
}

func migrate(db *sql.DB) error {
	if _, err := db.Exec(schema); err != nil {
		return err
	}
	var v int
	if err := db.QueryRow("PRAGMA user_version").Scan(&v); err != nil {
		return err
	}
	if v == 0 {
		v = 1
	}
	for ; v-1 < len(migrations); v++ {
		tx, err := db.Begin()
		if err != nil {
			return err
		}
		if _, err := tx.Exec(migrations[v-1]); err != nil {
			tx.Rollback()
			return fmt.Errorf("migration to v%d: %w", v+1, err)
		}
		if _, err := tx.Exec(fmt.Sprintf("PRAGMA user_version = %d", v+1)); err != nil {
			tx.Rollback()
			return err
		}
		if err := tx.Commit(); err != nil {
			return err
		}
	}
	return nil
}
