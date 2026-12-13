package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"path/filepath"
	"testing"
)

func testDB(t *testing.T) *sql.DB {
	t.Helper()
	db, err := Open(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	return db
}

func sample(date string) Record {
	return Record{AcceptDate: date, Reporter: "ผู้ร้องทดสอบ", Description: "กลิ่นเหม็นจากโรงงาน",
		District: "เมืองนครปฐม", Type: "เหตุเดือดร้อนรำคาญ", State: "รอรับเรื่อง"}
}

var officer = Actor{Officer: "เจ้าหน้าที่ทดสอบ"}

func count(t *testing.T, db *sql.DB, q string, args ...any) int {
	t.Helper()
	var n int
	if err := db.QueryRow(q, args...).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

// Adds and edits are queued for the sheet but not logged: only deletes go in the change log.
func TestCreateLeavesIDForPushAndLogs(t *testing.T) {
	ctx, db := context.Background(), testDB(t)
	r, err := CreateRecord(ctx, db, sample("2026-03-01"), officer)
	if err != nil {
		t.Fatal(err)
	}
	if r.KeyID == "" || r.ID != "" || r.Rev != 0 {
		t.Fatalf("got keyId=%q id=%q rev=%d; want new keyId, empty id, rev 0", r.KeyID, r.ID, r.Rev)
	}
	r.State = "ยุติ"
	if _, err := UpdateRecord(ctx, db, r.KeyID, r, Actor{}); err != nil {
		t.Fatalf("an edit needs no officer or reason: %v", err)
	}
	if n := count(t, db, "SELECT COUNT(*) FROM change_log WHERE key_id = ?", r.KeyID); n != 0 {
		t.Fatalf("change_log rows = %d, want 0 (adds and edits aren't logged)", n)
	}
	if n := count(t, db, "SELECT COUNT(*) FROM outbox WHERE key_id = ? AND op = 'create'", r.KeyID); n != 1 {
		t.Fatalf("outbox rows = %d, want 1", n)
	}
}

func TestValidation(t *testing.T) {
	ctx, db := context.Background(), testDB(t)
	bad := sample("2026-03-01")
	bad.Reporter = "  "
	bad.Description = ""
	if r, err := CreateRecord(ctx, db, bad, officer); err != nil || r.Reporter != "-" || r.Description != "-" {
		t.Fatalf("blank reporter and description: got %q %q, err = %v, want both \"-\"", r.Reporter, r.Description, err)
	}
	if _, err := CreateRecord(ctx, db, sample("01/03/2026"), officer); !errors.Is(err, ErrInvalid) {
		t.Fatalf("bad date: err = %v, want ErrInvalid", err)
	}
	r, _ := CreateRecord(ctx, db, sample("2026-03-01"), officer)
	if err := DeleteRecord(ctx, db, r.KeyID, r.Rev, Actor{Reason: "ซ้ำ"}); !errors.Is(err, ErrInvalid) {
		t.Fatalf("delete without officer: err = %v, want ErrInvalid", err)
	}
	if err := DeleteRecord(ctx, db, r.KeyID, r.Rev, Actor{Officer: "เจ้าหน้าที่ทดสอบ"}); !errors.Is(err, ErrInvalid) {
		t.Fatalf("delete without reason: err = %v, want ErrInvalid", err)
	}
	if n := count(t, db, "SELECT COUNT(*) FROM records"); n != 2 { // the blank one and the one deleted below
		t.Fatalf("rejected writes left rows behind: %d records", n)
	}
}

func TestUnknownOfficerRejectedOnceLookupsExist(t *testing.T) {
	ctx, db := context.Background(), testDB(t)
	r, _ := CreateRecord(ctx, db, sample("2026-03-01"), officer)
	if _, err := db.Exec("INSERT INTO lookups (kind, value) VALUES ('Officer', 'เจ้าหน้าที่ซ่อน')"); err != nil {
		t.Fatal(err)
	}
	if err := DeleteRecord(ctx, db, r.KeyID, r.Rev, Actor{Officer: "เจ้าหน้าที่ทดสอบ", Reason: "ซ้ำ"}); !errors.Is(err, ErrInvalid) {
		t.Fatalf("err = %v, want ErrInvalid for officer not in lookups", err)
	}
	if err := DeleteRecord(ctx, db, r.KeyID, r.Rev, Actor{Officer: "เจ้าหน้าที่ซ่อน", Reason: "ซ้ำ"}); err != nil {
		t.Fatalf("known officer rejected: %v", err)
	}
}

func TestUpdateStaleRevConflicts(t *testing.T) {
	ctx, db := context.Background(), testDB(t)
	r, _ := CreateRecord(ctx, db, sample("2026-03-01"), officer)
	edit := Actor{Officer: "เจ้าหน้าที่ทดสอบ", Reason: "แก้ไขสถานะ"}

	a := r
	a.State = "ระหว่างดำเนินการ"
	got, err := UpdateRecord(ctx, db, r.KeyID, a, edit)
	if err != nil {
		t.Fatal(err)
	}
	if got.Rev != 1 || got.State != "ระหว่างดำเนินการ" {
		t.Fatalf("got rev=%d state=%q", got.Rev, got.State)
	}

	stale := r // still rev 0
	stale.State = "ยุติ"
	if _, err := UpdateRecord(ctx, db, r.KeyID, stale, edit); !errors.Is(err, ErrConflict) {
		t.Fatalf("stale update: err = %v, want ErrConflict", err)
	}
	if cur, _ := GetRecord(ctx, db, r.KeyID); cur.State != "ระหว่างดำเนินการ" {
		t.Fatalf("stale write overwrote state: %q", cur.State)
	}
	if n := count(t, db, "SELECT base_rev FROM outbox WHERE key_id = ? AND op = 'update'", r.KeyID); n != 0 {
		t.Fatalf("outbox base_rev = %d, want 0 (rev the edit was based on)", n)
	}
}

func TestSoftDelete(t *testing.T) {
	ctx, db := context.Background(), testDB(t)
	r, _ := CreateRecord(ctx, db, sample("2026-03-01"), officer)
	del := Actor{Officer: "เจ้าหน้าที่ทดสอบ", Reason: "บันทึกซ้ำ"}
	if err := DeleteRecord(ctx, db, r.KeyID, 5, del); !errors.Is(err, ErrConflict) {
		t.Fatalf("delete with stale rev: err = %v, want ErrConflict", err)
	}
	if err := DeleteRecord(ctx, db, r.KeyID, r.Rev, del); err != nil {
		t.Fatal(err)
	}
	if err := DeleteRecord(ctx, db, r.KeyID, r.Rev+1, del); !errors.Is(err, ErrNotFound) {
		t.Fatalf("second delete: err = %v, want ErrNotFound", err)
	}
	if list, _ := ListRecords(ctx, db, ListQuery{}); len(list) != 0 {
		t.Fatalf("deleted record still listed")
	}
	if list, _ := ListRecords(ctx, db, ListQuery{IncludeDeleted: true}); len(list) != 1 || list[0].DeletedAt == "" {
		t.Fatalf("row should be kept with deleted_at set: %+v", list)
	}
	hist, _ := History(ctx, db, r.KeyID)
	if len(hist) != 1 || hist[0].Action != "delete" || hist[0].Reason != "บันทึกซ้ำ" {
		t.Fatalf("history = %+v", hist)
	}
}

func TestListFilters(t *testing.T) {
	ctx, db := context.Background(), testDB(t)
	for _, d := range []string{"2025-12-31", "2026-01-15", "2026-06-01"} {
		if _, err := CreateRecord(ctx, db, sample(d), officer); err != nil {
			t.Fatal(err)
		}
	}
	other := sample("2026-02-01")
	other.Reporter, other.Description = "ผู้ร้องสอง", "ถนนชำรุด 100%"
	if _, err := CreateRecord(ctx, db, other, officer); err != nil {
		t.Fatal(err)
	}

	cases := []struct {
		name string
		q    ListQuery
		want int
	}{
		{"year", ListQuery{Year: "2026"}, 3},
		{"range", ListQuery{From: "2026-01-01", To: "2026-02-01"}, 2},
		{"search", ListQuery{Search: "ผู้ร้องสอง"}, 1},
		{"like wildcard is literal", ListQuery{Search: "%"}, 1},
	}
	for _, c := range cases {
		got, err := ListRecords(ctx, db, c.q)
		if err != nil {
			t.Fatal(err)
		}
		if len(got) != c.want {
			t.Errorf("%s: got %d records, want %d", c.name, len(got), c.want)
		}
	}

	desc, _ := ListRecords(ctx, db, ListQuery{Sort: "acceptDate", Desc: true})
	if desc[0].AcceptDate != "2026-06-01" || desc[len(desc)-1].AcceptDate != "2025-12-31" {
		t.Errorf("desc order wrong: first %s last %s", desc[0].AcceptDate, desc[len(desc)-1].AcceptDate)
	}
	// An unknown sort key must fall back, never reach SQL.
	if _, err := ListRecords(ctx, db, ListQuery{Sort: "1; DROP TABLE records"}); err != nil {
		t.Errorf("bad sort key: %v", err)
	}
}

func TestSameDayOrdersByID(t *testing.T) {
	ctx, db := context.Background(), testDB(t)
	day := map[string]string{"0974/2569": "2026-01-12", "0977/2569": "2026-01-12", "0975/2569": "2026-01-12",
		"0978/2569": "2026-01-11", "": "2026-01-12"}
	for id, d := range day {
		r, err := CreateRecord(ctx, db, sample(d), officer)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := db.Exec("UPDATE records SET id = ? WHERE key_id = ?", id, r.KeyID); err != nil {
			t.Fatal(err)
		}
	}
	ids := func(desc bool) (out []string) {
		rs, err := ListRecords(ctx, db, ListQuery{Sort: "acceptDate", Desc: desc})
		if err != nil {
			t.Fatal(err)
		}
		for _, r := range rs {
			out = append(out, r.ID)
		}
		return out
	}
	if got, want := fmt.Sprint(ids(true)), "[ 0977/2569 0975/2569 0974/2569 0978/2569]"; got != want {
		t.Errorf("desc: got %s, want %s", got, want)
	}
	if got, want := fmt.Sprint(ids(false)), "[0978/2569 0974/2569 0975/2569 0977/2569 ]"; got != want {
		t.Errorf("asc: got %s, want %s", got, want)
	}
}
