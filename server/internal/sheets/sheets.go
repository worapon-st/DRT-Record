// Package sheets is the thin Google Sheets layer the sync code talks to. Everything goes
// through Client so sync can be tested against an in-memory fake (see fake.go).
package sheets

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"strconv"
	"strings"

	"golang.org/x/oauth2/google"
	"google.golang.org/api/googleapi"
	"google.golang.org/api/option"
	gs "google.golang.org/api/sheets/v4"
)

// Range is a block of values addressed in A1 notation (e.g. 'record'!A6:Q6).
type Range struct {
	A1     string
	Values [][]any
}

type Client interface {
	// BatchGet returns each range's rows. Cells are unformatted: numbers as float64,
	// dates as serial numbers, booleans as bool. Trailing empty rows/cells are omitted.
	BatchGet(ctx context.Context, ranges []string) ([][][]any, error)
	// BatchUpdate writes all ranges in one request (applied together or not at all).
	BatchUpdate(ctx context.Context, data []Range) error
	// Append adds rows after the last row of the table at a1.
	Append(ctx context.Context, a1 string, rows [][]any) error
	// EnsureTab creates the tab with header as row 1 if it doesn't exist.
	EnsureTab(ctx context.Context, title string, header []any) error
	// EnsureGrid grows the tab to at least rows × cols cells (0 leaves that side alone).
	// Sheets rejects any write past a tab's grid, and a new tab or a fresh copy of the
	// template can be smaller than the columns and rows the app writes.
	EnsureGrid(ctx context.Context, title string, rows, cols int) error
	Title(ctx context.Context) (string, error)
}

var ErrAccess = errors.New("no access to the sheet")

// ServiceAccountEmail reads client_email from a service-account key, validating its type.
func ServiceAccountEmail(key []byte) (string, error) {
	creds, err := google.CredentialsFromJSONWithType(context.Background(), key, google.ServiceAccount, gs.SpreadsheetsScope)
	if err != nil {
		return "", fmt.Errorf("not a service-account key: %w", err)
	}
	var f struct {
		ClientEmail string `json:"client_email"`
	}
	if err := json.Unmarshal(creds.JSON, &f); err != nil || f.ClientEmail == "" {
		return "", errors.New("service-account key has no client_email")
	}
	return f.ClientEmail, nil
}

type google_ struct {
	svc *gs.Service
	id  string
}

// New returns a Client for spreadsheet id authenticated with a service-account key.
func New(ctx context.Context, key []byte, id string) (Client, error) {
	creds, err := google.CredentialsFromJSONWithType(ctx, key, google.ServiceAccount, gs.SpreadsheetsScope)
	if err != nil {
		return nil, err
	}
	svc, err := gs.NewService(ctx, option.WithCredentials(creds))
	if err != nil {
		return nil, err
	}
	return &google_{svc: svc, id: id}, nil
}

func wrap(err error) error {
	var ge *googleapi.Error
	if errors.As(err, &ge) && (ge.Code == http.StatusForbidden || ge.Code == http.StatusNotFound) {
		return fmt.Errorf("%w (%d): %s", ErrAccess, ge.Code, ge.Message)
	}
	return err
}

func (g *google_) BatchGet(ctx context.Context, ranges []string) ([][][]any, error) {
	resp, err := g.svc.Spreadsheets.Values.BatchGet(g.id).Ranges(ranges...).
		ValueRenderOption("UNFORMATTED_VALUE").DateTimeRenderOption("SERIAL_NUMBER").
		MajorDimension("ROWS").Context(ctx).Do()
	if err != nil {
		return nil, wrap(err)
	}
	out := make([][][]any, len(ranges))
	for i, vr := range resp.ValueRanges {
		if i < len(out) {
			out[i] = vr.Values
		}
	}
	return out, nil
}

func (g *google_) BatchUpdate(ctx context.Context, data []Range) error {
	req := &gs.BatchUpdateValuesRequest{ValueInputOption: "USER_ENTERED"}
	for _, r := range data {
		req.Data = append(req.Data, &gs.ValueRange{Range: r.A1, Values: r.Values, MajorDimension: "ROWS"})
	}
	_, err := g.svc.Spreadsheets.Values.BatchUpdate(g.id, req).Context(ctx).Do()
	return wrap(err)
}

func (g *google_) Append(ctx context.Context, a1 string, rows [][]any) error {
	_, err := g.svc.Spreadsheets.Values.Append(g.id, a1, &gs.ValueRange{Values: rows}).
		ValueInputOption("USER_ENTERED").InsertDataOption("INSERT_ROWS").Context(ctx).Do()
	return wrap(err)
}

