package syncer

import (
	"context"
	"errors"
	"testing"

	"github.com/worapon-st/drt-complain-tracker/server/internal/store"
)

// The first sync sets the sheet up for ตำบล: the SubDistrict header in AG of the record
// tab, and the list (with each ตำบล's อำเภอ) in the database tab. A record's ตำบล then
// goes to AG and comes back from it.
func TestSubDistrictSetupAndRoundTrip(t *testing.T) {
	f := template()
	addRow(f, map[int]any{0: "k1", 1: "0001/2569", 3: "2026-01-05", 6: "a", 9: "b", 10: "บางเลน", colSubDist: "บางระกำ"})
	s, db := device(t, f)
	ctx := context.Background()
	mustSync(t, s)

	if got := f.Get(rt, headerRow-1, colSubDist); got != "SubDistrict" {
		t.Fatalf("AG header = %#v", got)
	}
	// database had 12 columns (A–L): the list goes in M (SubDistrict) and N (SubDistrictOf).
	if f.Get("database", 0, 12) != "SubDistrict" || f.Get("database", 0, 13) != "SubDistrictOf" {
		t.Fatalf("database headers = %#v, %#v", f.Get("database", 0, 12), f.Get("database", 0, 13))
	}
	ls, err := store.Lookups(ctx, db)
	if err != nil {
		t.Fatal(err)
	}
	n, bangRakam := 0, map[string]bool{}
	for _, l := range ls {
		if l.Kind == "SubDistrict" {
			n++
			if l.Value == "บางระกำ" {
				bangRakam[l.Parent] = true
			}
		}
	}
	if n != 106 || !bangRakam["นครชัยศรี"] || !bangRakam["บางเลน"] {
		t.Fatalf("pulled %d ตำบล; บางระกำ under %v", n, bangRakam)
	}
	if r, _ := store.GetRecord(ctx, db, "k1"); r.SubDistrict != "บางระกำ" {
		t.Fatalf("k1 subDistrict = %q", r.SubDistrict)
	}

	// Edit it here: the new ตำบล reaches AG, nothing else moves.
	r, _ := store.GetRecord(ctx, db, "k1")
	r.SubDistrict = "หินมูล"
	if _, err := store.UpdateRecord(ctx, db, "k1", r, store.Actor{}); err != nil {
		t.Fatal(err)
	}
	mustSync(t, s)
	if got := f.Get(rt, headerRow, colSubDist); got != "หินมูล" {
		t.Fatalf("AG after edit = %#v", got)
	}

	// A second sync doesn't add the list again; a list the user changed in the sheet wins.
	f.Set("database", 1, 12, "ตำบลใหม่")
	mustSync(t, s)
	if f.Get("database", 0, 14) != "" {
		t.Fatalf("list added twice: O1 = %#v", f.Get("database", 0, 14))
	}
	ls, _ = store.Lookups(ctx, db)
	found := false
	for _, l := range ls {
		found = found || (l.Kind == "SubDistrict" && l.Value == "ตำบลใหม่")
	}
	if !found {
		t.Fatal("edited sheet list not pulled")
	}
}

// AG belongs to the app; a sheet that already uses it for something else stops sync
// instead of being overwritten.
func TestSubDistrictColumnTaken(t *testing.T) {
	f := template()
	f.Set(rt, headerRow-1, colSubDist, "หมายเหตุภายใน")
	s, _ := device(t, f)
	_, _, err := s.Sync(context.Background())
	if err == nil || errors.Is(err, ErrKeyColumn) {
		t.Fatalf("err = %v", err)
	}
	if got := f.Get(rt, headerRow-1, colSubDist); got != "หมายเหตุภายใน" {
		t.Fatalf("AG header overwritten: %#v", got)
	}
}

// จังหวัด (AH) comes in with a pull and goes back out with an edit.
func TestProvinceRoundTrip(t *testing.T) {
	f := template()
	addRow(f, map[int]any{0: "k1", 1: "0001/2569", 3: "2026-01-05", 6: "a", 9: "b", colProvince: "ราชบุรี"})
	s, db := device(t, f)
	ctx := context.Background()
	mustSync(t, s)
	if got := f.Get(rt, headerRow-1, colProvince); got != "Province" {
		t.Fatalf("AH header = %#v", got)
	}
	r, _ := store.GetRecord(ctx, db, "k1")
	if r.Province != "ราชบุรี" {
		t.Fatalf("k1 province = %q", r.Province)
	}
	r.Province = "กาญจนบุรี"
	if _, err := store.UpdateRecord(ctx, db, "k1", r, store.Actor{}); err != nil {
		t.Fatal(err)
	}
	mustSync(t, s)
	if got := f.Get(rt, headerRow, colProvince); got != "กาญจนบุรี" {
		t.Fatalf("AH after edit = %#v", got)
	}
}

func TestRespondentRoundTrip(t *testing.T) {
	f := template()
	addRow(f, map[int]any{0: "k1", 1: "0001/2569", 3: "2026-01-05", 6: "a", 9: "b", colRespond: "ร้านตัวอย่าง"})
	s, db := device(t, f)
	ctx := context.Background()
	mustSync(t, s)
	if got := f.Get(rt, headerRow-1, colRespond); got != "Respondent" {
		t.Fatalf("AI header = %#v", got)
	}
	r, _ := store.GetRecord(ctx, db, "k1")
	if r.Respondent != "ร้านตัวอย่าง" {
		t.Fatalf("k1 respondent = %q", r.Respondent)
	}
	r.Respondent = "บริษัทตัวอย่าง จำกัด"
	if _, err := store.UpdateRecord(ctx, db, "k1", r, store.Actor{}); err != nil {
		t.Fatal(err)
	}
	mustSync(t, s)
	if got := f.Get(rt, headerRow, colRespond); got != "บริษัทตัวอย่าง จำกัด" {
		t.Fatalf("AI after edit = %#v", got)
	}
	n, err := store.CreateRecord(ctx, db, store.Record{AcceptDate: "2026-02-01", Respondent: "ห้างตัวอย่าง"}, store.Actor{})
	if err != nil {
		t.Fatal(err)
	}
	if got, _ := store.GetRecord(ctx, db, n.KeyID); got.Respondent != "ห้างตัวอย่าง" {
		t.Fatalf("created respondent = %q", got.Respondent)
	}
	if hits, _ := store.ListRecords(ctx, db, store.ListQuery{Search: "ห้างตัวอย่าง"}); len(hits) != 1 {
		t.Fatalf("search by respondent found %d", len(hits))
	}
}
