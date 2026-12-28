package syncer

import (
	"context"
	"database/sql"
	"fmt"

	"github.com/worapon-st/drt-complain-tracker/server/internal/sheets"
	"github.com/worapon-st/drt-complain-tracker/server/internal/store"
)

// The `database` tab is read up to column Z.
const lookupCols = 26

func colOf(head []any, name string) int {
	for i, h := range head {
		if str(h) == name {
			return i
		}
	}
	return -1
}

func byValue(ls []store.Lookup) map[string]store.Lookup {
	m := map[string]store.Lookup{}
	for _, l := range ls {
		if _, ok := m[l.Value]; !ok {
			m[l.Value] = l
		}
	}
	return m
}

// mergeList applies the changes made here (base → mine) to the list the sheet holds now, so
// names another device added, removed or moved since are kept. A nil base (not known) or an
// empty column takes mine as it is. sheetParents is false when the sheet's blank parents
// mean "not filled in yet" rather than "none".
func mergeList(base, mine, theirs []store.Lookup, sheetParents bool) []store.Lookup {
	if base == nil || len(theirs) == 0 {
		return mine
	}
	b, m, t := byValue(base), byValue(mine), byValue(theirs)
	// a name in the base that one side no longer has was removed there
	keep := func(from []store.Lookup, other map[string]store.Lookup) []string {
		var out []string
		seen := map[string]bool{}
		for _, l := range from {
			_, inBase := b[l.Value]
			_, inOther := other[l.Value]
			if !seen[l.Value] && (!inBase || inOther) {
				out = append(out, l.Value)
			}
			seen[l.Value] = true
		}
		return out
	}
	keepMine, keepTheirs := keep(mine, t), keep(theirs, m)

	// The sheet's order stands unless the list was reordered here.
	order, add := keepTheirs, keepMine
	if reordered(base, mine) {
		order, add = keepMine, keepTheirs
	}
	at := func(v string) int {
		for i, x := range order {
			if x == v {
				return i
			}
		}
		return -1
	}
	order = append([]string(nil), order...)
	for i, v := range add { // a name only one side has goes after its neighbour there
		if at(v) >= 0 {
			continue
		}
		p := 0
		if i > 0 {
			p = at(add[i-1]) + 1
		}
		order = append(order[:p], append([]string{v}, order[p:]...)...)
	}

	out := make([]store.Lookup, len(order))
	for i, v := range order {
		lm, inM := m[v]
		lt, inT := t[v]
		lb, inB := b[v]
		switch {
		case !inT:
			out[i] = lm
		case !inM:
			out[i] = lt
		default:
			out[i] = lt
			changedHere := inB && lm.Parent != lb.Parent || !inB && lm.Parent != ""
			if changedHere || lt.Parent == "" && !sheetParents {
				out[i].Parent = lm.Parent
			}
		}
	}
	return out
}

// reordered reports whether the names base and mine share stand in another order in mine.
func reordered(base, mine []store.Lookup) bool {
	pos := map[string]int{}
	for i, l := range base {
		pos[l.Value] = i
	}
	last := -1
	for _, l := range mine {
		if p, ok := pos[l.Value]; ok {
			if p < last {
				return true
			}
			last = p
		}
	}
	return false
}

// pushLists writes the lists edited in Settings (types, sub-types, officers, channels) into
// their columns of the `database` tab (found by the header in row 1; a missing column is
// added after the last one), merged with what other devices changed there. It holds the
// sheet lock, so two devices never rewrite a list at once. Officers also rewrite
// OfficerHidden and sub-types SubTypeOf, which are aligned with them row by row.
func (s *Syncer) pushLists(ctx context.Context, c sheets.Client, st store.Settings) error {
	edited, err := store.EditedLists(ctx, s.DB)
	if err != nil {
		return err
	}
	carry, err := store.CarryLists(ctx, s.DB)
	if err != nil || len(edited) == 0 && carry == nil {
		return err
	}
	offer, err := store.GetState(ctx, s.DB, store.OfferParentsKey)
	if err != nil {
		return err
	}
	device, err := store.DeviceID(ctx, s.DB)
	if err != nil {
		return err
	}
	if err := s.lock(ctx, c, device); err != nil {
		return err
	}
	defer s.unlock(context.WithoutCancel(ctx), c, device)
	v, err := c.BatchGet(ctx, []string{rng(st.DatabaseTab, "A1:Z")})
	if err != nil {
		return err
	}
	rows := v[0]
	var head []any
	if len(rows) > 0 {
		head = rows[0]
	}
	sheet := map[string][]store.Lookup{}
	for _, l := range parseLookups(rows) {
		sheet[l.Kind] = append(sheet[l.Kind], l)
	}
	var data []sheets.Range
	next := len(head)
	// column overwrites the whole old list under header, blanking cells past the new end.
	column := func(header string, vals []any) {
		col := colOf(head, header)
		if col < 0 {
			col = next
			next++
			data = append(data, sheets.Range{A1: rng(st.DatabaseTab, sheets.ColName(col)+"1"), Values: [][]any{{header}}})
		}
		n := len(vals)
		for r := 1; r < len(rows); r++ {
			if str(cell(rows[r], col)) != "" && r > n {
				n = r
			}
		}
		if n == 0 {
			return
		}
		cells := make([][]any, n)
		for i := range cells {
			cells[i] = []any{""}
			if i < len(vals) {
				cells[i][0] = vals[i]
			}
		}
		data = append(data, sheets.Range{A1: rng(st.DatabaseTab, fmt.Sprintf("%s2:%s%d", sheets.ColName(col), sheets.ColName(col), n+1)), Values: cells})
	}
	// A newly connected sheet gets this device's lists in the columns it has nothing in;
	// lists it already holds are its own and win on the pull that follows.
	lists := map[string][]store.Lookup{}
	for kind, list := range carry {
		if len(list) > 0 && len(sheet[kind]) == 0 {
			lists[kind] = list
		}
	}
	sheetParents := offer == "" && colOf(head, "SubTypeOf") >= 0
	for kind, e := range edited {
		lists[kind] = mergeList(e.Base, e.List, sheet[kind], sheetParents)
	}
	for _, kind := range store.CarryKinds {
		list, ok := lists[kind]
		if !ok {
			continue
		}
		names := make([]any, len(list))
		flags := make([]any, len(list))
		parents := make([]any, len(list))
		anyHidden, anyParent := false, false
		for i, l := range list {
			names[i], flags[i], parents[i] = sheets.Text(l.Value), "", ""
			if l.Hidden {
				flags[i], anyHidden = true, true
			}
			if l.Parent != "" {
				parents[i], anyParent = sheets.Text(l.Parent), true
			}
		}
		column(kind, names)
		if kind == "Officer" && (anyHidden || colOf(head, "OfficerHidden") >= 0) {
			column("OfficerHidden", flags)
		}
		if kind == "SubType" && (anyParent || colOf(head, "SubTypeOf") >= 0) {
			column("SubTypeOf", parents)
		}
	}
	if len(data) > 0 {
		if err := growFor(ctx, c, data); err != nil {
			return err
		}
		if err := c.BatchUpdate(ctx, data); err != nil {
			return err
		}
	}
	for kind, e := range edited {
		if err := store.ListPushed(ctx, s.DB, kind, e); err != nil {
			return err
		}
	}
	if carry != nil {
		return store.ListsCarried(ctx, s.DB)
	}
	return nil
}

