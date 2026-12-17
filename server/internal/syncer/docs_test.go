package syncer

import (
	"context"
	"testing"

	"github.com/worapon-st/drt-complain-tracker/server/internal/sheets"
	"github.com/worapon-st/drt-complain-tracker/server/internal/store"
)

// withDocs adds `report` (header on row 3, unlike `record`) and an empty `extra-doc` tab,
// and turns both registers on for the device.
func withDocs(f *sheets.Fake) {
	hdr := []string{"KeyID", "ID", "AcceptDate", "BookDate", "Sender", "BookNumber", "Description", "RootNumber", "Officer", "Pin", "Topic"}
	f.Set("report", 0, 0, "ทะเบียนหนังสือรายงานผล")
	for i, h := range hdr {
		f.Set("report", 2, i, h)
	}
	hdr[7] = "Attach"
	for i, h := range hdr {
		f.Set("extra-doc", 4, i, h)
	}
}

func docDevice(t *testing.T, f *sheets.Fake) *Syncer {
	t.Helper()
	s, db := device(t, f)
	ctx := context.Background()
	st, _ := store.GetSettings(ctx, db)
	st.ReportTab, st.ExtraDocTab = "report", "extra-doc"
	if _, err := store.PutSettings(ctx, db, st); err != nil {
		t.Fatal(err)
	}
	return s
}

func TestDocRegisterRoundTrip(t *testing.T) {
	f := template()
	withDocs(f)
	// An existing letter in `report`, data starting on row 4 (0-based 3).
	for c, v := range map[int]any{0: "r1", 1: "0007/2569", 2: 46037.0, 3: "10/01/2569", 4: "อำเภอเมือง", 5: "นฐ 0017/123",
		6: "รายงานผลการตรวจสอบ", 7: "0005/2569", 8: "เจ้าหน้าที่ทดสอบ"} {
		f.Set("report", 3, c, v)
	}
	s := docDevice(t, f)
	ctx := context.Background()
	_, pull := mustSync(t, s)
	if pull.Docs != 1 {
		t.Fatalf("pull = %+v", pull)
	}
	d, err := store.GetDoc(ctx, s.DB, "r1")
	if err != nil {
		t.Fatal(err)
	}
	if d.Register != store.RegReport || d.AcceptDate != "2026-01-15" || d.BookDate != "2026-01-10" || d.Ref != "0005/2569" {
		t.Fatalf("pulled doc = %+v", d)
	}
	if f.Get("report", 2, docColRev) != "Rev" || f.Get("report", 2, docColRev+2) != "WrittenBy" {
		t.Error("app headers not added to report")
	}

	// A new letter in each register gets the next ID of its own tab.
	nd, err := store.CreateDoc(ctx, s.DB, store.RegReport, store.Doc{AcceptDate: "2026-11-15", Sender: "สภ.เมือง",
		BookNumber: "0001/99", Description: "รายงานผล", Ref: "0099/2569"}, officer)
	if err != nil {
		t.Fatal(err)
	}
	xd, err := store.CreateDoc(ctx, s.DB, store.RegExtraDoc, store.Doc{AcceptDate: "2026-11-15", Description: "หนังสือเชิญประชุม"}, officer)
	if err != nil {
		t.Fatal(err)
	}
	push, _ := mustSync(t, s)
	if push.Pushed != 2 || push.Conflicts != 0 {
		t.Fatalf("push = %+v", push)
	}
	if f.Get("report", 4, 0) != nd.KeyID || f.Get("report", 4, 1) != "0008/2569" || f.Get("report", 4, 5) != "0001/99" {
		t.Errorf("report row = %v", f.Tabs["report"][4])
	}
	if f.Get("extra-doc", 5, 0) != xd.KeyID || f.Get("extra-doc", 5, 1) != "0001/2569" { // an empty tab starts in the template format
		t.Errorf("extra-doc row = %v", f.Tabs["extra-doc"][5])
	}
	if got, _ := store.GetDoc(ctx, s.DB, nd.KeyID); got.ID != "0008/2569" {
		t.Errorf("local id = %q", got.ID)
	}

	// Edits conflict per register the same way records do.
	cur, _ := store.GetDoc(ctx, s.DB, "r1")
	cur.Description = "แก้ไขในเครื่อง"
	if _, err := store.UpdateDoc(ctx, s.DB, "r1", cur, officer); err != nil {
		t.Fatal(err)
	}
	f.Set("report", 3, docColRev, 5.0) // someone else wrote rev 5
	push, _ = mustSync(t, s)
	if push.Conflicts != 1 {
		t.Fatalf("expected a conflict, push = %+v", push)
	}
	stat, _ := s.Status(ctx)
	if len(stat.Conflicts) != 1 || stat.Conflicts[0].Register != store.RegReport {
		t.Fatalf("status conflicts = %+v", stat.Conflicts)
	}
	if err := s.Resolve(ctx, stat.Conflicts[0].OutboxID, "mine"); err != nil {
		t.Fatal(err)
	}
	mustSync(t, s)
	if f.Get("report", 3, 6) != "แก้ไขในเครื่อง" || f.Get("report", 3, docColRev) != 6.0 {
		t.Errorf("after keep-mine: %v", f.Tabs["report"][3])
	}
}

func TestDisabledRegisterKeepsItsQueue(t *testing.T) {
	f := template()
	s, db := device(t, f) // test settings leave the letter tabs blank
	ctx := context.Background()
	if _, err := store.CreateDoc(ctx, db, store.RegReport, store.Doc{AcceptDate: "2026-11-15", Description: "x"}, officer); err != nil {
		t.Fatal(err)
	}
	push, _ := mustSync(t, s)
	if push.Pushed != 0 {
		t.Fatalf("pushed to a register that isn't synced: %+v", push)
	}
	if st, _ := s.Status(ctx); st.Pending != 1 {
		t.Errorf("pending = %d, want the letter still queued", st.Pending)
	}
}

func TestMissingHeaderIsReported(t *testing.T) {
	f := template()
	s := docDevice(t, f) // report / extra-doc tabs don't exist in this sheet
	if _, err := s.Pull(context.Background()); err == nil {
		t.Fatal("pull should fail when a synced tab has no KeyID header")
	}
}
