package store

import (
	"context"
	"testing"
)

// An empty database takes the sample lists once, unmarked, with sub-type parents in settings.
func TestSeedLookups(t *testing.T) {
	db, ctx := testDB(t), context.Background()
	s := Seed{Types: []string{"A", "B"}, SubTypes: map[string][]string{"A": {"a1"}, "B": {"b1", "b2"}},
		Lists: map[string][]string{"Officer": {"o1"}}}
	if err := SeedLookups(ctx, db, s); err != nil {
		t.Fatal(err)
	}
	ls, _ := Lookups(ctx, db)
	if len(ls) != 6 {
		t.Fatalf("lookups = %v", ls)
	}
	st, _ := GetSettings(ctx, db)
	if st.SubTypeStyles["b2"].Parent != "B" {
		t.Fatalf("parents = %v", st.SubTypeStyles)
	}
	if ed, _ := EditedLists(ctx, db); len(ed) != 0 {
		t.Fatalf("seeded lists marked edited: %v", ed)
	}
	// a second start keeps what is there
	if _, err := PutLookupList(ctx, db, "Officer", []string{"x"}); err != nil {
		t.Fatal(err)
	}
	if err := SeedLookups(ctx, db, s); err != nil {
		t.Fatal(err)
	}
	if ls, _ := Lookups(ctx, db); len(ls) != 6 {
		t.Fatalf("seeded twice: %v", ls)
	}
}
