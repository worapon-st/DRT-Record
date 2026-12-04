package store

import (
	"context"
	"database/sql"
	"fmt"
)

// QueueCopy queues the newest `limit` live items of one register (0 = all) as outbox
// "create" items, oldest first, so a push writes them into an empty tab with their IDs.
// Items that already have something in the outbox are left alone. It returns how many
// it queued. Used once, to move this device's data into a new sheet.
func QueueCopy(ctx context.Context, db *sql.DB, register string, limit int) (int, error) {
	table, where := "records", "deleted_at IS NULL"
	if IsDocRegister(register) {
		table, where = "docs", "deleted_at IS NULL AND register = ?"
	} else if register != RegRecord {
		return 0, fmt.Errorf("%w: unknown register %q", ErrInvalid, register)
	}
	q := "SELECT key_id FROM " + table + " WHERE " + where +
		" AND key_id NOT IN (SELECT key_id FROM outbox)" + orderBy("accept_date", true)
	if limit > 0 {
		q += fmt.Sprintf(" LIMIT %d", limit)
	}
	var args []any
	if table == "docs" {
		args = append(args, register)
	}
	rows, err := db.QueryContext(ctx, q, args...)
	if err != nil {
		return 0, err
	}
	var keys []string
	for rows.Next() {
		var k string
		if err := rows.Scan(&k); err != nil {
			rows.Close()
			return 0, err
		}
		keys = append(keys, k)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return 0, err
	}
	at := now()
	err = inTx(ctx, db, func(tx *sql.Tx) error {
		for i := len(keys) - 1; i >= 0; i-- { // oldest first: sheet rows keep date order
			var payload any
			if table == "docs" {
				d, err := scanDoc(tx.QueryRowContext(ctx, "SELECT "+docCols+" FROM docs WHERE key_id = ?", keys[i]))
				if err != nil {
					return err
				}
				payload = d
			} else {
				r, err := scanRecord(tx.QueryRowContext(ctx, "SELECT "+recordCols+" FROM records WHERE key_id = ?", keys[i]))
				if err != nil {
					return err
				}
				payload = r
			}
			if err := logAndQueue(ctx, tx, register, keys[i], payload, "create", 0, Actor{}, at); err != nil {
				return err
			}
		}
		return nil
	})
	return len(keys), err
}
