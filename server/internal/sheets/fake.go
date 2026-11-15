package sheets

import (
	"context"
	"strings"
	"sync"
)

// Fake is an in-memory Client for tests. It mimics the parts of Sheets that sync relies
// on: trailing empty cells are trimmed on read, and USER_ENTERED quote-prefixed text is
// stored without the quote.
type Fake struct {
	mu   sync.Mutex
	Tabs map[string][][]any
	// Calls counts BatchUpdate calls (writes) for assertions.
	Calls int
	// BeforeWrite, if set, runs at the start of BatchUpdate (to simulate another device).
	BeforeWrite func(f *Fake)
	// ArrayKeys simulates, per tab, the template's array formula in the KeyID header cell
	// that fills column A below it.
	ArrayKeys map[string]ArrayKey
}

// ArrayKey is an array formula in column A's header cell. As in Sheets, any value typed
// under it blocks the spill: the header reads #REF! and only the typed values remain.
type ArrayKey struct {
	Header int                    // 0-based row of the formula
	Name   string                 // what the header shows while it works
	Key    func(row []any) string // the key for one row ("" for a blank row)
}

// at is the cell as Sheets would show it, with array formulas applied.
func (f *Fake) at(tab string, r, c int) any {
	g := f.Tabs[tab]
	var v any = ""
	if r < len(g) && c < len(g[r]) {
		v = g[r][c]
	}
	ak, ok := f.ArrayKeys[tab]
	if !ok || c != 0 || r < ak.Header {
		return v
	}
	for i := ak.Header + 1; i < len(g); i++ {
		if len(g[i]) > 0 && !empty(g[i][0]) {
			if r == ak.Header {
				return "#REF!"
			}
			return v
		}
	}
	if r == ak.Header {
		return ak.Name
	}
	if r < len(g) {
		return ak.Key(g[r])
	}
	return ""
}

func NewFake() *Fake { return &Fake{Tabs: map[string][][]any{}} }

// Set writes v at (row, col), 0-based, growing the grid as needed. Callers must hold no lock.
func (f *Fake) Set(tab string, row, col int, v any) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.set(tab, row, col, v)
}

func (f *Fake) set(tab string, row, col int, v any) {
	g := f.Tabs[tab]
	for len(g) <= row {
		g = append(g, nil)
	}
	for len(g[row]) <= col {
		g[row] = append(g[row], "")
	}
	switch x := v.(type) {
	case string:
		if strings.HasPrefix(x, "'") {
			v = x[1:]
		}
	case int: // the real API hands every number back as float64
		v = float64(x)
	case int64:
		v = float64(x)
	}
	g[row][col] = v
	f.Tabs[tab] = g
}

// Get returns the cell at (row, col) or "".
func (f *Fake) Get(tab string, row, col int) any {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.at(tab, row, col)
}

func empty(v any) bool { return v == nil || v == "" }

func (f *Fake) read(a1 string) ([][]any, error) {
	tab, c1, r1, c2, r2, err := ParseA1(a1)
	if err != nil {
		return nil, err
	}
	g := f.Tabs[tab]
	if r2 < 0 || r2 >= len(g) {
		r2 = len(g) - 1
	}
	var out [][]any
	for r := r1; r <= r2; r++ {
		var row []any
		for c := c1; c <= c2; c++ {
			row = append(row, f.at(tab, r, c))
		}
		for len(row) > 0 && empty(row[len(row)-1]) {
			row = row[:len(row)-1]
		}
		out = append(out, row)
	}
	for len(out) > 0 && len(out[len(out)-1]) == 0 {
		out = out[:len(out)-1]
	}
	return out, nil
}

func (f *Fake) BatchGet(_ context.Context, ranges []string) ([][][]any, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	out := make([][][]any, len(ranges))
	for i, r := range ranges {
		v, err := f.read(r)
		if err != nil {
			return nil, err
		}
		out[i] = v
	}
	return out, nil
}

func (f *Fake) BatchUpdate(_ context.Context, data []Range) error {
	if f.BeforeWrite != nil {
		hook := f.BeforeWrite
		f.BeforeWrite = nil
		hook(f)
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	f.Calls++
	for _, d := range data {
		tab, c1, r1, _, _, err := ParseA1(d.A1)
		if err != nil {
			return err
		}
		for i, row := range d.Values {
			for j, v := range row {
				f.set(tab, r1+i, c1+j, v)
			}
		}
	}
	return nil
}

func (f *Fake) Append(_ context.Context, a1 string, rows [][]any) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	tab, c1, _, _, _, err := ParseA1(a1)
	if err != nil {
		return err
	}
	start := len(f.Tabs[tab])
	for i, row := range rows {
		for j, v := range row {
			f.set(tab, start+i, c1+j, v)
		}
	}
	return nil
}

func (f *Fake) EnsureTab(_ context.Context, title string, header []any) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if _, ok := f.Tabs[title]; ok {
		return nil
	}
	f.Tabs[title] = nil
	for j, v := range header {
		f.set(title, 0, j, v)
	}
	return nil
}

func (f *Fake) Title(context.Context) (string, error) { return "Fake sheet", nil }