// blankParents returns the SubTypeOf column with the sheet's blanks filled from local, and
// whether that adds anything.
func blankParents(rows [][]any, local map[string]string) ([][]any, bool) {
	if len(rows) == 0 {
		return nil, false
	}
	sc, pc := colOf(rows[0], "SubType"), colOf(rows[0], "SubTypeOf")
	if sc < 0 {
		return nil, false
	}
	out, any1 := [][]any{{"SubTypeOf"}}, false
	for _, row := range rows[1:] {
		p := ""
		if pc >= 0 {
			p = str(cell(row, pc))
		}
		if l := local[str(cell(row, sc))]; p == "" && l != "" {
			p, any1 = l, true
		}
		if p == "" {
			out = append(out, []any{""})
		} else {
			out = append(out, []any{sheets.Text(p)})
		}
	}
	return out, any1
}

// shareParents writes the sub-type → type links only this device knows into the sheet: when
// it has no SubTypeOf column yet, or once after an upgrade from a version that kept them per
// device. It returns the tab's rows as they are afterwards.
func (s *Syncer) shareParents(ctx context.Context, c sheets.Client, st store.Settings, rows [][]any) ([][]any, error) {
	if len(rows) == 0 {
		return rows, nil
	}
	offer, err := store.GetState(ctx, s.DB, store.OfferParentsKey)
	if err != nil || offer == "" && colOf(rows[0], "SubTypeOf") >= 0 {
		return rows, err
	}
	edited, err := store.EditedLists(ctx, s.DB)
	if _, ok := edited["SubType"]; err != nil || ok { // the push writes it
		return rows, err
	}
	local, err := store.SubTypeParents(ctx, s.DB)
	if err != nil {
		return rows, err
	}
	if _, need := blankParents(rows, local); need && len(rows[0]) < lookupCols {
		device, err := store.DeviceID(ctx, s.DB)
		if err != nil {
			return rows, err
		}
		if err := s.lock(ctx, c, device); err != nil {
			return rows, err
		}
		defer s.unlock(context.WithoutCancel(ctx), c, device)
		v, err := c.BatchGet(ctx, []string{rng(st.DatabaseTab, "A1:Z")})
		if err != nil {
			return rows, err
		}
		rows = v[0]
		if vals, need := blankParents(rows, local); need {
			col := colOf(rows[0], "SubTypeOf")
			if col < 0 {
				col = len(rows[0])
			}
			n := sheets.ColName(col)
			data := []sheets.Range{{A1: rng(st.DatabaseTab, fmt.Sprintf("%s1:%s%d", n, n, len(vals))), Values: vals}}
			if err := growFor(ctx, c, data); err != nil {
				return rows, err
			}
			if err := c.BatchUpdate(ctx, data); err != nil {
				return rows, err
			}
			if v, err = c.BatchGet(ctx, []string{rng(st.DatabaseTab, "A1:Z")}); err != nil {
				return rows, err
			}
			rows = v[0]
		}
	}
	if offer == "" {
		return rows, nil
	}
	return rows, store.SetState(ctx, s.DB, store.OfferParentsKey, "")
}

// keepParents fills the types of the sub-types just read from the local list.
func keepParents(ctx context.Context, tx *sql.Tx, ls []store.Lookup) error {
	rows, err := tx.QueryContext(ctx, "SELECT value, parent FROM lookups WHERE kind = 'SubType' AND parent <> ''")
	if err != nil {
		return err
	}
	defer rows.Close()
	local := map[string]string{}
	for rows.Next() {
		var v, p string
		if err := rows.Scan(&v, &p); err != nil {
			return err
		}
		local[v] = p
	}
	for i := range ls {
		if ls[i].Kind == "SubType" {
			ls[i].Parent = local[ls[i].Value]
		}
	}
	return rows.Err()
}
