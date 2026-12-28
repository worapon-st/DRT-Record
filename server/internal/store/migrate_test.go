package store

import (
	"context"
	"path/filepath"
	"testing"
)

// Migration 8 moves the per-device sub-type → type links into the lookups.
func TestMigrateSubTypeParents(t *testing.T) {
	ctx, path := context.Background(), filepath.Join(t.TempDir(), "old.db")
	db, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	for _, q := range []string{
		"ALTER TABLE lookups DROP COLUMN parent", "PRAGMA user_version = 7",
		"INSERT INTO lookups (kind, value) VALUES ('SubType', 'a'), ('SubType', 'b'), ('Type', 'a')",
		`INSERT INTO settings (k, v) VALUES ('app', '{"subTypeStyles":{"a":{"color":"","icon":"","parent":"T"},"b":{"color":"#fff","icon":""}}}')`,
	} {
		if _, err := db.Exec(q); err != nil {
			t.Fatal(err)
		}
	}
	db.Close()
	if db, err = Open(path); err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	ps, err := SubTypeParents(ctx, db)
	if err != nil || len(ps) != 1 || ps["a"] != "T" {
		t.Fatalf("parents = %v, %v", ps, err)
	}
	if v, _ := GetState(ctx, db, OfferParentsKey); v != "1" {
		t.Fatalf("offer = %q", v)
	}
}
