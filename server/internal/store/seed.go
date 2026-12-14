package store

import (
	"context"
	"database/sql"
)

// Seed is a starting set of lookup lists for a new organization, in list order.
// SubTypes maps each type to its sub-types.
type Seed struct {
	Lists    map[string][]string // kind → values (Type is filled from SubTypes' order when absent)
	Types    []string
	SubTypes map[string][]string
}

// SeedLookups fills an empty database with s. The lists are not marked as edited, so the
// first pull from a connected sheet replaces them with the sheet's own; the sub-types'
// parents go into this device's settings, as Settings saves them. A database that already
// has lookups or records is left alone.
func SeedLookups(ctx context.Context, db *sql.DB, s Seed) error {
	var n int
	if err := db.QueryRowContext(ctx, "SELECT (SELECT count(*) FROM lookups) + (SELECT count(*) FROM records)").Scan(&n); err != nil || n > 0 {
		return err
	}
	st, err := GetSettings(ctx, db)
	if err != nil {
		return err
	}
	err = inTx(ctx, db, func(tx *sql.Tx) error {
		add := func(kind, v string) error {
			_, err := tx.ExecContext(ctx, "INSERT OR IGNORE INTO lookups (kind, value) VALUES (?, ?)", kind, v)
			return err
		}
		for _, t := range s.Types {
			if err := add("Type", t); err != nil {
				return err
			}
			for _, sub := range s.SubTypes[t] {
				if err := add("SubType", sub); err != nil {
					return err
				}
				st.SubTypeStyles[sub] = TypeStyle{Parent: t}
			}
		}
		for kind, vs := range s.Lists {
			for _, v := range vs {
				if err := add(kind, v); err != nil {
					return err
				}
			}
		}
		return nil
	})
	if err != nil {
		return err
	}
	_, err = PutSettings(ctx, db, st)
	return err
}
