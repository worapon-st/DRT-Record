package syncer

import (
	"context"
	"errors"
	"testing"

	"github.com/worapon-st/drt-complain-tracker/server/internal/sheets"
	"github.com/worapon-st/drt-complain-tracker/server/internal/store"
)

// emptyCopy is a new sheet made from the template: no rows yet, and a database tab
// holding only its own Type list.
func emptyCopy() *sheets.Fake {
	f := template()
	f.Tabs["database"] = nil
	f.Set("database", 0, 0, "Type")
	f.Set("database", 1, 0, "ประเภทชีตใหม่")
	f.Set("database", 0, 1, "Officer") // header only: gets this device's officers
	return f
}

func TestSwitchSheetClearsCacheAndCarriesLists(t *testing.T) {
	ctx := context.Background()
	old := template()
	addRow(old, map[int]any{0: "k1", 1: "0001/2569", 3: "15/02/2569", 6: "ผู้ร้อง", 9: "เรื่องเดิม"})
	cur := old
	s, db := device(t, old)
	s.Connect = func(context.Context, []byte, string) (sheets.Client, error) { return cur, nil }
	mustSync(t, s)
	if n := count(t, db, "SELECT COUNT(*) FROM records"); n != 1 {
		t.Fatalf("records before switch = %d", n)
	}

	// a change not yet in the old sheet blocks the switch
	if _, err := store.CreateRecord(ctx, db, store.Record{AcceptDate: "2026-03-01", Description: "ค้าง"}, store.Actor{}); err != nil {
		t.Fatal(err)
	}
	st, _ := store.GetSettings(ctx, db)
	st.SheetURL = "https://docs.google.com/spreadsheets/d/2ZzYyXxWwVvUuTtSsRrQqPpOo9876543210-new/edit"
	if _, err := s.SaveSettings(ctx, st); !errors.Is(err, store.ErrPending) {
		t.Fatalf("switch with pending items: err = %v, want ErrPending", err)
	}
	if got, _ := store.GetSettings(ctx, db); got.SheetKey() == st.SheetKey() {
		t.Fatal("refused switch still saved the new sheet")
	}
	mustSync(t, s) // reaches the old sheet

	if _, err := s.SaveSettings(ctx, st); err != nil {
		t.Fatal(err)
	}
	for _, q := range []string{"SELECT COUNT(*) FROM records", "SELECT COUNT(*) FROM outbox", "SELECT COUNT(*) FROM change_log"} {
		if n := count(t, db, q); n != 0 {
			t.Errorf("%s = %d after switch", q, n)
		}
	}

	cur = emptyCopy()
	push, pull := mustSync(t, s) // a new sheet with no records must not fail
	if push.Pushed != 0 || pull.Records != 0 {
		t.Errorf("first sync with the new sheet: push %+v pull %+v", push, pull)
	}
	if got := cur.Get("database", 1, 1); got != "เจ้าหน้าที่ทดสอบ" {
		t.Errorf("new sheet Officer[0] = %v, want this device's officer", got)
	}
	if got := cur.Get("database", 1, 0); got != "ประเภทชีตใหม่" {
		t.Errorf("new sheet's own Type list was overwritten: %v", got)
	}
	ls, _ := store.Lookups(ctx, db)
	have := map[string]bool{}
	for _, l := range ls {
		have[l.Kind+"="+l.Value] = true
		if l.Kind == "Officer" && l.Value == "เจ้าหน้าที่ซ่อน" && !l.Hidden {
			t.Error("hidden officer lost its flag")
		}
	}
	for _, want := range []string{"Type=ประเภทชีตใหม่", "Officer=เจ้าหน้าที่ทดสอบ", "District=กำแพงแสน", "State=ยุติ", "Channel=ไปรษณีย์"} {
		if !have[want] {
			t.Errorf("missing lookup %s after switch", want)
		}
	}
	if have["Type=เหตุเดือดร้อนรำคาญ"] {
		t.Error("old sheet's Type list kept although the new sheet has its own")
	}

	// a record added now goes to the new sheet with the first ID
	if _, err := store.CreateRecord(ctx, db, store.Record{AcceptDate: "2026-03-01", Description: "ใหม่"}, store.Actor{}); err != nil {
		t.Fatal(err)
	}
	if push, _ := mustSync(t, s); push.Pushed != 1 {
		t.Errorf("push to new sheet = %+v", push)
	}
	if n := count(t, db, "SELECT COUNT(*) FROM records"); n != 1 {
		t.Errorf("records after first add = %d", n)
	}
	// the lists are carried once only
	cur.Set("database", 1, 1, "")
	mustSync(t, s)
	if got := cur.Get("database", 1, 1); got != "" && got != nil {
		t.Errorf("lists carried again: %v", got)
	}
}

// Reconnecting to the same link after its rows were cleared: a plain sync refuses the
// empty read, ClearCache lets the next sync load the sheet as it is.
func TestClearCacheLoadsEmptiedSheet(t *testing.T) {
	ctx := context.Background()
	cur := template()
	addRow(cur, map[int]any{0: "k1", 1: "0001/2569", 3: "15/02/2569", 6: "ผู้ร้อง", 9: "เรื่องเดิม"})
	s, db := device(t, cur)
	s.Connect = func(context.Context, []byte, string) (sheets.Client, error) { return cur, nil }
	mustSync(t, s)

	cur = emptyCopy()
	if _, _, err := s.Sync(ctx); err == nil {
		t.Fatal("sync with cached rows and an empty tab should refuse")
	}
	if _, err := store.CreateRecord(ctx, db, store.Record{AcceptDate: "2026-03-01", Description: "ค้าง"}, store.Actor{}); err != nil {
		t.Fatal(err)
	}
	if err := s.ClearCache(ctx); !errors.Is(err, store.ErrPending) {
		t.Fatalf("clear with a pending item: %v, want ErrPending", err)
	}
	if _, err := db.Exec("DELETE FROM outbox"); err != nil {
		t.Fatal(err)
	}
	if err := s.ClearCache(ctx); err != nil {
		t.Fatal(err)
	}
	if _, pull := mustSync(t, s); pull.Records != 0 {
		t.Errorf("pull = %+v", pull)
	}
	if n := count(t, db, "SELECT COUNT(*) FROM records"); n != 0 {
		t.Errorf("records = %d", n)
	}
	if got := cur.Get("database", 1, 1); got != "เจ้าหน้าที่ทดสอบ" {
		t.Errorf("officer list not carried: %v", got)
	}
}
