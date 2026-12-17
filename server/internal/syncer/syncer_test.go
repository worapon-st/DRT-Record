package syncer

import (
	"context"
	"database/sql"
	"encoding/base64"
	"errors"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/worapon-st/drt-complain-tracker/server/internal/secret"
	"github.com/worapon-st/drt-complain-tracker/server/internal/sheets"
	"github.com/worapon-st/drt-complain-tracker/server/internal/store"
)

const rt = "record" // record tab

// template builds a fake sheet shaped like "Redesign [Template] DRT-Record".
func template() *sheets.Fake {
	f := sheets.NewFake()
	hdr := []string{"KeyID", "ID", "Key", "AcceptDate", "ReceiveDate", "Channel", "Reporter", "Adress", "Contact",
		"Description", "District", "Type", "SubType", "State", "Officer", "Remark", "Pin", "Topic"}
	f.Set(rt, 0, 0, "ทะเบียนคุมเรื่องร้องเรียนร้องทุกข์")
	for i, h := range hdr {
		f.Set(rt, headerRow-1, i, h)
	}
	f.Set(rt, headerRow-1, 18, "AcceptDate_clean") // formula area S–AC
	db := [][]any{
		{"Type", "", "SubType", "", "Channel", "", "District", "", "State", "", "Officer", "OfficerHidden"},
		{"เหตุเดือดร้อนรำคาญ", "", "กลิ่นเหม็น", "", "สายด่วน 1567", "", "เมืองนครปฐม", "", "รอรับเรื่อง", "", "เจ้าหน้าที่ทดสอบ", ""},
		{"ขอความช่วยเหลือ", "", "การพนัน", "", "ไปรษณีย์", "", "กำแพงแสน", "", "ระหว่างดำเนินการ", "", "เจ้าหน้าที่ซ่อน", true},
		{"", "", "", "", "", "", "", "", "ยุติ", "", "", ""},
	}
	for r, row := range db {
		for c, v := range row {
			f.Set("database", r, c, v)
		}
	}
	return f
}

// addRow puts a record row at the next free sheet row (A..Q, optional rev in AD).
func addRow(f *sheets.Fake, vals map[int]any) int {
	r := len(f.Tabs[rt])
	for c, v := range vals {
		f.Set(rt, r, c, v)
	}
	return r
}