func (g *google_) EnsureTab(ctx context.Context, title string, header []any) error {
	ss, err := g.svc.Spreadsheets.Get(g.id).Fields("sheets.properties.title").Context(ctx).Do()
	if err != nil {
		return wrap(err)
	}
	for _, s := range ss.Sheets {
		if s.Properties.Title == title {
			return nil
		}
	}
	_, err = g.svc.Spreadsheets.BatchUpdate(g.id, &gs.BatchUpdateSpreadsheetRequest{Requests: []*gs.Request{
		{AddSheet: &gs.AddSheetRequest{Properties: &gs.SheetProperties{Title: title}}},
	}}).Context(ctx).Do()
	if err != nil {
		return wrap(err)
	}
	return g.BatchUpdate(ctx, []Range{{A1: Tab(title) + "!A1", Values: [][]any{header}}})
}

func (g *google_) EnsureGrid(ctx context.Context, title string, rows, cols int) error {
	ss, err := g.svc.Spreadsheets.Get(g.id).Fields("sheets.properties(sheetId,title,gridProperties)").Context(ctx).Do()
	if err != nil {
		return wrap(err)
	}
	for _, s := range ss.Sheets {
		p := s.Properties
		if p.Title != title {
			continue
		}
		var reqs []*gs.Request
		if gp := p.GridProperties; gp != nil {
			if n := int64(rows) - gp.RowCount; rows > 0 && n > 0 {
				reqs = append(reqs, &gs.Request{AppendDimension: &gs.AppendDimensionRequest{SheetId: p.SheetId, Dimension: "ROWS", Length: n}})
			}
			if n := int64(cols) - gp.ColumnCount; cols > 0 && n > 0 {
				reqs = append(reqs, &gs.Request{AppendDimension: &gs.AppendDimensionRequest{SheetId: p.SheetId, Dimension: "COLUMNS", Length: n}})
			}
		}
		if len(reqs) == 0 {
			return nil
		}
		_, err := g.svc.Spreadsheets.BatchUpdate(g.id, &gs.BatchUpdateSpreadsheetRequest{Requests: reqs}).Context(ctx).Do()
		return wrap(err)
	}
	return fmt.Errorf("the sheet has no tab %q", title)
}

func (g *google_) Title(ctx context.Context) (string, error) {
	ss, err := g.svc.Spreadsheets.Get(g.id).Fields("properties.title").Context(ctx).Do()
	if err != nil {
		return "", wrap(err)
	}
	return ss.Properties.Title, nil
}

// Tab quotes a tab name for A1 notation ('my tab'!A1).
func Tab(name string) string { return "'" + strings.ReplaceAll(name, "'", "''") + "'" }

// Text marks a value as literal text for USER_ENTERED writes (leading-zero phone numbers,
// descriptions starting with "=" etc. are kept as typed). Sheets stores it without the quote.
func Text(s string) any {
	if s == "" {
		return ""
	}
	return "'" + s
}

// ColName converts a 0-based column index to letters (0 → A, 29 → AD).
func ColName(i int) string {
	s := ""
	for i++; i > 0; i = (i - 1) / 26 {
		s = string(rune('A'+(i-1)%26)) + s
	}
	return s
}

var a1Re = regexp.MustCompile(`^(?:'((?:[^']|'')+)'|([^!]+))!([A-Z]+)(\d+)(?::([A-Z]+)(\d*))?$`)

// ParseA1 splits "'tab'!A6:AE" into tab, 0-based column/row bounds. lastRow is -1 when open-ended.
func ParseA1(a1 string) (tab string, c1, r1, c2, r2 int, err error) {
	m := a1Re.FindStringSubmatch(a1)
	if m == nil {
		return "", 0, 0, 0, 0, fmt.Errorf("bad A1 range %q", a1)
	}
	tab = strings.ReplaceAll(m[1], "''", "'")
	if tab == "" {
		tab = m[2]
	}
	col := func(s string) int {
		n := 0
		for _, ch := range s {
			n = n*26 + int(ch-'A'+1)
		}
		return n - 1
	}
	c1 = col(m[3])
	r1, _ = strconv.Atoi(m[4])
	r1--
	c2, r2 = c1, r1
	if m[5] != "" {
		c2 = col(m[5])
		r2 = -1
		if m[6] != "" {
			r2, _ = strconv.Atoi(m[6])
			r2--
		}
	}
	return tab, c1, r1, c2, r2, nil
}
