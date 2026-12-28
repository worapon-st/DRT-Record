package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"github.com/google/uuid"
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

// A list edited here has a token in sync_state (a new one per edit, so an edit made while a
// push runs is not taken for pushed) and a base: the list as it was before the first edit
// the sheet hasn't seen, which the push merges with (syncer.mergeList).
func editedKey(kind string) string { return "lookups_edited:" + kind }
func baseKey(kind string) string   { return "lookups_base:" + kind }

// OfferParentsKey marks a device upgraded from a version that kept each sub-type's type to
// itself: its links fill the sheet's blank SubTypeOf cells once (migration 8 sets it).
const OfferParentsKey = "offer_parents"

type queryer interface {
	QueryContext(context.Context, string, ...any) (*sql.Rows, error)
	QueryRowContext(context.Context, string, ...any) *sql.Row
	ExecContext(context.Context, string, ...any) (sql.Result, error)
}

func setState(ctx context.Context, q queryer, k, v string) error {
	_, err := q.ExecContext(ctx, "INSERT INTO sync_state (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v", k, v)
	return err
}

func state(ctx context.Context, q queryer, k string) (string, error) {
	var v string
	err := q.QueryRowContext(ctx, "SELECT v FROM sync_state WHERE k = ?", k).Scan(&v)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	return v, err
}

// PutLookupList replaces one editable list locally (blank and repeated names dropped, order
// kept) and marks it for the next push. Records keep whatever name they already have.
// A name keeps its OfficerHidden flag and its type (SubType); parents sets new types.
func PutLookupList(ctx context.Context, db *sql.DB, kind string, values []string, parents map[string]string) ([]string, error) {
	var out []string
	err := inTx(ctx, db, func(tx *sql.Tx) (err error) {
		out, err = putList(ctx, tx, kind, values, parents)
		return err
	})
	return out, err
}

func putList(ctx context.Context, tx *sql.Tx, kind string, values []string, parents map[string]string) ([]string, error) {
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
	before, err := localList(ctx, tx, kind)
	if err != nil {
		return nil, err
	}
	old := map[string]Lookup{}
	for _, l := range before {
		old[l.Value] = l
	}
	if _, err := tx.ExecContext(ctx, "DELETE FROM lookups WHERE kind = ?", kind); err != nil {
		return nil, err
	}
	for _, v := range out {
		parent := ""
		if kind == "SubType" {
			parent = old[v].Parent
			if p, ok := parents[v]; ok {
				parent = strings.TrimSpace(p)
			}
		}
		if _, err := tx.ExecContext(ctx, "INSERT INTO lookups (kind, value, hidden, parent) VALUES (?, ?, ?, ?)", kind, v, old[v].Hidden, parent); err != nil {
			return nil, err
		}
	}
	token, err := state(ctx, tx, editedKey(kind))
	if err != nil {
		return nil, err
	}
	if token == "" {
		b, err := json.Marshal(before)
		if err != nil {
			return nil, err
		}
		if err := setState(ctx, tx, baseKey(kind), string(b)); err != nil {
			return nil, err
		}
	}
	return out, setState(ctx, tx, editedKey(kind), uuid.NewString())
}

// ListEdit is a list changed here and not pushed yet. Base is nil when it isn't known (an
// edit made by a version that kept none).
type ListEdit struct {
	Token      string
	Base, List []Lookup
}

// EditedLists are the lists changed here and not pushed yet.
func EditedLists(ctx context.Context, db *sql.DB) (map[string]ListEdit, error) {
	out := map[string]ListEdit{}
	err := inTx(ctx, db, func(tx *sql.Tx) error {
		for _, kind := range EditableLists {
			var e ListEdit
			var err error
			if e.Token, err = state(ctx, tx, editedKey(kind)); err != nil {
				return err
			}
			if e.Token == "" {
				continue
			}
			base, err := state(ctx, tx, baseKey(kind))
			if err != nil {
				return err
			}
			if base != "" {
				if err := json.Unmarshal([]byte(base), &e.Base); err != nil {
					return err
				}
			}
			if e.List, err = localList(ctx, tx, kind); err != nil {
				return err
			}
			out[kind] = e
		}
		return nil
	})
	return out, err
}

// ListPushed clears the edited mark once e is in the sheet. When the list was edited again
// in the meantime the mark stays, and what was pushed becomes the base of the newer edit.
func ListPushed(ctx context.Context, db *sql.DB, kind string, e ListEdit) error {
	return inTx(ctx, db, func(tx *sql.Tx) error {
		token, err := state(ctx, tx, editedKey(kind))
		if err != nil {
			return err
		}
		if token != e.Token {
			b, err := json.Marshal(e.List)
			if err != nil {
				return err
			}
			return setState(ctx, tx, baseKey(kind), string(b))
		}
		if err := setState(ctx, tx, editedKey(kind), ""); err != nil {
			return err
		}
		return setState(ctx, tx, baseKey(kind), "")
	})
}

// SubTypeParents maps each sub-type of the local list to its problem type ("" left out).
func SubTypeParents(ctx context.Context, db *sql.DB) (map[string]string, error) {
	ls, err := localList(ctx, db, "SubType")
	if err != nil {
		return nil, err
	}
	out := map[string]string{}
	for _, l := range ls {
		if l.Parent != "" {
			out[l.Value] = l.Parent
		}
	}
	return out, nil
}
