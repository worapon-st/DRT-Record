// Package syncer moves records between the local SQLite cache and the Google Sheet.
package syncer

import (
	"fmt"
	"math"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/worapon-st/drt-complain-tracker/server/internal/sheets"
	"github.com/worapon-st/drt-complain-tracker/server/internal/store"
)

// Layout of the `record` tab (see CLAUDE.md "Google Sheet contract"). Columns S–AC are
// sheet formulas and are never written; Rev, DeletedAt and WrittenBy are app columns after them.
const (
	headerRow   = 5 // 1-based
	firstRow    = 6
	lastDataCol = 17 // R (Topic)
	colRev      = 29 // AD
	colDeleted  = 30 // AE
	colWriter   = 31 // AF: "<device>:<outbox id>" of the last app write, for crash recovery
	colSubDist  = 32 // AG: ตำบล, added by the app (the record register's first extra column)
	colProvince = 33 // AH: จังหวัด, the second extra column
	colRespond  = 34 // AI: ผู้ถูกร้อง, the third
	lockTab     = "_sync_lock"
)

var logHeader = []any{"At", "KeyID", "Action", "Officer", "Reason", "Device", "LogID"}

func cell(row []any, i int) any {
	if i < len(row) {
		return row[i]
	}
	return nil
}

// str renders an unformatted cell as text (whole numbers without ".0").
func str(v any) string {
	switch x := v.(type) {
	case nil:
		return ""
	case string:
		return strings.TrimSpace(x)
	case float64:
		if x == math.Trunc(x) && math.Abs(x) < 1e15 {
			return strconv.FormatInt(int64(x), 10)
		}
		return strconv.FormatFloat(x, 'f', -1, 64)
	case bool:
		if x {
			return "TRUE"
		}
		return "FALSE"
	default:
		return strings.TrimSpace(fmt.Sprint(x))
	}
}

func num(v any) int64 {
	switch x := v.(type) {
	case float64: // what the Sheets API returns
		return int64(x)
	case int64:
		return x
	case int:
		return int64(x)
	case string:
		n, _ := strconv.ParseInt(strings.TrimSpace(x), 10, 64)
		return n
	}
	return 0
}

var thaiMonths = map[string]int{
	"ม.ค.": 1, "ก.พ.": 2, "มี.ค.": 3, "เม.ย.": 4, "พ.ค.": 5, "มิ.ย.": 6,
	"ก.ค.": 7, "ส.ค.": 8, "ก.ย.": 9, "ต.ค.": 10, "พ.ย.": 11, "ธ.ค.": 12,
	"มกราคม": 1, "กุมภาพันธ์": 2, "มีนาคม": 3, "เมษายน": 4, "พฤษภาคม": 5, "มิถุนายน": 6,
	"กรกฎาคม": 7, "สิงหาคม": 8, "กันยายน": 9, "ตุลาคม": 10, "พฤศจิกายน": 11, "ธันวาคม": 12,
}

var (
	isoRe       = regexp.MustCompile(`^(\d{4})-(\d{1,2})-(\d{1,2})`)
	dmyRe       = regexp.MustCompile(`^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$`)
	thaiRe      = regexp.MustCompile(`^(\d{1,2})\s*(\S+)\s*(\d{2,4})$`)
	sheetsEpoch = time.Date(1899, 12, 30, 0, 0, 0, 0, time.UTC)
)

// fullYear turns 2-digit and Buddhist-era years into Gregorian (2569 → 2026, 69 → 2026).
func fullYear(y int) int {
	if y < 100 {
		y += 2500 // two-digit years in Thai registers are BE
	}
	if y > 2400 {
		y -= 543
	}
	return y
}

func mkDate(y, m, d int) (string, bool) {
	t := time.Date(y, time.Month(m), d, 0, 0, 0, 0, time.UTC)
	if m < 1 || m > 12 || t.Day() != d || y < 1900 || y > 2200 {
		return "", false
	}
	return t.Format("2006-01-02"), true
}

// parseDate normalises a sheet date cell to YYYY-MM-DD. Accepts Sheets serial numbers,
// ISO dates, day-first d/m/y (BE or CE years) and Thai month names ("15 พ.ย. 2569").
func parseDate(v any) (string, bool) {
	switch x := v.(type) {
	case float64:
		if x < 1 {
			return "", false
		}
		return sheetsEpoch.AddDate(0, 0, int(x)).Format("2006-01-02"), true
	case string:
		s := strings.TrimSpace(x)
		if s == "" {
			return "", false
		}
		atoi := func(s string) int { n, _ := strconv.Atoi(s); return n }
		if m := isoRe.FindStringSubmatch(s); m != nil {
			return mkDate(fullYear(atoi(m[1])), atoi(m[2]), atoi(m[3]))
		}
		if m := dmyRe.FindStringSubmatch(s); m != nil {
			return mkDate(fullYear(atoi(m[3])), atoi(m[2]), atoi(m[1]))
		}
		if m := thaiRe.FindStringSubmatch(s); m != nil {
			if mo, ok := thaiMonths[m[2]]; ok {
				return mkDate(fullYear(atoi(m[3])), mo, atoi(m[1]))
			}
		}
	}
	return "", false
}

