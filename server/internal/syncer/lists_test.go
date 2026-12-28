package syncer

import (
	"context"
	"database/sql"
	"slices"
	"strings"
	"testing"

	"github.com/worapon-st/drt-complain-tracker/server/internal/store"
)

func names(t *testing.T, db *sql.DB, kind string) []string {
	t.Helper()
	ls, err := store.Lookups(context.Background(), db)
	if err != nil {
		t.Fatal(err)
	}
	var out []string
	for _, l := range ls {
		if l.Kind == kind {
			out = append(out, l.Value)
		}
	}
	return out
}

func parentOf(t *testing.T, db *sql.DB, sub string) string {
	t.Helper()
	ps, err := store.SubTypeParents(context.Background(), db)
	if err != nil {
		t.Fatal(err)
	}
	return ps[sub]
}

func put(t *testing.T, db *sql.DB, kind string, parents map[string]string, vals ...string) {
	t.Helper()
	if _, err := store.PutLookupList(context.Background(), db, kind, vals, parents); err != nil {
		t.Fatal(err)
	}
}

func same(t *testing.T, what string, got []string, want ...string) {
	t.Helper()
	if !slices.Equal(got, want) {
		t.Fatalf("%s = %v, want %v", what, got, want)
	}
}

// Every list: add, reorder, rename and remove on one device show on the other.
func TestListsFollowOnOtherDevice(t *testing.T) {
	ctx := context.Background()
	for _, kind := range store.EditableLists {
		t.Run(kind, func(t *testing.T) {
			f := template()
			a, dbA := device(t, f)
			b, dbB := device(t, f)
			mustSync(t, a)
			mustSync(t, b)
			l := names(t, dbA, kind)
			step := func(what string, want ...string) {
				t.Helper()
				mustSync(t, a)
				mustSync(t, b)
				same(t, what+" on A", names(t, dbA, kind), want...)
				same(t, what+" on B", names(t, dbB, kind), want...)
			}
			put(t, dbA, kind, nil, append(l, "ใหม่")...)
			step("add", l[0], l[1], "ใหม่")
			put(t, dbA, kind, nil, "ใหม่", l[1], l[0])
			step("reorder", "ใหม่", l[1], l[0])
			if _, err := store.RenameValue(ctx, dbA, kind, "ใหม่", "เปลี่ยนแล้ว", ""); err != nil {
				t.Fatal(err)
			}
			step("rename", "เปลี่ยนแล้ว", l[1], l[0])
			put(t, dbA, kind, nil, "เปลี่ยนแล้ว", l[0])
			step("remove", "เปลี่ยนแล้ว", l[0])
		})
	}
}

// Two people change the same list before either has seen the other's change: both stay.
func TestListsEditedOnBothDevices(t *testing.T) {
	for _, kind := range store.EditableLists {
		t.Run(kind, func(t *testing.T) {
			f := template()
			a, dbA := device(t, f)
			b, dbB := device(t, f)
			mustSync(t, a)
			mustSync(t, b)
			l := names(t, dbA, kind)
			put(t, dbA, kind, nil, l[0], "จากเอ", l[1])
			put(t, dbB, kind, nil, l[1], "จากบี") // removes l[0]
			mustSync(t, a)
			mustSync(t, b)
			mustSync(t, a)
			same(t, "A", names(t, dbA, kind), "จากเอ", l[1], "จากบี")
			same(t, "B", names(t, dbB, kind), "จากเอ", l[1], "จากบี")
		})
	}
}

