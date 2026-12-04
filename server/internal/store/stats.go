package store

import (
	"context"
	"database/sql"
	"sort"
	"strconv"
	"strings"
)

// States the statistics split out (the sheet's Closed / InProgress / Waiting columns).
const (
	StateClosed     = "ยุติ"
	StateInProgress = "ระหว่างดำเนินการ"
	StateWaiting    = "รอรับเรื่อง"
)

type MonthStat struct {
	Total      int `json:"total"`
	Closed     int `json:"closed"`
	InProgress int `json:"inProgress"`
	Waiting    int `json:"waiting"`
}

type YearStat struct {
	Year   string `json:"year"`
	Total  int    `json:"total"`
	Closed int    `json:"closed"`
}

type Count struct {
	Name   string `json:"name"` // "" = not filled in
	Count  int    `json:"count"`
	Closed int    `json:"closed"`
}

type Series struct {
	Name   string  `json:"name"`
	Months [12]int `json:"months"`
}

// Geo feeds the statistics map: records per ตำบล ("ตำบล · อำเภอ", SubDistrictLabel), in
// total and per type ("" = no type). Records without a ตำบล are left out.
type Geo struct {
	All    map[string]int            `json:"all"`
	ByType map[string]map[string]int `json:"byType"`
}

type Heat struct {
	Types     []string `json:"types"`
	Districts []string `json:"districts"`
	Counts    [][]int  `json:"counts"` // [type][district]
}

// Stats are the complaint-register figures for one year (optionally one district), the
// same figures the old `statistics` / `statistic-district` tabs showed.
type Stats struct {
	Year       string        `json:"year"`
	District   string        `json:"district"`
	From       string        `json:"from"` // with To, replaces Year: AcceptDate in [From, To]
	To         string        `json:"to"`
	Total      int           `json:"total"`
	Closed     int           `json:"closed"`
	InProgress int           `json:"inProgress"`
	Waiting    int           `json:"waiting"`
	Months     [12]MonthStat `json:"months"`
	Years      []YearStat    `json:"years"` // every year, for the yearly bars
	States     []Count       `json:"states"`
	Types      []Count       `json:"types"`
	SubTypes   []Count       `json:"subTypes"`
	Districts  []Count       `json:"districts"`
	// SubDistricts are named "ตำบล · อำเภอ" (SubDistrictLabel): a ตำบล name can repeat across อำเภอ.
	SubDistricts []Count  `json:"subDistricts"`
	Channels     []Count  `json:"channels"`
	Officers     []Count  `json:"officers"` // officers hidden in the sheet or switched off here are left out
	TypeMonths   []Series `json:"typeMonths"`
	Heat         Heat     `json:"heat"`
	Geo          Geo      `json:"geo"`
}

type counter map[string]*Count

func (c counter) add(name string, closed bool) {
	e := c[name]
	if e == nil {
		e = &Count{Name: name}
		c[name] = e
	}
	e.Count++
	if closed {
		e.Closed++
	}
}

// sorted lists the counts largest first; names in order (the sheet's lookup order) break ties.
func (c counter) sorted(order []string) []Count {
	rank := map[string]int{}
	for i, n := range order {
		rank[n] = i + 1
	}
	out := make([]Count, 0, len(c))
	for _, e := range c {
		out = append(out, *e)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Count != out[j].Count {
			return out[i].Count > out[j].Count
		}
		ri, rj := rank[out[i].Name], rank[out[j].Name]
		if ri != rj {
			if ri == 0 || rj == 0 {
				return rj == 0
			}
			return ri < rj
		}
		return out[i].Name < out[j].Name
	})
	return out
}

func lookupValues(ctx context.Context, db *sql.DB) (map[string][]string, map[string]bool, error) {
	ls, err := Lookups(ctx, db)
	if err != nil {
		return nil, nil, err
	}
	vals := map[string][]string{}
	hidden := map[string]bool{}
	for _, l := range ls {
		vals[l.Kind] = append(vals[l.Kind], l.Value)
		if l.Kind == "SubDistrict" {
			vals["SubDistrictLabel"] = append(vals["SubDistrictLabel"], SubDistrictLabel(l.Value, l.Parent))
		}
		if l.Kind == "Officer" && l.Hidden {
			hidden[l.Value] = true
		}
	}
	return vals, hidden, nil
}