// fromRow maps a `record` row (A..AG) to a Record. unparsed reports a non-empty
// AcceptDate that couldn't be read; the raw text is kept so nothing is lost.
func fromRow(row []any) (r store.Record, unparsed bool) {
	s := func(i int) string { return str(cell(row, i)) }
	date := func(i int) (string, bool) {
		raw := cell(row, i)
		if d, ok := parseDate(raw); ok {
			return d, true
		}
		return str(raw), str(raw) == ""
	}
	var ok bool
	r.KeyID, r.ID, r.Key = s(0), s(1), s(2)
	r.AcceptDate, ok = date(3)
	unparsed = !ok
	r.ReceiveDate, _ = date(4)
	r.Channel, r.Reporter, r.Address, r.Contact = s(5), s(6), s(7), s(8)
	r.Description, r.District, r.Type, r.SubType = s(9), s(10), s(11), s(12)
	r.State, r.Officer, r.Remark, r.Pin, r.Topic = s(13), s(14), s(15), s(16), s(17)
	r.Rev = num(cell(row, colRev))
	r.DeletedAt = s(colDeleted)
	r.SubDistrict, r.Province, r.Respondent = s(colSubDist), s(colProvince), s(colRespond)
	return r, unparsed
}

// sheetDate writes a YYYY-MM-DD date the way the sheet holds its dates: DD-MM-YYYY (CE year)
// as literal text, so Sheets doesn't re-parse it by locale or give it a different format.
// Anything that isn't an ISO date (text kept from an unreadable cell) is written back as is.
func sheetDate(iso string) any {
	if t, err := time.Parse("2006-01-02", iso); err == nil {
		return sheets.Text(t.Format("02-01-2006"))
	}
	return sheets.Text(iso)
}

// toRow is the A..R values for a record, text quote-prefixed so Sheets keeps it literal.
func toRow(r store.Record) []any {
	t := sheets.Text
	date := sheetDate
	return []any{t(r.KeyID), t(r.ID), t(r.Key), date(r.AcceptDate), date(r.ReceiveDate), t(r.Channel),
		t(r.Reporter), t(r.Address), t(r.Contact), t(r.Description), t(r.District), t(r.Type),
		t(r.SubType), t(r.State), t(r.Officer), t(r.Remark), t(r.Pin), t(r.Topic)}
}

// idAllocator hands out the next record ID per accept-year, copying the existing format:
// "125" → "126", "0125/2569" → "0126/2569". New years restart at 1 in the latest format;
// a sheet with no IDs yet starts at 0001/<Buddhist year>.
type idAllocator struct {
	maxByYear map[int]idFmt
	latest    idFmt
}

type idFmt struct {
	prefix, suffix string
	n, width, year int
}

var idRe = regexp.MustCompile(`^(\D*)(\d+)(.*)$`)

func newIDAllocator() *idAllocator { return &idAllocator{maxByYear: map[int]idFmt{}} }

func (a *idAllocator) see(id, acceptDate string) {
	m := idRe.FindStringSubmatch(strings.TrimSpace(id))
	if m == nil || len(acceptDate) < 4 {
		return
	}
	year, _ := strconv.Atoi(acceptDate[:4])
	n, _ := strconv.Atoi(m[2])
	f := idFmt{prefix: m[1], suffix: m[3], n: n, width: len(m[2]), year: year}
	if cur, ok := a.maxByYear[year]; !ok || n > cur.n {
		a.maxByYear[year] = f
	}
	if year > a.latest.year || (year == a.latest.year && n > a.latest.n) {
		a.latest = f
	}
}

func (f idFmt) render() string {
	return fmt.Sprintf("%s%0*d%s", f.prefix, f.width, f.n, f.suffix)
}

func (a *idAllocator) next(acceptDate string) string {
	year := 0
	if len(acceptDate) >= 4 {
		year, _ = strconv.Atoi(acceptDate[:4])
	}
	f, ok := a.maxByYear[year]
	if ok {
		f.n++
	} else if a.latest.year != 0 {
		f = a.latest
		f.n, f.year = 1, year
		// Carry a year written into the ID (CE or BE) over to the new year.
		for _, pair := range [][2]int{{a.latest.year, year}, {a.latest.year + 543, year + 543}} {
			old, nw := strconv.Itoa(pair[0]), strconv.Itoa(pair[1])
			f.prefix = strings.ReplaceAll(f.prefix, old, nw)
			f.suffix = strings.ReplaceAll(f.suffix, old, nw)
		}
	} else if year > 0 {
		// an empty sheet: the template's own format, 0001/<Buddhist year>
		f = idFmt{n: 1, width: 4, suffix: "/" + strconv.Itoa(year+543), year: year}
	} else {
		f = idFmt{n: 1, width: 1, year: year}
	}
	a.maxByYear[year] = f
	return f.render()
}
