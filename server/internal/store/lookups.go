package store

import (
	"context"
	"database/sql"
	"fmt"
	"strings"
)

// EditableLists are the lookup lists the app can change in Settings. They are written back
// to the sheet's `database` tab, so every device gets the same names.
var EditableLists = []string{"Type", "SubType", "Officer", "Channel"}

func editable(kind string) bool {
	for _, k := range EditableLists {
		if k == kind {
			return true
		}
	}
	return false
}

func editedKey(kind string) string { return "lookups_edited:" + kind }

// PutLookupList replaces one editable list locally (blank and repeated names dropped, order
// kept) and marks it for the next push. Records keep whatever name they already have.
// An officer keeps its OfficerHidden flag by name.
func PutLookupList(ctx context.Context, db *sql.DB, kind string, values []string) ([]string, error) {
	if !editable(kind) {
		return nil, fmt.Errorf("%w: the %q list can't be edited here (only %s)", ErrInvalid, kind, strings.Join(EditableLists, ", "))
	}
	out := []string{}
	seen := map[string]bool{}
	for _, v := range values {
		v = strings.TrimSpace(v)
		if v != "" && !seen[v] {
			seen[v] = true
			out = append(out, v)
		}
	}
	err := inTx(ctx, db, func(tx *sql.Tx) error {
		hidden := map[string]bool{}
		rows, err := tx.QueryContext(ctx, "SELECT value FROM lookups WHERE kind = ? AND hidden", kind)
		if err != nil {
			return err
		}
		for rows.Next() {
			var v string
			if err := rows.Scan(&v); err != nil {
				rows.Close()
				return err
			}
			hidden[v] = true
		}
		rows.Close()
		if _, err := tx.ExecContext(ctx, "DELETE FROM lookups WHERE kind = ?", kind); err != nil {
			return err
		}
		for _, v := range out {
			if _, err := tx.ExecContext(ctx, "INSERT INTO lookups (kind, value, hidden) VALUES (?, ?, ?)", kind, v, hidden[v]); err != nil {
				return err
			}
		}
		_, err = tx.ExecContext(ctx, "INSERT INTO sync_state (k, v) VALUES (?, '1') ON CONFLICT(k) DO UPDATE SET v = '1'", editedKey(kind))
		return err
	})
	return out, err
}

// EditedLists are the lists changed here and not pushed yet, with their local values.
func EditedLists(ctx context.Context, db *sql.DB) (map[string][]Lookup, error) {
	out := map[string][]Lookup{}
	for _, kind := range EditableLists {
		v, err := GetState(ctx, db, editedKey(kind))
		if err != nil {
			return nil, err
		}
		if v != "1" {
			continue
		}
		vals := []Lookup{}
		rows, err := db.QueryContext(ctx, "SELECT value, hidden FROM lookups WHERE kind = ? ORDER BY rowid", kind)
		if err != nil {
			return nil, err
		}
		for rows.Next() {
			l := Lookup{Kind: kind}
			if err := rows.Scan(&l.Value, &l.Hidden); err != nil {
				rows.Close()
				return nil, err
			}
			vals = append(vals, l)
		}
		rows.Close()
		out[kind] = vals
	}
	return out, nil
}

// ListPushed clears the edited mark once the list is in the sheet.
func ListPushed(ctx context.Context, db *sql.DB, kind string) error {
	return SetState(ctx, db, editedKey(kind), "")
}