// StatsQuery picks the records counted: one year, or a date range (either end may be
// open), optionally one district. Only narrows further: for each field named (a key of
// OnlyColumns), a record counts only if its value is in the list ("" = not filled in).
type StatsQuery struct {
	Year, District, From, To string
	Only                     map[string][]string
}

// OnlyColumns are the drop-down fields a report can be narrowed to.
var OnlyColumns = map[string]string{
	"type": "type", "subType": "sub_type", "district": "district", "subDistrict": subDistrictLabelSQL,
	"channel": "channel", "state": "state", "officer": "officer",
}

// subDistrictLabelSQL is SubDistrictLabel in SQL (” when no ตำบล is filled in).
const subDistrictLabelSQL = `(CASE WHEN COALESCE(sub_district, '') = '' THEN '' ELSE sub_district || ' · ' || COALESCE(district, '') END)`

// SubDistrictLabel names a ตำบล together with its อำเภอ, as the statistics count it.
func SubDistrictLabel(sub, district string) string {
	if sub == "" {
		return ""
	}
	return sub + " · " + district
}

// onlyCond is the SQL for sq.Only, in a fixed column order so queries are stable.
func (sq StatsQuery) onlyCond() (string, []any) {
	var cond string
	var args []any
	for _, k := range []string{"type", "subType", "district", "subDistrict", "channel", "state", "officer"} {
		vals, ok := sq.Only[k]
		if !ok {
			continue
		}
		if len(vals) == 0 {
			cond += " AND 0"
			continue
		}
		ph := strings.TrimSuffix(strings.Repeat("?,", len(vals)), ",")
		cond += " AND COALESCE(" + OnlyColumns[k] + ", '') IN (" + ph + ")"
		for _, v := range vals {
			args = append(args, v)
		}
	}
	return cond, args
}

