package store

import (
	"context"
	"testing"
)

func TestComputeStats(t *testing.T) {
	db := testDB(t)
	ctx := context.Background()
	for _, l := range []Lookup{{Kind: "Officer", Value: "ก"}, {Kind: "Officer", Value: "ข", Hidden: true}, {Kind: "Type", Value: "ที่ดิน"}, {Kind: "Type", Value: "หนี้สิน"}} {
		if _, err := db.Exec("INSERT INTO lookups (kind, value, hidden) VALUES (?, ?, ?)", l.Kind, l.Value, l.Hidden); err != nil {
			t.Fatal(err)
		}
	}
	add := func(date, state, typ, dist, off string) {
		if _, err := CreateRecord(ctx, db, Record{AcceptDate: date, Reporter: "x", Description: "y", State: state,
			Type: typ, District: dist, Officer: off}, Actor{Officer: "ก"}); err != nil {
			t.Fatal(err)
		}
	}
	add("2026-01-05", StateClosed, "ที่ดิน", "เมือง", "ก")
	add("2026-01-20", StateInProgress, "ที่ดิน", "บางเลน", "ข")
	add("2026-03-02", StateWaiting, "หนี้สิน", "เมือง", "ก")
	add("2025-12-31", StateClosed, "ที่ดิน", "เมือง", "ก")
	r, _ := CreateRecord(ctx, db, Record{AcceptDate: "2026-02-01", Reporter: "x", Description: "y"}, Actor{Officer: "ก"})
	if err := DeleteRecord(ctx, db, r.KeyID, 0, Actor{Officer: "ก", Reason: "ซ้ำ"}); err != nil {
		t.Fatal(err)
	}

	st, err := ComputeStats(ctx, db, StatsQuery{Year: "2026"})
	if err != nil {
		t.Fatal(err)
	}
	if st.Total != 3 || st.Closed != 1 || st.InProgress != 1 || st.Waiting != 1 {
		t.Fatalf("totals = %+v", st)
	}
	if st.Months[0].Total != 2 || st.Months[0].Closed != 1 || st.Months[1].Total != 0 || st.Months[2].Waiting != 1 {
		t.Errorf("months = %+v", st.Months)
	}
	if len(st.Years) != 2 || st.Years[0] != (YearStat{"2025", 1, 1}) || st.Years[1] != (YearStat{"2026", 3, 1}) {
		t.Errorf("years = %+v", st.Years)
	}
	if st.Types[0] != (Count{"ที่ดิน", 2, 1}) {
		t.Errorf("types = %+v", st.Types)
	}
	for _, o := range st.Officers {
		if o.Name == "ข" {
			t.Error("hidden officer ข is in the officer stats")
		}
	}
	if st.TypeMonths[0].Name != "ที่ดิน" || st.TypeMonths[0].Months[0] != 2 {
		t.Errorf("typeMonths = %+v", st.TypeMonths)
	}
	if st.Heat.Types[0] != "ที่ดิน" || st.Heat.Districts[0] != "เมือง" || st.Heat.Counts[0][0] != 1 {
		t.Errorf("heat = %+v", st.Heat)
	}

	byDist, _ := ComputeStats(ctx, db, StatsQuery{Year: "2026", District: "เมือง"})
	if byDist.Total != 2 || len(byDist.Years) != 2 || byDist.Years[1].Total != 2 {
		t.Errorf("district stats = %+v", byDist)
	}

	// A date range replaces the year and may span years.
	ranged, _ := ComputeStats(ctx, db, StatsQuery{Year: "2026", From: "2025-12-01", To: "2026-01-31"})
	if ranged.Total != 3 || ranged.Months[11].Total != 1 || ranged.Months[0].Total != 2 || len(ranged.Years) != 2 {
		t.Errorf("ranged stats = %+v", ranged)
	}

	// Only: count just the ticked values, in the year bars too; "" matches an empty field.
	only, _ := ComputeStats(ctx, db, StatsQuery{Year: "2026", Only: map[string][]string{"type": {"ที่ดิน"}, "state": {StateClosed, StateWaiting}}})
	if only.Total != 1 || only.Closed != 1 || len(only.Years) != 2 || only.Years[0].Total != 1 {
		t.Errorf("only stats = %+v", only)
	}
	blank, _ := ComputeStats(ctx, db, StatsQuery{Year: "2026", Only: map[string][]string{"channel": {""}, "type": {}}})
	if blank.Total != 0 {
		t.Errorf("an empty value list must match nothing, got %d", blank.Total)
	}
	noCh, _ := ComputeStats(ctx, db, StatsQuery{Year: "2026", Only: map[string][]string{"channel": {""}}})
	if noCh.Total != 3 {
		t.Errorf(`channel "" should match the unset channels, got %d`, noCh.Total)
	}

	// An officer switched off in Settings leaves the officer stats too.
	s, _ := GetSettings(ctx, db)
	s.InactiveOfficers = []string{"ก"}
	if _, err := PutSettings(ctx, db, s); err != nil {
		t.Fatal(err)
	}
	off, _ := ComputeStats(ctx, db, StatsQuery{Year: "2026"})
	if len(off.Officers) != 0 || off.Total != 3 {
		t.Errorf("with ก switched off: officers = %+v, total = %d", off.Officers, off.Total)
	}
}