// A sub-type's type reaches the other device: when added, moved, cleared, and when the type is renamed.
func TestSubTypeParentSyncs(t *testing.T) {
	ctx := context.Background()
	f := template()
	a, dbA := device(t, f)
	b, dbB := device(t, f)
	mustSync(t, a)
	mustSync(t, b)
	both := func(sub, want string) {
		t.Helper()
		mustSync(t, a)
		mustSync(t, b)
		if x, y := parentOf(t, dbA, sub), parentOf(t, dbB, sub); x != want || y != want {
			t.Fatalf("%s under %q on A, %q on B, want %q", sub, x, y, want)
		}
	}
	put(t, dbA, "SubType", map[string]string{"เสียงดัง": "เหตุเดือดร้อนรำคาญ"}, "กลิ่นเหม็น", "การพนัน", "เสียงดัง")
	both("เสียงดัง", "เหตุเดือดร้อนรำคาญ")
	// B, which only sees the list, reorders it: the links stay with their names
	put(t, dbB, "SubType", nil, "เสียงดัง", "กลิ่นเหม็น", "การพนัน")
	mustSync(t, b)
	both("เสียงดัง", "เหตุเดือดร้อนรำคาญ")
	both("กลิ่นเหม็น", "")
	put(t, dbB, "SubType", map[string]string{"เสียงดัง": "ขอความช่วยเหลือ"}, "เสียงดัง", "กลิ่นเหม็น", "การพนัน")
	mustSync(t, b)
	both("เสียงดัง", "ขอความช่วยเหลือ")
	if _, err := store.RenameValue(ctx, dbA, "Type", "ขอความช่วยเหลือ", "ช่วยเหลือ", ""); err != nil {
		t.Fatal(err)
	}
	both("เสียงดัง", "ช่วยเหลือ")
	if _, err := store.RenameValue(ctx, dbA, "SubType", "เสียงดัง", "เสียงรบกวน", ""); err != nil {
		t.Fatal(err)
	}
	both("เสียงรบกวน", "ช่วยเหลือ")
	put(t, dbA, "SubType", map[string]string{"เสียงรบกวน": ""}, names(t, dbA, "SubType")...)
	both("เสียงรบกวน", "")
}

// Devices upgraded from a version that kept the links to themselves each fill in what the
// sheet lacks, and neither wipes the other's.
func TestOldSubTypeParentsAreShared(t *testing.T) {
	ctx := context.Background()
	f := template()
	a, dbA := device(t, f)
	b, dbB := device(t, f)
	mustSync(t, a)
	mustSync(t, b)
	old := func(db *sql.DB, sub, typ string) {
		if _, err := db.ExecContext(ctx, "UPDATE lookups SET parent = ? WHERE kind = 'SubType' AND value = ?", typ, sub); err != nil {
			t.Fatal(err)
		}
		if err := store.SetState(ctx, db, store.OfferParentsKey, "1"); err != nil {
			t.Fatal(err)
		}
	}
	old(dbA, "กลิ่นเหม็น", "เหตุเดือดร้อนรำคาญ")
	old(dbB, "การพนัน", "ขอความช่วยเหลือ")
	mustSync(t, a)
	mustSync(t, b)
	mustSync(t, a)
	for _, db := range []*sql.DB{dbA, dbB} {
		if x, y := parentOf(t, db, "กลิ่นเหม็น"), parentOf(t, db, "การพนัน"); x != "เหตุเดือดร้อนรำคาญ" || y != "ขอความช่วยเหลือ" {
			t.Fatalf("parents = %q, %q", x, y)
		}
	}
	n := 0
	for c := range 30 {
		if f.Get("database", 0, c) == "SubTypeOf" {
			n++
		}
	}
	if n != 1 {
		t.Fatalf("SubTypeOf columns = %d, want 1", n)
	}
}

// An edit made while a push is running is not taken for pushed.
func TestListEditDuringPush(t *testing.T) {
	ctx := context.Background()
	f := template()
	a, db := device(t, f)
	mustSync(t, a)
	l := names(t, db, "Type")
	put(t, db, "Type", nil, append(l, "หนึ่ง")...)
	e, err := store.EditedLists(ctx, db)
	if err != nil {
		t.Fatal(err)
	}
	put(t, db, "Type", nil, append(l, "หนึ่ง", "สอง")...) // while e is on its way
	f.Set("database", 3, 0, "หนึ่ง")
	f.Set("database", 4, 0, "จากเครื่องอื่น")
	if err := store.ListPushed(ctx, db, "Type", e["Type"]); err != nil {
		t.Fatal(err)
	}
	mustSync(t, a)
	got := names(t, db, "Type")
	if s := strings.Join(got, "|"); len(got) != 5 || !strings.Contains(s, "สอง") || !strings.Contains(s, "จากเครื่องอื่น") {
		t.Fatalf("types = %v", got)
	}
}
