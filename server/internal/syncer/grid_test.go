package syncer

import (
	"context"
	"testing"

	"github.com/worapon-st/drt-complain-tracker/server/internal/store"
)

// A fresh copy of the template ("DRT-Renew") had a record tab only 29 columns wide (A–AC),
// so writing the app's AD–AF headers failed with "exceeds grid limits". Sync must grow the
// tab first, and grow it again when a new record goes past its last row.
func TestSyncGrowsSmallGrid(t *testing.T) {
	f := template()
	addRow(f, map[int]any{0: "k1", 1: "0001/2569", 3: "2026-01-05", 6: "a", 9: "b"})
	f.Grid = map[string][2]int{rt: {headerRow + 1, 29}, "database": {4, 12}}
	s, db := device(t, f)
	ctx := context.Background()
	mustSync(t, s)

	if got := f.Grid[rt]; got[1] < colSubDist+1 {
		t.Fatalf("record grid = %v, want at least %d columns", got, colSubDist+1)
	}
	if f.Get(rt, headerRow-1, colRev) != "Rev" || f.Get(rt, headerRow-1, colSubDist) != "SubDistrict" {
		t.Fatal("app headers missing")
	}
	if f.Get("database", 0, 12) != "SubDistrict" || f.Grid["database"][0] < 107 {
		t.Fatalf("database grid = %v", f.Grid["database"])
	}

	// The tab holds exactly its rows: a new record needs one more.
	calls := f.GridCalls
	if _, err := store.CreateRecord(ctx, db, store.Record{AcceptDate: "2026-02-01", Reporter: "r", Description: "d", SubDistrict: "ศาลายา"}, store.Actor{}); err != nil {
		t.Fatal(err)
	}
	push, _ := mustSync(t, s)
	if push.Pushed != 1 {
		t.Fatalf("push = %+v", push)
	}
	if got := f.Get(rt, headerRow+1, 1); got != "0002/2569" {
		t.Fatalf("new row ID = %#v", got)
	}
	if f.GridCalls == calls {
		t.Fatal("new row written without growing the grid")
	}

	// Once the layout is in place, a sync with nothing new doesn't check the grid again.
	calls = f.GridCalls
	mustSync(t, s)
	if f.GridCalls != calls {
		t.Fatalf("idle sync called EnsureGrid %d times", f.GridCalls-calls)
	}
}
