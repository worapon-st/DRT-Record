package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
)

// ErrPending stops a switch to another sheet while changes made here have not reached
// the current one (pending or in conflict): clearing the cache would lose them.
var ErrPending = errors.New("changes made here have not reached the current sheet yet")

// CarryKinds are the database-tab lists a new sheet gets from this device when its own
// column is missing or empty (SubDistrict is filled in by the sync's layout check).
var CarryKinds = []string{"Type", "SubType", "Officer", "Channel", "District", "State"}

const carryKey = "carry_lists"

// SwitchSheet saves settings that point at another spreadsheet and, in the same
// transaction, clears what this device cached from the old one: records, letters, the
// change log, the outbox and the sync times. The lookup lists stay, and are marked to be
// written into the new sheet's empty list columns on the next push (CarryLists), so the
// pickers keep working whether or not the new sheet has data yet.
func SwitchSheet(ctx context.Context, db *sql.DB, s Settings) error {
	return inTx(ctx, db, func(tx *sql.Tx) error {
		if err := clearCache(ctx, tx); err != nil {
			return err
		}
		return saveSettings(ctx, tx, s)
	})
}

// ClearCache empties this device's copy of the sheet (as SwitchSheet does, without
// touching the settings), so the next pull loads the sheet as it is now, even when its
// tabs have no rows yet. Setup runs it after every reconnect.
func ClearCache(ctx context.Context, db *sql.DB) error {
	return inTx(ctx, db, func(tx *sql.Tx) error { return clearCache(ctx, tx) })
}

func clearCache(ctx context.Context, tx *sql.Tx) error {
	var n int
	if err := tx.QueryRowContext(ctx, "SELECT COUNT(*) FROM outbox").Scan(&n); err != nil {
		return err
	}
	if n > 0 {
		return fmt.Errorf("%w (%d items)", ErrPending, n)
	}
	for _, q := range []string{
		"DELETE FROM records", "DELETE FROM docs", "DELETE FROM change_log",
		"DELETE FROM sync_state WHERE k IN ('last_pull', 'last_sync', 'last_error')",
		"INSERT INTO sync_state (k, v) VALUES ('" + carryKey + "', '1') ON CONFLICT(k) DO UPDATE SET v = '1'",
	} {
		if _, err := tx.ExecContext(ctx, q); err != nil {
			return err
		}
	}
	return nil
}

// CarryLists are the lists to offer a newly connected sheet (nil once they were written).
func CarryLists(ctx context.Context, db *sql.DB) (map[string][]Lookup, error) {
	v, err := GetState(ctx, db, carryKey)
	if err != nil || v != "1" {
		return nil, err
	}
	out := map[string][]Lookup{}
	for _, kind := range CarryKinds {
		if out[kind], err = localList(ctx, db, kind); err != nil {
			return nil, err
		}
	}
	return out, nil
}

// ListsCarried clears the mark once the new sheet's lists were written.
func ListsCarried(ctx context.Context, db *sql.DB) error { return SetState(ctx, db, carryKey, "") }

func localList(ctx context.Context, db queryer, kind string) ([]Lookup, error) {
	vals := []Lookup{}
	rows, err := db.QueryContext(ctx, "SELECT value, hidden, parent FROM lookups WHERE kind = ? ORDER BY rowid", kind)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		l := Lookup{Kind: kind}
		if err := rows.Scan(&l.Value, &l.Hidden, &l.Parent); err != nil {
			return nil, err
		}
		vals = append(vals, l)
	}
	return vals, rows.Err()
}