func device(t *testing.T, f *sheets.Fake) (*Syncer, *sql.DB) {
	t.Helper()
	ctx := context.Background()
	db, err := store.Open(filepath.Join(t.TempDir(), "d.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	if _, err := store.PutSettings(ctx, db, store.Settings{SheetURL: "https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-test/edit"}); err != nil {
		t.Fatal(err)
	}
	enc, _ := secret.Protect([]byte("{}"))
	if err := store.PutSecret(ctx, db, "sa_key", base64.StdEncoding.EncodeToString(enc)); err != nil {
		t.Fatal(err)
	}
	s := New(db)
	s.LockWait = 0
	s.Connect = func(context.Context, []byte, string) (sheets.Client, error) { return f, nil }
	return s, db
}

func mustSync(t *testing.T, s *Syncer) (PushResult, PullResult) {
	t.Helper()
	push, pull, err := s.Sync(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	return push, pull
}

var officer = store.Actor{Officer: "เจ้าหน้าที่ทดสอบ", Reason: "ปรับสถานะ"}

func TestPullImportsSheet(t *testing.T) {
	f := template()
	addRow(f, map[int]any{0: "k1", 1: 125.0, 3: 46037.0, 6: "ผู้ร้องทดสอบ", 9: "กลิ่นเหม็น", 10: "เมืองนครปฐม", 13: "รอรับเรื่อง"}) // serial 46037 = 2026-01-15
	addRow(f, map[int]any{0: "k2", 1: "126", 3: "15/02/2569", 6: "ผู้ร้องสอง", 9: "ถนนชำรุด"})
	addRow(f, map[int]any{0: "k3", 1: "127", 3: "1 มี.ค. 2569", 6: "ผู้ร้องสาม", 9: "ไฟดับ"})
	addRow(f, map[int]any{3: "2026-03-02", 6: "no key"})      // skipped: no KeyID
	addRow(f, map[int]any{0: "k1", 1: "999", 6: "duplicate"}) // skipped: repeated KeyID
	addRow(f, map[int]any{0: "k4", 1: "129", 3: "สักวัน", 6: "x", 9: "y"})

	s, db := device(t, f)
	ctx := context.Background()
	res, err := s.Pull(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if res.Records != 4 || res.MissingKey != 1 || res.DuplicateKey != 1 || res.UnparsedDates != 1 {
		t.Fatalf("pull result = %+v", res)
	}
	for k, want := range map[string]string{"k1": "2026-01-15", "k2": "2026-02-15", "k3": "2026-03-01", "k4": "สักวัน"} {
		r, err := store.GetRecord(ctx, db, k)
		if err != nil {
			t.Fatal(err)
		}
		if r.AcceptDate != want {
			t.Errorf("%s acceptDate = %q, want %q", k, r.AcceptDate, want)
		}
	}
	if r, _ := store.GetRecord(ctx, db, "k1"); r.ID != "125" || r.Reporter != "ผู้ร้องทดสอบ" {
		t.Errorf("k1 = %+v", r)
	}

	ls, _ := store.Lookups(ctx, db)
	got := map[string]bool{}
	for _, l := range ls {
		got[l.Kind+"="+l.Value] = true
		if l.Kind == "Officer" && l.Value == "เจ้าหน้าที่ซ่อน" && !l.Hidden {
			t.Error("เจ้าหน้าที่ซ่อน should be hidden (OfficerHidden = TRUE)")
		}
	}
	for _, want := range []string{"Type=ขอความช่วยเหลือ", "State=ยุติ", "District=กำแพงแสน", "Officer=เจ้าหน้าที่ทดสอบ"} {
		if !got[want] {
			t.Errorf("missing lookup %s", want)
		}
	}

	if f.Get(rt, headerRow-1, colRev) != "Rev" || f.Get(rt, headerRow-1, colWriter) != "WrittenBy" {
		t.Error("Rev/WrittenBy headers not added")
	}
	if _, ok := f.Tabs["log"]; !ok {
		t.Error("log tab not created")
	}
	if f.Get(rt, headerRow-1, 18) != "AcceptDate_clean" {
		t.Error("formula header area was touched")
	}
}

func TestPushCreateAllocatesIDAndKeepsTextLiteral(t *testing.T) {
	f := template()
	addRow(f, map[int]any{0: "k1", 1: "0099/2569", 3: "2026-01-05", 6: "a", 9: "b"})
	addRow(f, map[int]any{0: "k2", 1: "0120/2568", 3: "2025-12-30", 6: "a", 9: "b"})
	s, db := device(t, f)
	ctx := context.Background()
	mustSync(t, s)

	rec := store.Record{AcceptDate: "2026-11-15", Reporter: "ผู้ร้องทดสอบ", Description: "=SUM(A1) แจ้งเหตุ",
		Contact: "0812345678", District: "เมืองนครปฐม", State: "รอรับเรื่อง", Topic: "กลิ่นโรงงาน"}
	created, err := store.CreateRecord(ctx, db, rec, officer)
	if err != nil {
		t.Fatal(err)
	}
	push, _ := mustSync(t, s)
	if push.Pushed != 1 || push.Logs != 0 { // adds aren't logged
		t.Fatalf("push = %+v", push)
	}
	row := len(f.Tabs[rt]) - 1
	// Dates go in as the sheet writes them: DD-MM-YYYY text.
	checks := map[int]any{0: created.KeyID, 1: "0100/2569", 3: "15-11-2026", 8: "0812345678", 9: "=SUM(A1) แจ้งเหตุ", 17: "กลิ่นโรงงาน", colRev: 0.0}
	for col, want := range checks {
		if got := f.Get(rt, row, col); got != want {
			t.Errorf("sheet col %s = %#v, want %#v", sheets.ColName(col), got, want)
		}
	}
	if !strings.Contains(f.Get(rt, row, colWriter).(string), ":") {
		t.Error("WrittenBy marker missing")
	}
	if got, _ := store.GetRecord(ctx, db, created.KeyID); got.ID != "0100/2569" || got.AcceptDate != "2026-11-15" {
		t.Errorf("local id = %q, acceptDate = %q (the DD-MM-YYYY text must read back as the same date)", got.ID, got.AcceptDate)
	}
	if f.Get(lockTab, 1, 0) != "" {
		t.Error("lock not released")
	}
	if st, _ := s.Status(ctx); st.Pending != 0 || len(st.Conflicts) != 0 || st.LastError != "" {
		t.Errorf("status = %+v", st)
	}
}

// arrayKeyed is the template with the real sheet's KeyID: an array formula in A5 that
// computes "R" + the ID for every row, and breaks (#REF!) if anything is typed under it.
func arrayKeyed() *sheets.Fake {
	f := template()
	f.ArrayKeys = map[string]sheets.ArrayKey{rt: {Header: headerRow - 1, Name: "KeyID", Key: func(row []any) string {
		if len(row) < 2 || str(row[1]) == "" {
			return ""
		}
		return "R" + strings.ReplaceAll(str(row[1]), "/", "")
	}}}
	return f
}

// The app must leave column A to the sheet's formula, then use the KeyID it computed.
// Writing A blocked the formula, every other KeyID went blank, and the pull right after
// dropped all records but the one just written.
func TestPushLeavesFormulaKeyColumn(t *testing.T) {
	f := arrayKeyed()
	addRow(f, map[int]any{1: "0099/2569", 3: "2026-01-05", 6: "a", 9: "b"})
	addRow(f, map[int]any{1: "0100/2569", 3: "2026-01-06", 6: "c", 9: "d"})
	s, db := device(t, f)
	ctx := context.Background()
	mustSync(t, s)

	// Edit an existing record and create a new one in the same push.
	r, err := store.GetRecord(ctx, db, "R00992569")
	if err != nil {
		t.Fatal(err)
	}
	r.State = "ยุติ"
	if _, err := store.UpdateRecord(ctx, db, r.KeyID, r, officer); err != nil {
		t.Fatal(err)
	}
	created, err := store.CreateRecord(ctx, db, store.Record{AcceptDate: "2026-11-15", Reporter: "ผู้ร้องทดสอบ",
		Description: "แจ้งเหตุ", State: "รอรับเรื่อง"}, officer)
	if err != nil {
		t.Fatal(err)
	}
	if push, _ := mustSync(t, s); push.Pushed != 2 {
		t.Fatalf("push = %+v", push)
	}
	if f.Get(rt, headerRow-1, 0) != "KeyID" {
		t.Fatalf("A%d = %v: the app wrote into the formula's column", headerRow, f.Get(rt, headerRow-1, 0))
	}
	for row := headerRow; row < len(f.Tabs[rt]); row++ {
		if raw := f.Tabs[rt][row]; len(raw) > 0 && raw[0] != "" {
			t.Fatalf("row %d: column A holds %v", row+1, raw[0])
		}
	}
	list, err := store.ListRecords(ctx, db, store.ListQuery{})
	if err != nil {
		t.Fatal(err)
	}
	if len(list) != 3 {
		t.Fatalf("local records = %d, want 3 (the pull dropped some)", len(list))
	}
	if _, err := store.GetRecord(ctx, db, created.KeyID); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("the new record still goes by its temporary KeyID: %v", err)
	}
	got, err := store.GetRecord(ctx, db, "R01012569")
	if err != nil || got.ID != "0101/2569" {
		t.Fatalf("new record under the sheet's KeyID: %+v, %v", got, err)
	}

	// It can be edited again under the new KeyID.
	got.State = "ยุติ"
	if _, err := store.UpdateRecord(ctx, db, got.KeyID, got, officer); err != nil {
		t.Fatal(err)
	}
	if push, _ := mustSync(t, s); push.Pushed != 1 || push.Conflicts != 0 {
		t.Fatalf("second push = %+v", push)
	}
}

// With the KeyID formula already blocked, sync stops instead of clearing the cache.
func TestBrokenKeyColumnStopsSync(t *testing.T) {
	f := arrayKeyed()
	addRow(f, map[int]any{1: "0099/2569", 3: "2026-01-05", 6: "a", 9: "b"})
	addRow(f, map[int]any{1: "0100/2569", 3: "2026-01-06", 6: "c", 9: "d"})
	s, db := device(t, f)
	ctx := context.Background()
	mustSync(t, s)
	f.Set(rt, headerRow+1, 0, "typed") // someone types a value in A7
	if _, err := s.Pull(ctx); !errors.Is(err, ErrKeyColumn) {
		t.Fatalf("pull err = %v, want ErrKeyColumn", err)
	}
	if list, _ := store.ListRecords(ctx, db, store.ListQuery{}); len(list) != 2 {
		t.Fatalf("local records = %d, want 2 kept", len(list))
	}
}

// A type list edited in Settings goes to the database tab, and no pull reverts it first.
func TestEditedTypeListReachesSheet(t *testing.T) {
	f := template()
	s, db := device(t, f)
	ctx := context.Background()
	mustSync(t, s)
	if _, err := store.PutLookupList(ctx, db, "Type", []string{"ที่ดิน", " ", "ที่ดิน"}); err != nil {
		t.Fatal(err)
	}
	if _, err := store.PutLookupList(ctx, db, "District", []string{"x"}); !errors.Is(err, store.ErrInvalid) {
		t.Fatalf("district list edit: err = %v, want ErrInvalid", err)
	}
	// Officers: เจ้าหน้าที่ซ่อน is hidden in the sheet and must stay hidden on her new row.
	if _, err := store.PutLookupList(ctx, db, "Officer", []string{"เจ้าหน้าที่ซ่อน", "เจ้าหน้าที่สอง"}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Pull(ctx); err != nil { // before any push: keeps the local list
		t.Fatal(err)
	}
	mustSync(t, s)
	if f.Get("database", 1, 0) != "ที่ดิน" || f.Get("database", 2, 0) != "" {
		t.Fatalf("database Type column = %v, %v", f.Get("database", 1, 0), f.Get("database", 2, 0))
	}
	if f.Get("database", 1, 10) != "เจ้าหน้าที่ซ่อน" || f.Get("database", 1, 11) != true ||
		f.Get("database", 2, 10) != "เจ้าหน้าที่สอง" || f.Get("database", 2, 11) != "" {
		t.Fatalf("officer columns = %v %v / %v %v", f.Get("database", 1, 10), f.Get("database", 1, 11),
			f.Get("database", 2, 10), f.Get("database", 2, 11))
	}
	if f.Get("database", 1, 2) != "กลิ่นเหม็น" {
		t.Fatal("another list was touched")
	}
	ls, _ := store.Lookups(ctx, db)
	var types []string
	for _, l := range ls {
		if l.Kind == "Type" {
			types = append(types, l.Value)
		}
	}
	if len(types) != 1 || types[0] != "ที่ดิน" {
		t.Fatalf("local Type list after sync = %v", types)
	}
}

func TestSheetDate(t *testing.T) {
	for in, want := range map[string]any{"2026-11-15": "'15-11-2026", "2026-01-05": "'05-01-2026", "": "", "สักวัน": "'สักวัน"} {
		if got := sheetDate(in); got != want {
			t.Errorf("sheetDate(%q) = %v, want %v", in, got, want)
		}
		if s, ok := want.(string); ok && len(s) > 1 && in != "สักวัน" {
			if back, _ := parseDate(s[1:]); back != in {
				t.Errorf("parseDate(%q) = %q, want %q", s[1:], back, in)
			}
		}
	}
}

// A local write followed by Kick reaches the sheet without anyone pressing a button.
func TestKickPushesWrite(t *testing.T) {
	f := template()
	s, db := device(t, f) // PullMinutes 0 and PullOnStart off: only the kick can trigger a sync
	s.KickDelay = 0
	ctx, stop := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { s.Loop(ctx); close(done) }()
	defer func() { stop(); <-done }()

	created, err := store.CreateRecord(ctx, db, store.Record{AcceptDate: "2026-11-15", Reporter: "ผู้ร้องทดสอบ",
		Description: "แจ้งเหตุ", State: "รอรับเรื่อง"}, officer)
	if err != nil {
		t.Fatal(err)
	}
	s.Kick()
	for deadline := time.Now().Add(5 * time.Second); time.Now().Before(deadline); time.Sleep(20 * time.Millisecond) {
		if r, _ := store.GetRecord(ctx, db, created.KeyID); r.ID != "" {
			return
		}
	}
	t.Fatal("the kicked write never reached the sheet")
}

// Two devices edit the same record from the same rev. The second push must become a
// conflict, not be mistaken for "already written" (both edits carry the same new rev).
func TestConcurrentEditsConflict(t *testing.T) {
	f := template()
	addRow(f, map[int]any{0: "k1", 1: "1", 3: "2026-01-05", 6: "ผู้ร้องทดสอบ", 9: "กลิ่นเหม็น", 13: "รอรับเรื่อง"})
	a, dbA := device(t, f)
	b, dbB := device(t, f)
	ctx := context.Background()
	mustSync(t, a)
	mustSync(t, b)

	edit := func(db *sql.DB, state string) {
		r, _ := store.GetRecord(ctx, db, "k1")
		r.State = state
		if _, err := store.UpdateRecord(ctx, db, "k1", r, officer); err != nil {
			t.Fatal(err)
		}
	}
	edit(dbA, "ระหว่างดำเนินการ")
	edit(dbB, "ยุติ")

	if push, _ := mustSync(t, a); push.Pushed != 1 {
		t.Fatalf("A push = %+v", push)
	}
	push, _ := mustSync(t, b)
	if push.Conflicts != 1 || push.Pushed != 0 {
		t.Fatalf("B push = %+v, want 1 conflict", push)
	}
	row := headerRow // first data row, 0-based
	if f.Get(rt, row, 13) != "ระหว่างดำเนินการ" {
		t.Fatalf("A's edit was overwritten: %v", f.Get(rt, row, 13))
	}
	if r, _ := store.GetRecord(ctx, dbB, "k1"); r.State != "ยุติ" {
		t.Fatalf("B's local edit lost while in conflict: %q", r.State)
	}
	st, _ := b.Status(ctx)
	if len(st.Conflicts) != 1 {
		t.Fatalf("conflicts = %+v", st.Conflicts)
	}

	// B keeps its own version: it overwrites the sheet with a higher rev.
	if err := b.Resolve(ctx, st.Conflicts[0].OutboxID, "mine"); err != nil {
		t.Fatal(err)
	}
	mustSync(t, b)
	if f.Get(rt, row, 13) != "ยุติ" || f.Get(rt, row, colRev) != 2.0 {
		t.Fatalf("after keep-mine: state=%v rev=%v", f.Get(rt, row, 13), f.Get(rt, row, colRev))
	}
	if r, _ := store.GetRecord(ctx, dbB, "k1"); r.Rev != 2 {
		t.Fatalf("B local rev = %d, want 2", r.Rev)
	}
	// A picks it up on its next sync.
	mustSync(t, a)
	if r, _ := store.GetRecord(ctx, dbA, "k1"); r.State != "ยุติ" || r.Rev != 2 {
		t.Fatalf("A after pull: %+v", r)
	}
}

func TestResolveKeepSheetRestoresSheetVersion(t *testing.T) {
	f := template()
	addRow(f, map[int]any{0: "k1", 1: "1", 3: "2026-01-05", 6: "ผู้ร้องทดสอบ", 9: "กลิ่นเหม็น", 13: "รอรับเรื่อง"})
	s, db := device(t, f)
	ctx := context.Background()
	mustSync(t, s)

	r, _ := store.GetRecord(ctx, db, "k1")
	r.State = "ยุติ"
	if _, err := store.UpdateRecord(ctx, db, "k1", r, officer); err != nil {
		t.Fatal(err)
	}
	f.Set(rt, headerRow, colRev, 1.0) // someone else pushed rev 1 meanwhile
	f.Set(rt, headerRow, 13, "ระหว่างดำเนินการ")
	if push, _ := mustSync(t, s); push.Conflicts != 1 {
		t.Fatalf("push = %+v", push)
	}
	if got, _ := store.GetRecord(ctx, db, "k1"); got.State != "ยุติ" {
		t.Fatal("pull overwrote a record that has a pending conflict")
	}
	st, _ := s.Status(ctx)
	if err := s.Resolve(ctx, st.Conflicts[0].OutboxID, "sheet"); err != nil {
		t.Fatal(err)
	}
	mustSync(t, s)
	got, _ := store.GetRecord(ctx, db, "k1")
	if got.State != "ระหว่างดำเนินการ" || got.Rev != 1 {
		t.Fatalf("after keep-sheet: %+v", got)
	}
	if hist, _ := store.History(ctx, db, "k1"); len(hist) != 0 {
		t.Fatalf("discarded edit still in history: %+v", hist)
	}
	if len(f.Tabs["log"]) != 1 { // header only
		t.Fatalf("discarded edit reached the log tab: %v", f.Tabs["log"])
	}
}

// A push that wrote the sheet but crashed before clearing its outbox must not turn
// into a conflict with itself on retry.
func TestRetryAfterCrashIsIdempotent(t *testing.T) {
	f := template()
	addRow(f, map[int]any{0: "k1", 1: "1", 3: "2026-01-05", 6: "ผู้ร้องทดสอบ", 9: "กลิ่นเหม็น"})
	s, db := device(t, f)
	ctx := context.Background()
	mustSync(t, s)
	r, _ := store.GetRecord(ctx, db, "k1")
	r.State = "ยุติ"
	if _, err := store.UpdateRecord(ctx, db, "k1", r, officer); err != nil {
		t.Fatal(err)
	}
	var id, baseRev int64
	var keyID, op, payload, queued string
	if err := db.QueryRow("SELECT id, key_id, op, base_rev, payload, queued FROM outbox").Scan(&id, &keyID, &op, &baseRev, &payload, &queued); err != nil {
		t.Fatal(err)
	}
	mustSync(t, s)
	// Put the item back exactly as if the outbox delete had never committed.
	if _, err := db.Exec("INSERT INTO outbox (id, key_id, op, base_rev, payload, queued) VALUES (?, ?, ?, ?, ?, ?)",
		id, keyID, op, baseRev, payload, queued); err != nil {
		t.Fatal(err)
	}
	if push, _ := mustSync(t, s); push.Conflicts != 0 || push.Pushed != 1 {
		t.Fatalf("retry push = %+v, want treated as already written", push)
	}
}

func TestPullRemovesDeletedRowsButKeepsPendingAndRefusesEmptyRead(t *testing.T) {
	f := template()
	addRow(f, map[int]any{0: "k1", 1: "1", 3: "2026-01-05", 6: "a", 9: "b"})
	addRow(f, map[int]any{0: "k2", 1: "2", 3: "2026-01-06", 6: "a", 9: "b"})
	s, db := device(t, f)
	ctx := context.Background()
	mustSync(t, s)
	if _, err := store.CreateRecord(ctx, db, store.Record{AcceptDate: "2026-02-01", Reporter: "r", Description: "d"}, officer); err != nil {
		t.Fatal(err)
	}

	f.Tabs[rt] = f.Tabs[rt][:headerRow+1] // someone deleted row k2 by hand
	res, err := s.Pull(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if res.Removed != 1 {
		t.Fatalf("removed = %d, want 1", res.Removed)
	}
	if n := count(t, db, "SELECT COUNT(*) FROM records"); n != 2 { // k1 + the unpushed new record
		t.Fatalf("records = %d, want 2", n)
	}

	f.Tabs[rt] = f.Tabs[rt][:headerRow] // all data rows gone (wrong tab, cleared sheet…)
	if _, err := s.Pull(ctx); err == nil || !strings.Contains(err.Error(), "not clearing") {
		t.Fatalf("empty read: err = %v, want refusal", err)
	}
	if n := count(t, db, "SELECT COUNT(*) FROM records"); n != 2 {
		t.Fatalf("cache cleared by an empty read: %d records", n)
	}
}

func TestLockHeldByAnotherDevice(t *testing.T) {
	f := template()
	addRow(f, map[int]any{0: "k1", 1: "1", 3: "2026-01-05", 6: "a", 9: "b"})
	s, db := device(t, f)
	ctx := context.Background()
	mustSync(t, s)
	if _, err := store.CreateRecord(ctx, db, store.Record{AcceptDate: "2026-02-01", Reporter: "r", Description: "d"}, officer); err != nil {
		t.Fatal(err)
	}
	f.Set(lockTab, 1, 0, "other-device")
	f.Set(lockTab, 1, 1, float64(time.Now().Add(time.Minute).UnixMilli()))
	rows := len(f.Tabs[rt])
	if _, _, err := s.Sync(ctx); !errors.Is(err, ErrBusy) {
		t.Fatalf("err = %v, want ErrBusy", err)
	}
	if len(f.Tabs[rt]) != rows {
		t.Fatal("wrote records without the lock")
	}
	// An expired lock is taken over.
	f.Set(lockTab, 1, 1, float64(time.Now().Add(-time.Second).UnixMilli()))
	if push, _ := mustSync(t, s); push.Pushed != 1 {
		t.Fatalf("push after expiry = %+v", push)
	}
}

func TestNotConfigured(t *testing.T) {
	db, _ := store.Open(filepath.Join(t.TempDir(), "d.db"))
	defer db.Close()
	if _, err := New(db).Pull(context.Background()); !errors.Is(err, ErrNotConfigured) {
		t.Fatalf("err = %v", err)
	}
}

func count(t *testing.T, db *sql.DB, q string) int {
	t.Helper()
	var n int
	if err := db.QueryRow(q).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

func TestParseDate(t *testing.T) {
	cases := map[any]string{
		46037.0: "2026-01-15", "2026-01-15": "2026-01-15", "15/1/2569": "2026-01-15", "15/01/2026": "2026-01-15",
		"15.01.69": "2026-01-15", "15 ม.ค. 2569": "2026-01-15", "15 มกราคม 2569": "2026-01-15",
	}
	for in, want := range cases {
		if got, ok := parseDate(in); !ok || got != want {
			t.Errorf("parseDate(%v) = %q, %v; want %q", in, got, ok, want)
		}
	}
	for _, bad := range []any{"", "31/02/2569", "abc", 0.0, nil} {
		if got, ok := parseDate(bad); ok {
			t.Errorf("parseDate(%v) = %q, want failure", bad, got)
		}
	}
}

func TestIDAllocator(t *testing.T) {
	a := newIDAllocator()
	a.see("125", "2026-03-01")
	a.see("98", "2026-01-01")
	if got := a.next("2026-04-01"); got != "126" {
		t.Errorf("next = %q", got)
	}
	if got := a.next("2026-04-02"); got != "127" {
		t.Errorf("second next = %q", got)
	}
	b := newIDAllocator()
	b.see("0450/2569", "2026-12-30")
	if got := b.next("2027-01-02"); got != "0001/2570" {
		t.Errorf("new year = %q, want 0001/2570", got)
	}
	if got := newIDAllocator().next("2026-01-01"); got != "0001/2569" {
		t.Errorf("empty sheet = %q", got)
	}
}

// A typed เลขที่ is kept, unless the sheet already has it; a corrected one replaces the old.
func TestPushTypedAndCorrectedIDs(t *testing.T) {
	f := template()
	addRow(f, map[int]any{0: "k1", 1: "0099/2569", 3: "2026-01-05", 6: "a", 9: "b"})
	s, db := device(t, f)
	ctx := context.Background()
	mustSync(t, s)
	rec := store.Record{AcceptDate: "2026-11-15", Reporter: "ผู้ร้อง", Description: "เรื่อง", State: "รอรับเรื่อง"}
	rec.ID = "0500/2569"
	a, err := store.CreateRecord(ctx, db, rec, officer)
	if err != nil {
		t.Fatal(err)
	}
	rec.ID = "0099/2569" // the pull brought this one in, so the create is refused here
	if _, err := store.CreateRecord(ctx, db, rec, officer); err == nil {
		t.Fatal("0099/2569 is already used: create should refuse it")
	}
	mustSync(t, s)
	ids := map[string]bool{}
	for r := headerRow; r < len(f.Tabs[rt]); r++ {
		if id, _ := f.Get(rt, r, 1).(string); id != "" {
			ids[id] = true
		}
	}
	if !ids["0500/2569"] {
		t.Fatalf("typed ID not written: %v", ids)
	}
	// correct it
	got, _ := store.GetRecord(ctx, db, a.KeyID)
	got.ID = "0501/2569"
	if _, err := store.UpdateRecord(ctx, db, got.KeyID, got, officer); err != nil {
		t.Fatal(err)
	}
	mustSync(t, s)
	ids = map[string]bool{}
	for r := headerRow; r < len(f.Tabs[rt]); r++ {
		if id, _ := f.Get(rt, r, 1).(string); id != "" {
			ids[id] = true
		}
	}
	if !ids["0501/2569"] || ids["0500/2569"] {
		t.Fatalf("corrected ID not written: %v", ids)
	}
}
