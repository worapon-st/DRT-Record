package syncer

import (
	"context"
	"testing"

	"github.com/worapon-st/drt-complain-tracker/server/internal/store"
)

// TestTwoDevicesEndToEnd walks one sheet through two devices the way an
// office uses it: every form field (address, contact, ผู้ถูกร้อง, ตำบล,
// จังหวัด) reaches the sheet and the other device, a reordered list reaches
// the database tab in that order, a stale edit is reported as a conflict
// and never overwrites, and the sheet's formula columns are never written.
func TestTwoDevicesEndToEnd(t *testing.T) {
	ctx := context.Background()
	f := template()
	formula := addRow(f, map[int]any{0: "k1", 1: "0001/2569", 3: "2026-01-05", 6: "ผู้ร้องเดิม", 9: "เดิม", 18: "=FORMULA"})
	a, dbA := device(t, f)
	b, dbB := device(t, f)
	mustSync(t, a)
	mustSync(t, b)

	// A adds a complaint with every field filled in.
	in := store.Record{AcceptDate: "2026-03-02", Topic: "ร้านขายของหมดอายุ", Description: "ซื้อนมหมดอายุ",
		Reporter: "นายทดสอบ", Address: "12 หมู่ 3", Contact: "081 234 5678", Respondent: "ร้านตัวอย่าง",
		Channel: "ไปรษณีย์", District: "เมืองนครปฐม", SubDistrict: "พระปฐมเจดีย์", Type: "เหตุเดือดร้อนรำคาญ", State: "รอรับเรื่อง"}
	n, err := store.CreateRecord(ctx, dbA, in, store.Actor{})
	if err != nil {
		t.Fatal(err)
	}
	mustSync(t, a)
	n, _ = func() (store.Record, error) { // re-keyed by the push
		rs, err := store.ListRecords(ctx, dbA, store.ListQuery{Search: "ร้านขายของหมดอายุ"})
		if err != nil || len(rs) != 1 {
			t.Fatalf("after push A has %d, %v", len(rs), err)
		}
		return rs[0], nil
	}()
	if n.ID != "0002/2569" { // the fake has no column-A formula, so the KeyID stays the UUID
		t.Fatalf("not allocated: id %q key %q", n.ID, n.KeyID)
	}
	mustSync(t, b)
	got, err := store.GetRecord(ctx, dbB, n.KeyID)
	if err != nil {
		t.Fatalf("B missing the record: %v", err)
	}
	for name, pair := range map[string][2]string{
		"address": {got.Address, in.Address}, "contact": {got.Contact, in.Contact}, "respondent": {got.Respondent, in.Respondent},
		"subDistrict": {got.SubDistrict, in.SubDistrict}, "topic": {got.Topic, in.Topic}, "channel": {got.Channel, in.Channel},
	} {
		if pair[0] != pair[1] {
			t.Errorf("B %s = %q, want %q", name, pair[0], pair[1])
		}
	}

	// A reorders SubType; the database tab and B follow.
	if _, err := store.PutLookupList(ctx, dbA, "SubType", []string{"การพนัน", "กลิ่นเหม็น"}, nil); err != nil {
		t.Fatal(err)
	}
	mustSync(t, a)
	if x, y := f.Get("database", 1, 2), f.Get("database", 2, 2); x != "การพนัน" || y != "กลิ่นเหม็น" {
		t.Fatalf("database SubType = %v, %v", x, y)
	}
	mustSync(t, b)
	ls, _ := store.Lookups(ctx, dbB)
	var subs []string
	for _, l := range ls {
		if l.Kind == "SubType" {
			subs = append(subs, l.Value)
		}
	}
	if len(subs) != 2 || subs[0] != "การพนัน" {
		t.Fatalf("B SubType order = %v", subs)
	}

	// Both edit the same record; B first, so A's stale edit is a conflict.
	rb, _ := store.GetRecord(ctx, dbB, n.KeyID)
	rb.State = "ระหว่างดำเนินการ"
	if _, err := store.UpdateRecord(ctx, dbB, n.KeyID, rb, store.Actor{}); err != nil {
		t.Fatal(err)
	}
	mustSync(t, b)
	ra, _ := store.GetRecord(ctx, dbA, n.KeyID)
	ra.Contact = "02 000 0000"
	if _, err := store.UpdateRecord(ctx, dbA, n.KeyID, ra, store.Actor{}); err != nil {
		t.Fatal(err)
	}
	push, _ := mustSync(t, a)
	if push.Conflicts != 1 {
		t.Fatalf("stale edit: conflicts = %d, want 1", push.Conflicts)
	}
	row := -1
	for r := range f.Tabs[rt] {
		if f.Get(rt, r, 0) == n.KeyID {
			row = r
		}
	}
	if row < 0 {
		t.Fatal("record row not found on the sheet")
	}
	if c := f.Get(rt, row, 8); c != in.Contact {
		t.Fatalf("stale edit overwrote contact: %v", c)
	}
	if s := f.Get(rt, row, 13); s != "ระหว่างดำเนินการ" {
		t.Fatalf("B's state lost: %v", s)
	}
	if v := f.Get(rt, formula, 18); v != "=FORMULA" {
		t.Fatalf("formula column written: %v", v)
	}
	for r := headerRow; r < len(f.Tabs[rt]); r++ {
		if f.Get(rt, r, 1) != nil && f.Get(rt, r, 1) != "" && (f.Get(rt, r, 0) == nil || f.Get(rt, r, 0) == "") {
			t.Fatalf("row %d has an ID but no KeyID", r)
		}
	}
}
