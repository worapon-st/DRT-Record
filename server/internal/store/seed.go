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
// first pull from a connected sheet replaces them with the sheet's own. A database that
// already has lookups or records is left alone.
func SeedLookups(ctx context.Context, db *sql.DB, s Seed) error {
	var n int
	if err := db.QueryRowContext(ctx, "SELECT (SELECT count(*) FROM lookups) + (SELECT count(*) FROM records)").Scan(&n); err != nil || n > 0 {
		return err
	}
	return inTx(ctx, db, func(tx *sql.Tx) error {
		add := func(kind, v, parent string) error {
			_, err := tx.ExecContext(ctx, "INSERT OR IGNORE INTO lookups (kind, value, parent) VALUES (?, ?, ?)", kind, v, parent)
			return err
		}
		for _, t := range s.Types {
			if err := add("Type", t, ""); err != nil {
				return err
			}
			for _, sub := range s.SubTypes[t] {
				if err := add("SubType", sub, t); err != nil {
					return err
				}
			}
		}
		for kind, vs := range s.Lists {
			for _, v := range vs {
				if err := add(kind, v, ""); err != nil {
					return err
				}
			}
		}
		return nil
	})
}
