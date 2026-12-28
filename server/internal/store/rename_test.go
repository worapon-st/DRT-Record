package store

import (
	"context"
	"errors"
	"testing"
)

func TestTypedIDKeptAndChecked(t *testing.T) {
	ctx, db := context.Background(), testDB(t)
	r := sample("2026-03-01")
	r.ID = "0042/2569"
	a, err := CreateRecord(ctx, db, r, Actor{})
	if err != nil || a.ID != "0042/2569" {
		t.Fatalf("create = %+v, %v", a, err)
	}
	if _, err := CreateRecord(ctx, db, r, Actor{}); !errors.Is(err, ErrInvalid) {
		t.Fatalf("a second 0042/2569 = %v, want ErrInvalid", err)
	}
	r.ID = "42-2569"
	if _, err := CreateRecord(ctx, db, r, Actor{}); !errors.Is(err, ErrInvalid) {
		t.Fatalf("bad format = %v, want ErrInvalid", err)
	}
	// a correction on edit
	a.ID = "0043/2569"
	b, err := UpdateRecord(ctx, db, a.KeyID, a, Actor{})
	if err != nil || b.ID != "0043/2569" {
		t.Fatalf("update = %+v, %v", b, err)
	}
	// an edit that sends no ID keeps the one it has
	b.ID = ""
	c, err := UpdateRecord(ctx, db, b.KeyID, b, Actor{})
	if err != nil || c.ID != "0043/2569" {
		t.Fatalf("update without id = %+v, %v", c, err)
	}
}

func TestRestoreUndoesDelete(t *testing.T) {
	ctx, db := context.Background(), testDB(t)
	r, _ := CreateRecord(ctx, db, sample("2026-03-01"), Actor{})
	if err := DeleteRecord(ctx, db, r.KeyID, r.Rev, Actor{Officer: "ก", Reason: "ผิด"}); err != nil {
		t.Fatal(err)
	}
	if _, err := RestoreRecord(ctx, db, r.KeyID, r.Rev); !errors.Is(err, ErrConflict) {
		t.Fatalf("stale rev = %v, want ErrConflict", err)
	}
	got, err := RestoreRecord(ctx, db, r.KeyID, r.Rev+1)
	if err != nil || got.DeletedAt != "" || got.Rev != r.Rev+2 {
		t.Fatalf("restore = %+v, %v", got, err)
	}
	if n := count(t, db, "SELECT COUNT(*) FROM records WHERE key_id = ? AND deleted_at IS NULL", r.KeyID); n != 1 {
		t.Fatal("record still deleted")
	}
	if _, err := RestoreRecord(ctx, db, r.KeyID, got.Rev); !errors.Is(err, ErrNotFound) {
		t.Fatalf("restoring a live record = %v, want ErrNotFound", err)
	}
}

func TestRenameChangesItemsAndList(t *testing.T) {
	ctx, db := context.Background(), testDB(t)
	if _, err := PutLookupList(ctx, db, "SubType", []string{"เผา", "น้ำเสีย"}, nil); err != nil {
		t.Fatal(err)
	}
	a := sample("2026-03-01")
	a.SubType = "เผา"
	b := a
	b.Type = "สิ่งแวดล้อม"
	ra, _ := CreateRecord(ctx, db, a, Actor{})
	CreateRecord(ctx, db, b, Actor{})
	n, err := RenameValue(ctx, db, "SubType", "เผา", "เผาขยะ", a.Type)
	if err != nil || n != 1 {
		t.Fatalf("rename = %d, %v", n, err)
	}
	got, _ := GetRecord(ctx, db, ra.KeyID)
	if got.SubType != "เผาขยะ" || got.Rev != ra.Rev+1 {
		t.Fatalf("record = %+v", got)
	}
	// the other type's record still says เผา, so the list keeps it next to the new name
	ls, _ := Lookups(ctx, db)
	var vals []string
	for _, l := range ls {
		if l.Kind == "SubType" {
			vals = append(vals, l.Value)
		}
	}
	if len(vals) != 3 || vals[0] != "เผา" || vals[1] != "เผาขยะ" {
		t.Fatalf("list = %v", vals)
	}
	if q := count(t, db, "SELECT COUNT(*) FROM outbox WHERE key_id = ? AND op = 'update'", ra.KeyID); q != 1 {
		t.Fatalf("outbox updates = %d, want 1", q)
	}
}

// A channel renames like the other lists: the list entry and every record that uses it.
func TestRenameChannel(t *testing.T) {
	db, ctx := testDB(t), context.Background()
	if _, err := PutLookupList(ctx, db, "Channel", []string{"สายด่วน", "ไปรษณีย์"}, nil); err != nil {
		t.Fatal(err)
	}
	r, err := CreateRecord(ctx, db, Record{AcceptDate: "2026-01-02", Channel: "สายด่วน"}, Actor{})
	if err != nil {
		t.Fatal(err)
	}
	if n, err := RenameValue(ctx, db, "Channel", "สายด่วน", "สายด่วน 1166", ""); err != nil || n != 1 {
		t.Fatalf("renamed %d, %v", n, err)
	}
	if got, _ := GetRecord(ctx, db, r.KeyID); got.Channel != "สายด่วน 1166" {
		t.Fatalf("channel = %q", got.Channel)
	}
	ls, _ := Lookups(ctx, db)
	found := false
	for _, l := range ls {
		found = found || (l.Kind == "Channel" && l.Value == "สายด่วน 1166")
	}
	if !found {
		t.Fatalf("list = %v", ls)
	}
}
