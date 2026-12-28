package store

import (
	"context"
	"database/sql"
	"fmt"
	"strings"
)

// RenameValue renames one name of an editable list (Type, SubType, Officer or Channel) and every
// live item that uses it, each change queued like an edit, so the sheet gets the new name
// too. For a SubType, typ limits the change to records of that problem type (a sub-type
// name can sit under two types). The list keeps the old name while other items still use
// it. It returns how many items changed.
func RenameValue(ctx context.Context, db *sql.DB, kind, from, to, typ string) (int, error) {
	from, to, typ = strings.TrimSpace(from), strings.TrimSpace(to), strings.TrimSpace(typ)
	if !editable(kind) {
		return 0, fmt.Errorf("%w: the %q list can't be renamed here", ErrInvalid, kind)
	}
	if from == "" || to == "" || from == to {
		return 0, fmt.Errorf("%w: from and to must be two different names", ErrInvalid)
	}
	col := map[string]string{"Type": "type", "SubType": "sub_type", "Officer": "officer", "Channel": "channel"}[kind]
	n := 0
	err := inTx(ctx, db, func(tx *sql.Tx) error {
		where, args := col+" = ? AND deleted_at IS NULL", []any{from}
		if kind == "SubType" && typ != "" {
			where += " AND type = ?"
			args = append(args, typ)
		}
		recs, err := collect(ctx, tx, "SELECT "+recordCols+" FROM records WHERE "+where, args, scanRecord)
		if err != nil {
			return err
		}
		at := now()
		for _, r := range recs {
			base := r.Rev
			switch kind {
			case "Type":
				r.Type = to
			case "SubType":
				r.SubType = to
			case "Channel":
				r.Channel = to
			default:
				r.Officer = to
			}
			r.Rev, r.UpdatedAt = r.Rev+1, at
			if _, err := tx.ExecContext(ctx, "UPDATE records SET "+col+" = ?, rev = ?, updated_at = ? WHERE key_id = ?", to, r.Rev, at, r.KeyID); err != nil {
				return err
			}
			if err := logAndQueue(ctx, tx, RegRecord, r.KeyID, r, "update", base, Actor{}, at); err != nil {
				return err
			}
			n++
		}
		if kind == "Officer" { // letters name an officer too
			docs, err := collect(ctx, tx, "SELECT "+docCols+" FROM docs WHERE officer = ? AND deleted_at IS NULL", []any{from}, scanDoc)
			if err != nil {
				return err
			}
			for _, d := range docs {
				base := d.Rev
				d.Officer, d.Rev, d.UpdatedAt = to, d.Rev+1, at
				if _, err := tx.ExecContext(ctx, "UPDATE docs SET officer = ?, rev = ?, updated_at = ? WHERE key_id = ?", to, d.Rev, at, d.KeyID); err != nil {
					return err
				}
				if err := logAndQueue(ctx, tx, d.Register, d.KeyID, d, "update", base, Actor{}, at); err != nil {
					return err
				}
				n++
			}
		}
		return nil
	})
	if err != nil {
		return 0, err
	}
	if kind == "Type" { // its sub-types stay under it
		ps, err := SubTypeParents(ctx, db)
		if err != nil {
			return n, err
		}
		moved := map[string]string{}
		for sub, p := range ps {
			if p == from {
				moved[sub] = to
			}
		}
		if len(moved) > 0 {
			subs, err := localList(ctx, db, "SubType")
			if err != nil {
				return n, err
			}
			names := make([]string, len(subs))
			for i, l := range subs {
				names[i] = l.Value
			}
			if _, err := PutLookupList(ctx, db, "SubType", names, moved); err != nil {
				return n, err
			}
		}
	}
	// The list: the new name takes the old one's place, unless something still uses the old name.
	ls, err := Lookups(ctx, db)
	if err != nil {
		return n, err
	}
	var still int
	if err := db.QueryRowContext(ctx, "SELECT COUNT(*) FROM records WHERE "+col+" = ? AND deleted_at IS NULL", from).Scan(&still); err != nil {
		return n, err
	}
	var vals []string
	var old Lookup
	for _, l := range ls {
		if l.Kind != kind {
			continue
		}
		if l.Value == from {
			old = l
		}
		switch {
		case l.Value == from && still > 0:
			vals = append(vals, from, to)
		case l.Value == from:
			vals = append(vals, to)
		default:
			vals = append(vals, l.Value)
		}
	}
	if len(vals) == 0 {
		return n, nil // no list from the sheet yet: the records alone carry the name
	}
	var parents map[string]string
	if old.Parent != "" {
		parents = map[string]string{to: old.Parent}
	}
	if _, err = PutLookupList(ctx, db, kind, vals, parents); err == nil && old.Hidden {
		_, err = db.ExecContext(ctx, "UPDATE lookups SET hidden = 1 WHERE kind = ? AND value = ?", kind, to)
	}
	return n, err
}

// collect runs a query and scans every row with scan.
func collect[T any](ctx context.Context, tx *sql.Tx, q string, args []any, scan func(scanner) (T, error)) ([]T, error) {
	rows, err := tx.QueryContext(ctx, q, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []T
	for rows.Next() {
		v, err := scan(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, v)
	}
	return out, rows.Err()
}