func ComputeStats(ctx context.Context, db *sql.DB, sq StatsQuery) (Stats, error) {
	year, district := sq.Year, sq.District
	st := Stats{Year: year, District: district, From: sq.From, To: sq.To, Years: []YearStat{}}
	order, hidden, err := lookupValues(ctx, db)
	if err != nil {
		return st, err
	}
	// Officers switched off in Settings are left out like the sheet's OfficerHidden.
	set, err := GetSettings(ctx, db)
	if err != nil {
		return st, err
	}
	for _, o := range set.InactiveOfficers {
		hidden[o] = true
	}

	distCond, args := "", []any{StateClosed}
	if district != "" {
		distCond = " AND district = ?"
		args = append(args, district)
	}
	only, onlyArgs := sq.onlyCond()
	distCond += only
	args = append(args, onlyArgs...)
	ranged := sq.From != "" || sq.To != ""
	if sq.From != "" {
		distCond += " AND accept_date >= ?"
		args = append(args, sq.From)
	}
	if sq.To != "" {
		distCond += " AND accept_date <= ?"
		args = append(args, sq.To)
	}
	rows, err := db.QueryContext(ctx, `SELECT substr(accept_date, 1, 4) AS y, COUNT(*), COALESCE(SUM(state = ?), 0) FROM records
		WHERE deleted_at IS NULL AND accept_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-*'`+distCond+` GROUP BY y ORDER BY y`, args...)
	if err != nil {
		return st, err
	}
	for rows.Next() {
		var y YearStat
		if err := rows.Scan(&y.Year, &y.Total, &y.Closed); err != nil {
			rows.Close()
			return st, err
		}
		st.Years = append(st.Years, y)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return st, err
	}

	q := `SELECT accept_date, COALESCE(state, ''), COALESCE(type, ''), COALESCE(sub_type, ''), COALESCE(district, ''),
		COALESCE(channel, ''), COALESCE(officer, ''), COALESCE(sub_district, '') FROM records
		WHERE deleted_at IS NULL`
	var qargs []any
	if ranged {
		q += distCond
		qargs = args[1:]
	} else {
		q += " AND substr(accept_date, 1, 4) = ?"
		qargs = []any{year}
		if district != "" {
			q += " AND district = ?"
			qargs = append(qargs, district)
		}
		q += only
		qargs = append(qargs, onlyArgs...)
	}
	rows, err = db.QueryContext(ctx, q, qargs...)
	if err != nil {
		return st, err
	}
	defer rows.Close()

	states, types, subs, dists, chans, offs, subDists := counter{}, counter{}, counter{}, counter{}, counter{}, counter{}, counter{}
	typeMonths := map[string]*Series{}
	heat := map[[2]string]int{}
	st.Geo = Geo{All: map[string]int{}, ByType: map[string]map[string]int{}}
	for rows.Next() {
		var date, state, typ, sub, dist, ch, off, subDist string
		if err := rows.Scan(&date, &state, &typ, &sub, &dist, &ch, &off, &subDist); err != nil {
			return st, err
		}
		closed := state == StateClosed
		st.Total++
		m := -1
		if len(date) >= 7 {
			if n, err := strconv.Atoi(date[5:7]); err == nil && n >= 1 && n <= 12 {
				m = n - 1
			}
		}
		switch state {
		case StateClosed:
			st.Closed++
		case StateInProgress:
			st.InProgress++
		case StateWaiting:
			st.Waiting++
		}
		if m >= 0 {
			ms := &st.Months[m]
			ms.Total++
			switch state {
			case StateClosed:
				ms.Closed++
			case StateInProgress:
				ms.InProgress++
			case StateWaiting:
				ms.Waiting++
			}
			s := typeMonths[typ]
			if s == nil {
				s = &Series{Name: typ}
				typeMonths[typ] = s
			}
			s.Months[m]++
		}
		states.add(state, closed)
		types.add(typ, closed)
		subs.add(sub, closed)
		dists.add(dist, closed)
		subDists.add(SubDistrictLabel(subDist, dist), closed)
		if g := SubDistrictLabel(subDist, dist); g != "" {
			st.Geo.All[g]++
			if st.Geo.ByType[typ] == nil {
				st.Geo.ByType[typ] = map[string]int{}
			}
			st.Geo.ByType[typ][g]++
		}
		chans.add(ch, closed)
		if !hidden[off] {
			offs.add(off, closed)
		}
		heat[[2]string{typ, dist}]++
	}
	if err := rows.Err(); err != nil {
		return st, err
	}

	st.States = states.sorted(order["State"])
	st.Types = types.sorted(order["Type"])
	st.SubTypes = subs.sorted(order["SubType"])
	st.Districts = dists.sorted(order["District"])
	st.SubDistricts = subDists.sorted(order["SubDistrictLabel"])
	st.Channels = chans.sorted(order["Channel"])
	st.Officers = offs.sorted(order["Officer"])
	st.TypeMonths = []Series{}
	for _, t := range st.Types {
		s := Series{Name: t.Name} // all-zero when none of its dates had a month
		if tm := typeMonths[t.Name]; tm != nil {
			s = *tm
		}
		st.TypeMonths = append(st.TypeMonths, s)
	}
	st.Heat = Heat{Types: []string{}, Districts: []string{}, Counts: [][]int{}}
	for _, t := range st.Types {
		st.Heat.Types = append(st.Heat.Types, t.Name)
	}
	for _, d := range st.Districts {
		st.Heat.Districts = append(st.Heat.Districts, d.Name)
	}
	for _, t := range st.Heat.Types {
		row := make([]int, len(st.Heat.Districts))
		for j, d := range st.Heat.Districts {
			row[j] = heat[[2]string{t, d}]
		}
		st.Heat.Counts = append(st.Heat.Counts, row)
	}
	return st, nil
}
