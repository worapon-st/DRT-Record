package syncer

import (
	"context"
	"fmt"
	"testing"

	"github.com/worapon-st/drt-complain-tracker/server/internal/store"
)

// Moving to a new, empty sheet: the newest N records are written with their own IDs, a
// record typed here but not yet pushed gets the next free ID, and the records left out
// drop locally on the pull (the sheet is the source).
func TestCopyToEmptySheet(t *testing.T) {
	f := arrayKeyed()
	s, db := device(t, f)
	ctx := context.Background()
	for i := 1; i <= 60; i++ {
		if _, err := db.Exec(`INSERT INTO records (key_id, id, accept_date, reporter, description, rev, updated_at)
			VALUES (?, ?, ?, 'r', 'd', 2, '2026-12-01T00:00:00Z')`,
			fmt.Sprintf("old%d", i), fmt.Sprintf("%04d/2569", i), fmt.Sprintf("2026-%02d-%02d", 1+i/28, 1+i%28)); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := store.CreateRecord(ctx, db, store.Record{AcceptDate: "2026-12-04", Reporter: "n", Description: "new"}, store.Actor{}); err != nil {
		t.Fatal(err)
	}

	res, err := s.CopyToSheet(ctx, 50)
	if err != nil {
		t.Fatal(err)
	}
	if res.Queued[store.RegRecord] != 50 || res.Push.Pushed != 51 {
		t.Fatalf("copy = %+v", res)
	}
	// The pending create was queued before the copy, so it is written first, but it must
	// not take a copied ID.
	if got := f.Get(rt, headerRow, 1); got != "0061/2569" {
		t.Fatalf("new record ID = %#v", got)
	}
	first := headerRow + 1
	if got := f.Get(rt, first, 1); got != "0011/2569" {
		t.Fatalf("first row ID = %#v, want the oldest copied (0011/2569)", got)
	}
	if got := f.Get(rt, first+49, 1); got != "0060/2569" {
		t.Fatalf("row 50 ID = %#v", got)
	}
	if got := num(f.Get(rt, first, colRev)); got != 2 {
		t.Fatalf("rev = %#v, want 2", got)
	}
	if n := count(t, db, "SELECT COUNT(*) FROM records"); n != 51 {
		t.Fatalf("local records = %d, want 51", n)
	}
	if n := count(t, db, "SELECT COUNT(*) FROM records WHERE key_id = 'R00112569'"); n != 1 {
		t.Fatal("copied record not re-keyed to the sheet's KeyID")
	}

	// The tab now has data: a second run copies nothing.
	res, err = s.CopyToSheet(ctx, 50)
	if err != nil {
		t.Fatal(err)
	}
	if len(res.Skipped) != 1 || res.Queued[store.RegRecord] != 0 {
		t.Fatalf("second copy = %+v", res)
	}
}
