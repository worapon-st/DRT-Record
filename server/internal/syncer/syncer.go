package syncer

import (
	"context"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"strings"
	"sync"
	"time"

	"github.com/worapon-st/drt-complain-tracker/server/internal/secret"
	"github.com/worapon-st/drt-complain-tracker/server/internal/sheets"
	"github.com/worapon-st/drt-complain-tracker/server/internal/store"
)

var (
	ErrNotConfigured = errors.New("set up the sheet connection in Settings first")
	ErrBusy          = errors.New("another computer is writing to the sheet; try again in a minute")
	ErrRunning       = errors.New("a sync is already running")
	// ErrKeyColumn is a tab whose KeyID column isn't filled in: the sheet computes column A
	// with an array formula in the header cell, and a value typed under it blocks it (#REF!).
	ErrKeyColumn = errors.New("the KeyID column (A) isn't filled in by its formula")
)

// keysOK refuses rows that have an ID but no usable KeyID. Syncing them would make the
// app drop those records locally (pull) or lose track of their rows (push).
func keysOK(l tabLayout, rows [][]any) error {
	for j, row := range rows {
		k, id := str(cell(row, 0)), str(cell(row, 1))
		if strings.HasPrefix(k, "#") || (k == "" && id != "") {
			return fmt.Errorf("%w: tab %q row %d has ID %q but KeyID %q", ErrKeyColumn, l.tab, l.first+j, id, k)
		}
	}
	return nil
}

const lockTTL = 60 * time.Second

type Syncer struct {
	DB *sql.DB
	// Connect opens the sheet with a service-account key; ConnectScript through the Apps
	// Script web app. Tests swap in a fake.
	Connect       func(ctx context.Context, key []byte, sheetID string) (sheets.Client, error)
	ConnectScript func(url, token string) (sheets.Client, error)
	Now           func() time.Time
	LockWait      time.Duration // pause between writing the lock and re-reading it
	KickDelay     time.Duration // after a local write, wait this long so a burst of edits goes in one push

	run  sync.Mutex
	kick chan struct{}
}

func New(db *sql.DB) *Syncer {
	return &Syncer{DB: db, Connect: sheets.New, ConnectScript: sheets.NewScript, Now: time.Now,
		LockWait: 1500 * time.Millisecond, KickDelay: time.Second, kick: make(chan struct{}, 1)}
}

// Kick asks Loop to sync now, after a local write. It never blocks.
func (s *Syncer) Kick() {
	select {
	case s.kick <- struct{}{}:
	default: // a sync is already requested
	}
}

// ---- credentials ----------------------------------------------------------------

// SetKey validates and stores a service-account key, encrypted for this Windows user.
func (s *Syncer) SetKey(ctx context.Context, key []byte) (string, error) {
	email, err := sheets.ServiceAccountEmail(key)
	if err != nil {
		return "", fmt.Errorf("%w: %v", store.ErrInvalid, err)
	}
	if err := s.putSecret(ctx, "sa_key", key); err != nil {
		return "", err
	}
	return email, store.PutSecret(ctx, s.DB, "sa_email", email)
}

// SetScriptToken stores the shared secret the Apps Script web app checks (DRT_TOKEN).
func (s *Syncer) SetScriptToken(ctx context.Context, token string) error {
	token = strings.TrimSpace(token)
	if len(token) < 16 {
		return fmt.Errorf("%w: the token must be at least 16 characters", store.ErrInvalid)
	}
	return s.putSecret(ctx, "script_token", []byte(token))
}

func (s *Syncer) putSecret(ctx context.Context, k string, v []byte) error {
	enc, err := secret.Protect(v)
	if err != nil {
		return err
	}
	return store.PutSecret(ctx, s.DB, k, base64.StdEncoding.EncodeToString(enc))
}

// getSecret returns the decrypted secret k, or nil when it was never set.
func (s *Syncer) getSecret(ctx context.Context, k string) ([]byte, error) {
	enc, err := store.GetSecret(ctx, s.DB, k)
	if err != nil || enc == "" {
		return nil, err
	}
	raw, err := base64.StdEncoding.DecodeString(enc)
	if err != nil {
		return nil, err
	}
	v, err := secret.Unprotect(raw)
	if err != nil {
		return nil, fmt.Errorf("a stored secret can't be decrypted on this account; enter it again in Settings: %w", err)
	}
	return v, nil
}

func (s *Syncer) ClientEmail(ctx context.Context) (string, error) {
	return store.GetSecret(ctx, s.DB, "sa_email")
}

func (s *Syncer) configured(ctx context.Context, st store.Settings) (bool, error) {
	if st.Connection == store.ConnScript {
		tok, err := store.GetSecret(ctx, s.DB, "script_token")
		return st.ScriptURL != "" && tok != "", err
	}
	key, err := store.GetSecret(ctx, s.DB, "sa_key")
	return st.SheetURL != "" && key != "", err
}

func (s *Syncer) open(ctx context.Context) (sheets.Client, store.Settings, error) {
	st, err := store.GetSettings(ctx, s.DB)
	if err != nil {
		return nil, st, err
	}
	if ok, err := s.configured(ctx, st); err != nil || !ok {
		if err == nil {
			err = ErrNotConfigured
		}
		return nil, st, err
	}
	if st.Connection == store.ConnScript {
		tok, err := s.getSecret(ctx, "script_token")
		if err != nil {
			return nil, st, err
		}
		c, err := s.ConnectScript(st.ScriptURL, string(tok))
		return c, st, err
	}
	id, err := st.SheetID()
	if err != nil {
		return nil, st, err
	}
	key, err := s.getSecret(ctx, "sa_key")
	if err != nil {
		return nil, st, err
	}
	c, err := s.Connect(ctx, key, id)
	return c, st, err
}

// ---- layout ---------------------------------------------------------------------

func rng(tab, a1 string) string { return sheets.Tab(tab) + "!" + a1 }

// tabLayout is one register's tab as found in this sheet.
type tabLayout struct {
	reg    *register
	tab    string
	header int   // 1-based row holding KeyID, ID, …
	first  int   // first data row
	names  []any // the header row
}

const headerScan = 12 // the header must be within the first rows of a tab

// findLayouts locates the header row (KeyID, ID in columns A–B) of every synced register's tab.
func findLayouts(ctx context.Context, c sheets.Client, st store.Settings) ([]tabLayout, error) {
	var ls []tabLayout
	var ranges []string
	for _, r := range registers {
		if tab := r.tab(st); tab != "" {
			ls = append(ls, tabLayout{reg: r, tab: tab})
			ranges = append(ranges, rng(tab, fmt.Sprintf("A1:%s%d", sheets.ColName(r.lastAppCol()), headerScan)))
		}
	}
	v, err := c.BatchGet(ctx, ranges)
	if err != nil {
		return nil, err
	}
	for i := range ls {
		for j, row := range v[i] {
			if str(cell(row, 0)) == "KeyID" && str(cell(row, 1)) == "ID" {
				ls[i].header, ls[i].first, ls[i].names = j+1, j+2, row
				break
			}
			if a := str(cell(row, 0)); strings.HasPrefix(a, "#") && str(cell(row, 1)) == "ID" {
				return nil, fmt.Errorf("%w: tab %q cell A%d shows %s (a value typed in column A below it blocks the formula)",
					ErrKeyColumn, ls[i].tab, j+1, a)
			}
		}
		if ls[i].header == 0 {
			return nil, fmt.Errorf("tab %q doesn't match the template: no KeyID, ID header in its first %d rows", ls[i].tab, headerScan)
		}
	}
	return ls, nil
}

// ensureLayout adds what the app needs to the template: the log and lock tabs and the
// Rev/DeletedAt/WrittenBy headers after each register's data (and formula) columns.
func ensureLayout(ctx context.Context, c sheets.Client, st store.Settings) ([]tabLayout, error) {
	ls, err := findLayouts(ctx, c, st)
	if err != nil {
		return nil, err
	}
	if err := c.EnsureTab(ctx, st.LogTab, logHeader); err != nil {
		return nil, err
	}
	if err := c.EnsureTab(ctx, lockTab, []any{"Owner", "ExpiresUnixMs"}); err != nil {
		return nil, err
	}
	var fix []sheets.Range
	for _, l := range ls {
		if str(cell(l.names, l.reg.lastCol)) == "" {
			tc := sheets.ColName(l.reg.lastCol)
			fix = append(fix, sheets.Range{A1: rng(l.tab, fmt.Sprintf("%s%d:%s%d", tc, l.header, tc, l.header)), Values: [][]any{{"Topic"}}})
		}
		rc := l.reg.colRev
		if str(cell(l.names, rc)) == "" || str(cell(l.names, rc+1)) == "" || str(cell(l.names, rc+2)) == "" {
			fix = append(fix, sheets.Range{
				A1:     rng(l.tab, fmt.Sprintf("%s%d:%s%d", sheets.ColName(rc), l.header, sheets.ColName(rc+2), l.header)),
				Values: [][]any{{"Rev", "DeletedAt", "WrittenBy"}},
			})
		}
		for i, name := range l.reg.extra {
			col := rc + 3 + i
			switch h := str(cell(l.names, col)); h {
			case name:
			case "":
				a := fmt.Sprintf("%s%d", sheets.ColName(col), l.header)
				fix = append(fix, sheets.Range{A1: rng(l.tab, a+":"+a), Values: [][]any{{name}}})
			default:
				return nil, fmt.Errorf("tab %q: column %s is headed %q, but the app keeps %s there; move that column elsewhere",
					l.tab, sheets.ColName(col), h, name)
			}
		}
	}
	subs, err := subDistrictSetup(ctx, c, st)
	if err != nil {
		return nil, err
	}
	fix = append(fix, subs...)
	if len(fix) > 0 {
		if err := growFor(ctx, c, fix); err != nil {
			return nil, err
		}
		return ls, c.BatchUpdate(ctx, fix)
	}
	return ls, nil
}

// ---- runs -----------------------------------------------------------------------

type PullResult struct {
	Records       int `json:"records"` // complaint records
	Docs          int `json:"docs"`    // letters in report + extra-doc
	Lookups       int `json:"lookups"`
	Removed       int `json:"removed"`       // rows no longer in the sheet, dropped locally
	KeptLocal     int `json:"keptLocal"`     // rows with unpushed local edits, left alone
	MissingKey    int `json:"missingKey"`    // sheet rows without a KeyID (skipped)
	DuplicateKey  int `json:"duplicateKey"`  // repeated KeyIDs (first row wins)
	UnparsedDates int `json:"unparsedDates"` // AcceptDate text that isn't a date (kept as-is)
}

type PushResult struct {
	Pushed    int `json:"pushed"`
	Conflicts int `json:"conflicts"`
	Logs      int `json:"logs"`
}

func (s *Syncer) guard(kind string, fn func() error) error {
	if !s.run.TryLock() {
		return ErrRunning
	}
	defer s.run.Unlock()
	err := fn()
	if errors.Is(err, ErrNotConfigured) {
		return err // a fresh install, not a failure worth showing in the status
	}
	ctx := context.Background()
	msg := ""
	if err != nil {
		msg = err.Error()
	} else {
		_ = store.SetState(ctx, s.DB, "last_"+kind, s.Now().UTC().Format(time.RFC3339))
	}
	_ = store.SetState(ctx, s.DB, "last_error", msg)
	return err
}

func (s *Syncer) Pull(ctx context.Context) (res PullResult, err error) {
	err = s.guard("pull", func() error {
		c, st, err := s.open(ctx)
		if err != nil {
			return err
		}
		ls, err := ensureLayout(ctx, c, st)
		if err != nil {
			return err
		}
		res, err = s.pull(ctx, c, st, ls)
		return err
	})
	return res, err
}

// Sync pushes local changes, then pulls everything (the Push button and the schedule).
func (s *Syncer) Sync(ctx context.Context) (push PushResult, pull PullResult, err error) {
	err = s.guard("sync", func() error {
		c, st, err := s.open(ctx)
		if err != nil {
			return err
		}
		ls, err := ensureLayout(ctx, c, st)
		if err != nil {
			return err
		}
		if push, err = s.push(ctx, c, st, ls); err != nil {
			return err
		}
		pull, err = s.pull(ctx, c, st, ls)
		return err
	})
	return push, pull, err
}

// SaveSettings stores settings. When they point at another spreadsheet than before, it
// waits for any running sync (whose pull would bring the old sheet's rows back) and
// clears this device's cache of the old sheet (store.SwitchSheet). Clearing the link
// is not a switch: the cache stays until another sheet is set.
func (s *Syncer) SaveSettings(ctx context.Context, st store.Settings) (store.Settings, error) {
	st, err := store.NormalizeSettings(st)
	if err != nil {
		return st, err
	}
	cur, err := store.GetSettings(ctx, s.DB)
	if err != nil {
		return st, err
	}
	// first connection, same sheet, or the link cleared (not connected): nothing to clear
	if old, nu := cur.SheetKey(), st.SheetKey(); old == "" || nu == "" || old == nu {
		return store.PutSettings(ctx, s.DB, st)
	}
	s.run.Lock()
	defer s.run.Unlock()
	return st, store.SwitchSheet(ctx, s.DB, st)
}

// ClearCache empties this device's copy of the sheet once no sync is running
// (store.ClearCache); the next sync loads the sheet afresh.
func (s *Syncer) ClearCache(ctx context.Context) error {
	s.run.Lock()
	defer s.run.Unlock()
	return store.ClearCache(ctx, s.DB)
}

// Test checks the connection and tab layout without writing anything.
func (s *Syncer) Test(ctx context.Context) (string, error) {
	c, st, err := s.open(ctx)
	if err != nil {
		return "", err
	}
	title, err := c.Title(ctx)
	if err != nil {
		return "", err
	}
	_, err = findLayouts(ctx, c, st)
	return title, err
}

// ---- pull -----------------------------------------------------------------------

func nullable(s string) any {
	if s == "" {
		return nil
	}
	return s
}

func (s *Syncer) pull(ctx context.Context, c sheets.Client, st store.Settings, ls []tabLayout) (PullResult, error) {
	var res PullResult
	var ranges []string
	for _, l := range ls {
		ranges = append(ranges, rng(l.tab, fmt.Sprintf("A%d:%s", l.first, sheets.ColName(l.reg.lastAppCol()))))
	}
	ranges = append(ranges, rng(st.DatabaseTab, "A1:Z"), rng(st.LogTab, "A2:G"))
	v, err := c.BatchGet(ctx, ranges)
	if err != nil {
		return res, err
	}
	dbRows, logRows := v[len(ls)], v[len(ls)+1]
	now := s.Now().UTC().Format(time.RFC3339)
	edited, err := store.EditedLists(ctx, s.DB)
	if err != nil {
		return res, err
	}

	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return res, err
	}
	defer tx.Rollback()

	pending := map[string]bool{}
	if err := eachString(ctx, tx, "SELECT DISTINCT key_id FROM outbox", func(k string) { pending[k] = true }); err != nil {
		return res, err
	}
	for i, l := range ls {
		rows := v[i]
		if err := keysOK(l, rows); err != nil {
			return res, err
		}
		var local []string
		if err := eachString(ctx, tx, "SELECT key_id FROM "+l.reg.table+" WHERE "+l.reg.scope,
			func(k string) { local = append(local, k) }); err != nil {
			return res, err
		}
		// An empty read with rows still cached is far more likely a wrong tab or a
		// half-cleared sheet than a real "delete everything"; refuse rather than wipe the cache.
		if len(rows) == 0 {
			for _, k := range local {
				if !pending[k] {
					return res, fmt.Errorf("tab %q returned no rows; not clearing the %d cached here", l.tab, len(local))
				}
			}
		}
		seen := map[string]bool{}
		for _, row := range rows {
			key, val, unparsed := l.reg.parse(row)
			switch {
			case key == "":
				if len(row) > 0 {
					res.MissingKey++
				}
				continue
			case seen[key]:
				res.DuplicateKey++
				continue
			}
			seen[key] = true
			if unparsed {
				res.UnparsedDates++
			}
			if pending[key] {
				res.KeptLocal++
				continue
			}
			if err := l.reg.upsert(ctx, tx, val, now); err != nil {
				return res, err
			}
			if l.reg == recordReg {
				res.Records++
			} else {
				res.Docs++
			}
		}
		for _, k := range local {
			if !seen[k] && !pending[k] {
				if _, err := tx.ExecContext(ctx, "DELETE FROM "+l.reg.table+" WHERE key_id = ?", k); err != nil {
					return res, err
				}
				res.Removed++
			}
		}
	}

	lookups := parseLookups(dbRows)
	if len(lookups) > 0 { // keep the last good lists if the tab came back empty
		// A list edited here and not pushed yet keeps the local version.
		var keep []any
		for k := range edited {
			keep = append(keep, k)
		}
		q := "DELETE FROM lookups"
		if len(keep) > 0 {
			q += " WHERE kind NOT IN (?" + strings.Repeat(",?", len(keep)-1) + ")"
		}
		if _, err := tx.ExecContext(ctx, q, keep...); err != nil {
			return res, err
		}
		subsCleared := false
		for _, l := range lookups {
			if _, ok := edited[l.Kind]; ok {
				continue
			}
			if l.Kind == "SubDistrict" { // keyed on (อำเภอ, ตำบล): the name can repeat
				if !subsCleared {
					if _, err := tx.ExecContext(ctx, "DELETE FROM subdistricts"); err != nil {
						return res, err
					}
					subsCleared = true
				}
				if _, err := tx.ExecContext(ctx, "INSERT OR IGNORE INTO subdistricts (district, name) VALUES (?, ?)",
					l.Parent, l.Value); err != nil {
					return res, err
				}
				continue
			}
			if _, err := tx.ExecContext(ctx, "INSERT OR IGNORE INTO lookups (kind, value, hidden) VALUES (?, ?, ?)",
				l.Kind, l.Value, l.Hidden); err != nil {
				return res, err
			}
		}
		res.Lookups = len(lookups)
	}

	for _, row := range logRows {
		uid := str(cell(row, 6))
		if uid == "" {
			continue
		}
		if _, err := tx.ExecContext(ctx, `INSERT OR IGNORE INTO change_log (uid, at, key_id, action, officer, reason, synced)
			VALUES (?, ?, ?, ?, ?, ?, 1)`, uid, str(cell(row, 0)), str(cell(row, 1)), str(cell(row, 2)),
			str(cell(row, 3)), str(cell(row, 4))); err != nil {
			return res, err
		}
	}
	return res, tx.Commit()
}

func eachString(ctx context.Context, tx *sql.Tx, q string, fn func(string)) error {
	rows, err := tx.QueryContext(ctx, q)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var k string
		if err := rows.Scan(&k); err != nil {
			return err
		}
		fn(k)
	}
	return rows.Err()
}

var lookupKinds = []string{"Type", "SubType", "Channel", "District", "SubDistrict", "State", "Officer", "Year"}

// parseLookups reads the `database` tab: one list per header in row 1. OfficerHidden
// may hold a flag on the officer's row (TRUE / x) or an officer's name.
func parseLookups(rows [][]any) []store.Lookup {
	if len(rows) == 0 {
		return nil
	}
	col := map[string]int{}
	for i, h := range rows[0] {
		col[str(h)] = i
	}
	var out []store.Lookup
	hidden := map[string]bool{}
	hc, hasHidden := col["OfficerHidden"]
	oc, hasOfficer := col["Officer"]
	if hasHidden {
		for _, row := range rows[1:] {
			v := cell(row, hc)
			switch x := v.(type) {
			case bool:
				if x && hasOfficer {
					hidden[str(cell(row, oc))] = true
				}
			default:
				s := str(v)
				switch strings.ToLower(s) {
				case "", "false", "0", "no":
				case "true", "x", "✓", "yes", "1", "hidden":
					if hasOfficer {
						hidden[str(cell(row, oc))] = true
					}
				default:
					hidden[s] = true // a name
				}
			}
		}
	}
	for _, kind := range lookupKinds {
		ci, ok := col[kind]
		if !ok {
			continue
		}
		pc, hasParent := col["SubDistrictOf"]
		for _, row := range rows[1:] {
			if v := str(cell(row, ci)); v != "" {
				l := store.Lookup{Kind: kind, Value: v, Hidden: kind == "Officer" && hidden[v]}
				if kind == "SubDistrict" && hasParent {
					l.Parent = str(cell(row, pc))
				}
				out = append(out, l)
			}
		}
	}
	return out
}

// ---- push -----------------------------------------------------------------------

type outboxItem struct {
	id       int64
	register string
	op       string
	baseRev  int64
	force    bool
	item
}

type sheetRow struct {
	row    int // 1-based sheet row
	key    string
	rev    int64
	id     string
	writer string // WrittenBy marker of the last app write
}

func marker(device string, outboxID int64) string { return fmt.Sprintf("%s:%d", device, outboxID) }

func (s *Syncer) pendingItems(ctx context.Context) ([]outboxItem, map[string]bool, error) {
	rows, err := s.DB.QueryContext(ctx, "SELECT id, register, key_id, op, base_rev, force, payload, status FROM outbox ORDER BY id")
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()
	var items []outboxItem
	conflicted := map[string]bool{}
	for rows.Next() {
		var it outboxItem
		var keyID, payload, status string
		if err := rows.Scan(&it.id, &it.register, &keyID, &it.op, &it.baseRev, &it.force, &payload, &status); err != nil {
			return nil, nil, err
		}
		if status == "conflict" {
			conflicted[keyID] = true
			continue
		}
		reg := registerByName(it.register)
		if reg == nil {
			return nil, nil, fmt.Errorf("outbox item %d: unknown register %q", it.id, it.register)
		}
		if it.item, err = reg.decode([]byte(payload)); err != nil {
			return nil, nil, err
		}
		it.keyID = keyID
		items = append(items, it)
	}
	return items, conflicted, rows.Err()
}

// tabState is what push knows about one register's tab once it holds the lock.
type tabState struct {
	tabLayout
	index   map[string]sheetRow // by KeyID
	marks   map[string]sheetRow // by WrittenBy marker
	ids     *idAllocator
	lastRow int
}

func (s *Syncer) push(ctx context.Context, c sheets.Client, st store.Settings, ls []tabLayout) (PushResult, error) {
	var res PushResult
	if err := s.pushLists(ctx, c, st); err != nil {
		return res, err
	}
	items, blocked, err := s.pendingItems(ctx)
	if err != nil || len(items) == 0 {
		if err == nil {
			res.Logs, err = s.pushLogs(ctx, c, st)
		}
		return res, err
	}
	device, err := store.DeviceID(ctx, s.DB)
	if err != nil {
		return res, err
	}
	if err := s.lock(ctx, c, device); err != nil {
		return res, err
	}
	defer s.unlock(context.WithoutCancel(ctx), c, device)

	// Re-read the sheet now that we hold the lock: row positions, revs and IDs.
	var ranges []string
	for _, l := range ls {
		rc := l.reg.colRev
		ranges = append(ranges,
			rng(l.tab, fmt.Sprintf("A%d:%s", l.first, sheets.ColName(l.reg.dateCol))),
			rng(l.tab, fmt.Sprintf("%s%d:%s", sheets.ColName(rc), l.first, sheets.ColName(rc+2))))
	}
	v, err := c.BatchGet(ctx, ranges)
	if err != nil {
		return res, err
	}
	tabs := map[string]*tabState{}
	for i, l := range ls {
		head, meta := v[2*i], v[2*i+1]
		if err := keysOK(l, head); err != nil {
			return res, err
		}
		ts := &tabState{tabLayout: l, index: map[string]sheetRow{}, marks: map[string]sheetRow{}, ids: newIDAllocator(), lastRow: l.first - 1}
		for j, row := range head {
			k := str(cell(row, 0))
			date, _ := parseDate(cell(row, l.reg.dateCol))
			ts.ids.see(str(cell(row, 1)), date)
			// The last used row, by the typed columns only: the KeyID formula may fill A
			// further down than the data goes.
			for c := 1; c < len(row); c++ {
				if str(row[c]) != "" {
					ts.lastRow = l.first + j
					break
				}
			}
			if k == "" {
				continue
			}
			var m []any
			if j < len(meta) {
				m = meta[j]
			}
			sr := sheetRow{row: l.first + j, key: k, rev: num(cell(m, 0)), id: str(cell(row, 1)), writer: str(cell(m, 2))}
			if _, dup := ts.index[k]; !dup {
				ts.index[k] = sr
			}
			if sr.writer != "" {
				ts.marks[sr.writer] = sr
			}
		}
		if n := l.first - 1 + len(meta); n > ts.lastRow {
			ts.lastRow = n // a row the app wrote whose data was cleared: don't reuse it
		}
		tabs[l.reg.name] = ts
	}

	type localFix struct {
		table, keyID, id string
		rev              int64
		setRev           bool
	}
	var data []sheets.Range
	var done []int64
	var fixes []localFix
	type conflict struct {
		id  int64
		msg string
	}
	var conflicts []conflict

	// New rows: once written, column A is read back to learn the KeyID the sheet gave them.
	type added struct {
		ts    *tabState
		row   int
		keyID string
	}
	var adds []added
	type rekey struct{ table, from, to string }
	var rekeys []rekey

	// write never touches column A: the sheet fills KeyID from its own formula, and a
	// value typed there blocks that formula for every row (#REF!).
	write := func(ts *tabState, row int, it item, mark string) {
		vals := append([]any(nil), it.values[1:]...)
		vals[0] = sheets.Text(it.id)
		rc := ts.reg.colRev
		meta := append([]any{it.rev, sheets.Text(it.deletedAt), sheets.Text(mark)}, it.extra...)
		for len(meta) < 3+len(ts.reg.extra) {
			meta = append(meta, "") // an outbox item queued before the column existed
		}
		data = append(data,
			sheets.Range{A1: rng(ts.tab, fmt.Sprintf("B%d:%s%d", row, sheets.ColName(ts.reg.lastCol), row)), Values: [][]any{vals}},
			sheets.Range{A1: rng(ts.tab, fmt.Sprintf("%s%d:%s%d", sheets.ColName(rc), row, sheets.ColName(ts.reg.lastAppCol()), row)),
				Values: [][]any{meta}})
		ts.index[it.keyID] = sheetRow{row: row, rev: it.rev, id: it.id, writer: mark}
	}

	// IDs already in each tab, so a typed or corrected ID never doubles one there.
	taken := map[*tabState]map[string]bool{}
	for _, ts := range tabs {
		m := map[string]bool{}
		for _, e := range ts.index {
			if e.id != "" {
				m[e.id] = true
			}
		}
		taken[ts] = m
	}
	// Copied records keep their IDs: reserve them before a new record is given one.
	for _, it := range items {
		if ts := tabs[it.register]; ts != nil && it.op == "create" && it.item.id != "" {
			ts.ids.see(it.item.id, it.item.acceptDate)
		}
	}
	for _, it := range items {
		ts := tabs[it.register]
		if ts == nil || blocked[it.keyID] {
			// Its tab isn't synced (blank in Settings), or an earlier change to this
			// record is waiting on the user. Either way it stays queued.
			continue
		}
		table := ts.reg.table
		mark := marker(device, it.id)
		ent, exists := ts.index[it.keyID]
		if m, ok := ts.marks[mark]; ok && !exists {
			// A previous push wrote this row, then stopped before clearing the outbox; the
			// sheet has since given it its own KeyID.
			ent, exists = m, true
			if m.key != it.keyID {
				rekeys = append(rekeys, rekey{table, it.keyID, m.key})
			}
		}
		switch {
		case exists && (ent.writer == mark || (it.op == "create" && !it.force)):
			// Already in the sheet: a previous push wrote it but stopped before clearing the
			// outbox. (A create's KeyID is generated here, so only this device can have written it.)
			fixes = append(fixes, localFix{table: table, keyID: it.keyID, id: ent.id})
		case !exists && (it.op == "create" || (it.force && it.op != "delete")):
			r := it.item
			if r.id != "" && taken[ts][r.id] {
				r.id = "" // the sheet already has this เลขที่: take the next free one instead
			}
			if r.id == "" {
				r.id = ts.ids.next(r.acceptDate)
			}
			taken[ts][r.id] = true
			ts.lastRow++
			write(ts, ts.lastRow, r, mark)
			adds = append(adds, added{ts, ts.lastRow, r.keyID})
			fixes = append(fixes, localFix{table: table, keyID: r.keyID, id: r.id})
		case !exists && it.force:
			// forced delete of a row someone already removed: nothing left to do
		case !exists:
			conflicts = append(conflicts, conflict{it.id, "this record was removed from the sheet by someone else"})
			blocked[it.keyID] = true
			continue
		case it.force:
			r := it.item
			r.id, r.rev = ent.id, max(ent.rev, r.rev)+1
			write(ts, ent.row, r, mark)
			fixes = append(fixes, localFix{table: table, keyID: it.keyID, rev: r.rev, setRev: true})
		case ent.rev != it.baseRev:
			conflicts = append(conflicts, conflict{it.id, fmt.Sprintf(
				"someone else changed this record in the sheet (sheet rev %d, this edit was based on rev %d)", ent.rev, it.baseRev)})
			blocked[it.keyID] = true
			continue
		default:
			r := it.item
			// A เลขที่ corrected here goes to the sheet (its KeyID formula follows; the next
			// pull picks the row up under the new KeyID). Never onto an ID the sheet already has.
			if r.id == "" || r.id == ent.id || taken[ts][r.id] {
				r.id = ent.id
			} else {
				delete(taken[ts], ent.id)
				taken[ts][r.id] = true
			}
			write(ts, ent.row, r, mark)
		}
		done = append(done, it.id)
	}

	if len(adds) > 0 { // new rows can go past the tab's last row
		var grow []sheets.Range
		for _, a := range adds {
			grow = append(grow, sheets.Range{A1: rng(a.ts.tab, fmt.Sprintf("A%d", a.row)),
				Values: [][]any{make([]any, a.ts.reg.lastAppCol()+1)}})
		}
		if err := growFor(ctx, c, grow); err != nil {
			return res, err
		}
	}
	if len(data) > 0 {
		if err := c.BatchUpdate(ctx, data); err != nil {
			return res, err
		}
	}
	if len(adds) > 0 {
		var ranges []string
		for _, a := range adds {
			ranges = append(ranges, rng(a.ts.tab, fmt.Sprintf("A%d", a.row)))
		}
		got, err := c.BatchGet(ctx, ranges)
		if err != nil {
			return res, err
		}
		var own []sheets.Range
		for i, a := range adds {
			var k string
			if len(got[i]) > 0 {
				k = str(cell(got[i][0], 0))
			}
			switch {
			case strings.HasPrefix(k, "#"):
				return res, fmt.Errorf("%w: tab %q cell A%d shows %s after writing it", ErrKeyColumn, a.ts.tab, a.row, k)
			case k == "":
				// No formula in this tab's column A: the app's own KeyID goes there.
				own = append(own, sheets.Range{A1: rng(a.ts.tab, fmt.Sprintf("A%d", a.row)), Values: [][]any{{sheets.Text(a.keyID)}}})
			case k != a.keyID:
				rekeys = append(rekeys, rekey{a.ts.reg.table, a.keyID, k})
			}
		}
		if len(own) > 0 {
			if err := c.BatchUpdate(ctx, own); err != nil {
				return res, err
			}
		}
	}

	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return res, err
	}
	defer tx.Rollback()
	for _, id := range done {
		if _, err := tx.ExecContext(ctx, "DELETE FROM outbox WHERE id = ?", id); err != nil {
			return res, err
		}
	}
	for _, f := range fixes {
		if f.id != "" {
			if _, err := tx.ExecContext(ctx, "UPDATE "+f.table+" SET id = ? WHERE key_id = ? AND id = ''", f.id, f.keyID); err != nil {
				return res, err
			}
		}
		if f.setRev {
			if _, err := tx.ExecContext(ctx, "UPDATE "+f.table+" SET rev = ? WHERE key_id = ?", f.rev, f.keyID); err != nil {
				return res, err
			}
		}
	}
	for _, cf := range conflicts {
		if _, err := tx.ExecContext(ctx, "UPDATE outbox SET status = 'conflict', error = ? WHERE id = ?", cf.msg, cf.id); err != nil {
			return res, err
		}
	}
	// The record now goes by the KeyID the sheet gave it, here and in its history.
	for _, rk := range rekeys {
		// A pull may already hold the row under its new KeyID; ours replaces that copy.
		if _, err := tx.ExecContext(ctx, "DELETE FROM "+rk.table+" WHERE key_id = ?", rk.to); err != nil {
			return res, err
		}
		for _, q := range []string{
			"UPDATE " + rk.table + " SET key_id = ? WHERE key_id = ?",
			"UPDATE change_log SET key_id = ? WHERE key_id = ?",
			"UPDATE outbox SET key_id = ? WHERE key_id = ?",
		} {
			if _, err := tx.ExecContext(ctx, q, rk.to, rk.from); err != nil {
				return res, err
			}
		}
	}
	if err := tx.Commit(); err != nil {
		return res, err
	}
	res.Pushed, res.Conflicts = len(done), len(conflicts)
	res.Logs, err = s.pushLogs(ctx, c, st)
	return res, err
}

// pushLists writes the lists edited in Settings (types, sub-types, officers) into their
// columns of the `database` tab (found by the header in row 1; a missing column is added
// after the last one). Officers also rewrite OfficerHidden, which is flagged row by row.
func (s *Syncer) pushLists(ctx context.Context, c sheets.Client, st store.Settings) error {
	edited, err := store.EditedLists(ctx, s.DB)
	if err != nil {
		return err
	}
	carry, err := store.CarryLists(ctx, s.DB)
	if err != nil || len(edited) == 0 && carry == nil {
		return err
	}
	v, err := c.BatchGet(ctx, []string{rng(st.DatabaseTab, "A1:Z")})
	if err != nil {
		return err
	}
	rows := v[0]
	var head []any
	if len(rows) > 0 {
		head = rows[0]
	}
	var data []sheets.Range
	next := len(head)
	find := func(name string) int {
		for i, h := range head {
			if str(h) == name {
				return i
			}
		}
		return -1
	}
	// column overwrites the whole old list under header, blanking cells past the new end.
	column := func(header string, vals []any) {
		col := find(header)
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
	empty := func(name string) bool {
		col := find(name)
		for r := 1; col >= 0 && r < len(rows); r++ {
			if str(cell(rows[r], col)) != "" {
				return false
			}
		}
		return true
	}
	lists := map[string][]store.Lookup{}
	for kind, list := range carry {
		if len(list) > 0 && empty(kind) {
			lists[kind] = list
		}
	}
	for kind, list := range edited {
		lists[kind] = list
	}
	for _, kind := range store.CarryKinds {
		list, ok := lists[kind]
		if !ok {
			continue
		}
		names := make([]any, len(list))
		flags := make([]any, len(list))
		anyHidden := false
		for i, l := range list {
			names[i] = sheets.Text(l.Value)
			flags[i] = ""
			if l.Hidden {
				flags[i], anyHidden = true, true
			}
		}
		column(kind, names)
		if kind == "Officer" && (anyHidden || find("OfficerHidden") >= 0) {
			column("OfficerHidden", flags)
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
	for kind := range edited {
		if err := store.ListPushed(ctx, s.DB, kind); err != nil {
			return err
		}
	}
	if carry != nil {
		return store.ListsCarried(ctx, s.DB)
	}
	return nil
}

// pushLogs appends change-log entries whose record changes have all reached the sheet.
func (s *Syncer) pushLogs(ctx context.Context, c sheets.Client, st store.Settings) (int, error) {
	device, err := store.DeviceID(ctx, s.DB)
	if err != nil {
		return 0, err
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT uid, at, key_id, action, officer, reason FROM change_log
		WHERE synced = 0 AND key_id NOT IN (SELECT key_id FROM outbox) ORDER BY id`)
	if err != nil {
		return 0, err
	}
	var vals [][]any
	var uids []string
	for rows.Next() {
		var uid, at, key, action, officer, reason string
		if err := rows.Scan(&uid, &at, &key, &action, &officer, &reason); err != nil {
			rows.Close()
			return 0, err
		}
		t := sheets.Text
		vals = append(vals, []any{t(at), t(key), t(action), t(officer), t(reason), t(device), t(uid)})
		uids = append(uids, uid)
	}
	rows.Close()
	if err := rows.Err(); err != nil || len(vals) == 0 {
		return 0, err
	}
	if err := c.Append(ctx, rng(st.LogTab, "A1:G"), vals); err != nil {
		return 0, err
	}
	for _, uid := range uids {
		if _, err := s.DB.ExecContext(ctx, "UPDATE change_log SET synced = 1 WHERE uid = ?", uid); err != nil {
			return 0, err
		}
	}
	return len(vals), nil
}

// ---- sheet lock -----------------------------------------------------------------

// lock claims the sheet's write lock: write our device id with an expiry, wait, read it
// back. Sheets has no compare-and-swap, so the wait-and-reread is what catches two
// devices claiming at the same moment; revs still catch anything that slips through.
func (s *Syncer) lock(ctx context.Context, c sheets.Client, device string) error {
	cellRange := rng(lockTab, "A2:B2")
	for attempt := 0; attempt < 3; attempt++ {
		v, err := c.BatchGet(ctx, []string{cellRange})
		if err != nil {
			return err
		}
		owner, exp := "", int64(0)
		if len(v[0]) > 0 {
			owner, exp = str(cell(v[0][0], 0)), num(cell(v[0][0], 1))
		}
		now := s.Now()
		if owner == "" || owner == device || exp < now.UnixMilli() {
			if err := c.BatchUpdate(ctx, []sheets.Range{{A1: cellRange,
				Values: [][]any{{sheets.Text(device), now.Add(lockTTL).UnixMilli()}}}}); err != nil {
				return err
			}
			sleep(ctx, s.LockWait)
			v, err := c.BatchGet(ctx, []string{cellRange})
			if err != nil {
				return err
			}
			if len(v[0]) > 0 && str(cell(v[0][0], 0)) == device {
				return nil
			}
		}
		sleep(ctx, s.LockWait*2)
	}
	return ErrBusy
}

func (s *Syncer) unlock(ctx context.Context, c sheets.Client, device string) {
	cellRange := rng(lockTab, "A2:B2")
	v, err := c.BatchGet(ctx, []string{cellRange})
	if err == nil && len(v[0]) > 0 && str(cell(v[0][0], 0)) == device {
		err = c.BatchUpdate(ctx, []sheets.Range{{A1: cellRange, Values: [][]any{{"", ""}}}})
	}
	if err != nil {
		log.Printf("release sheet lock: %v", err) // it expires after lockTTL anyway
	}
}

func sleep(ctx context.Context, d time.Duration) {
	if d <= 0 {
		return
	}
	select {
	case <-time.After(d):
	case <-ctx.Done():
	}
}

// ---- conflicts & status ---------------------------------------------------------

type Conflict struct {
	OutboxID int64           `json:"outboxId"`
	Register string          `json:"register"`
	KeyID    string          `json:"keyId"`
	Op       string          `json:"op"`
	Error    string          `json:"error"`
	Record   json.RawMessage `json:"record"` // the local version (a Record or a Doc)
}

type Status struct {
	Configured  bool       `json:"configured"`
	Connection  string     `json:"connection"`
	ClientEmail string     `json:"clientEmail"`
	HasToken    bool       `json:"hasToken"` // an Apps Script token is stored
	Pending     int        `json:"pending"`
	Conflicts   []Conflict `json:"conflicts"`
	LastPull    string     `json:"lastPull"`
	LastSync    string     `json:"lastSync"`
	LastError   string     `json:"lastError"`
	Running     bool       `json:"running"`
}

func (s *Syncer) Status(ctx context.Context) (Status, error) {
	st := Status{Conflicts: []Conflict{}}
	set, err := store.GetSettings(ctx, s.DB)
	if err != nil {
		return st, err
	}
	if st.Configured, err = s.configured(ctx, set); err != nil {
		return st, err
	}
	st.Connection = set.Connection
	tok, _ := store.GetSecret(ctx, s.DB, "script_token")
	st.HasToken = tok != ""
	st.ClientEmail, _ = s.ClientEmail(ctx)
	st.LastPull, _ = store.GetState(ctx, s.DB, "last_pull")
	st.LastSync, _ = store.GetState(ctx, s.DB, "last_sync")
	st.LastError, _ = store.GetState(ctx, s.DB, "last_error")
	if s.run.TryLock() {
		s.run.Unlock()
	} else {
		st.Running = true
	}
	if err := s.DB.QueryRowContext(ctx, "SELECT COUNT(*) FROM outbox WHERE status = 'pending'").Scan(&st.Pending); err != nil {
		return st, err
	}
	rows, err := s.DB.QueryContext(ctx, "SELECT id, register, key_id, op, COALESCE(error, ''), payload FROM outbox WHERE status = 'conflict' ORDER BY id")
	if err != nil {
		return st, err
	}
	defer rows.Close()
	for rows.Next() {
		var cf Conflict
		var payload string
		if err := rows.Scan(&cf.OutboxID, &cf.Register, &cf.KeyID, &cf.Op, &cf.Error, &payload); err != nil {
			return st, err
		}
		cf.Record = json.RawMessage(payload)
		st.Conflicts = append(st.Conflicts, cf)
	}
	return st, rows.Err()
}

// Resolve settles a conflict. keep="sheet" drops this device's unpushed changes to the
// record (the next pull restores the sheet's version); keep="mine" re-queues the current
// local version to overwrite the sheet on the next push.
func (s *Syncer) Resolve(ctx context.Context, outboxID int64, keep string) error {
	if keep != "sheet" && keep != "mine" {
		return fmt.Errorf("%w: keep must be \"sheet\" or \"mine\"", store.ErrInvalid)
	}
	var keyID, regName string
	if err := s.DB.QueryRowContext(ctx, "SELECT key_id, register FROM outbox WHERE id = ? AND status = 'conflict'", outboxID).
		Scan(&keyID, &regName); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return store.ErrNotFound
		}
		return err
	}
	reg := registerByName(regName)
	if reg == nil {
		return fmt.Errorf("outbox item %d: unknown register %q", outboxID, regName)
	}
	cur, rev, deleted, err := reg.current(ctx, s.DB, keyID)
	if err != nil {
		return err
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(ctx, "DELETE FROM outbox WHERE key_id = ?", keyID); err != nil {
		return err
	}
	if keep == "sheet" {
		// These changes never reached the shared sheet, so they leave no shared audit trail.
		if _, err := tx.ExecContext(ctx, "DELETE FROM change_log WHERE key_id = ? AND synced = 0", keyID); err != nil {
			return err
		}
	} else {
		op := "update"
		if deleted {
			op = "delete"
		}
		payload, err := json.Marshal(cur)
		if err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO outbox (register, key_id, op, base_rev, payload, queued, force)
			VALUES (?, ?, ?, ?, ?, ?, 1)`, regName, keyID, op, rev, string(payload), s.Now().UTC().Format(time.RFC3339)); err != nil {
			return err
		}
	}
	return tx.Commit()
}

// retryEvery is how often Loop retries a push that failed (offline, sheet locked).
const retryEvery = 30 * time.Second

// Loop keeps this device and the sheet in step until ctx ends. It syncs (push, then pull):
//   - at start, if PullOnStart;
//   - right after a local write (Kick);
//   - every PullMinutes, to bring in other devices' changes;
//   - every retryEvery while local changes are still waiting to be pushed.
//
// Failures are recorded in the status and retried.
func (s *Syncer) Loop(ctx context.Context) {
	var lastPull, lastTry time.Time
	first := true
	tick := time.NewTicker(5 * time.Second)
	defer tick.Stop()
	for {
		kicked := false
		if !first {
			select {
			case <-ctx.Done():
				return
			case <-tick.C:
			case <-s.kick:
				kicked = true
				sleep(ctx, s.KickDelay)
				select { // a write during the delay rides along
				case <-s.kick:
				default:
				}
			}
		}
		st, err := store.GetSettings(ctx, s.DB)
		if err != nil {
			log.Printf("sync loop: %v", err)
			first = false
			continue
		}
		now := s.Now()
		if first {
			lastPull = now
		}
		var pending int
		_ = s.DB.QueryRowContext(ctx, "SELECT COUNT(*) FROM outbox WHERE status = 'pending'").Scan(&pending)
		pullDue := st.PullMinutes > 0 && now.Sub(lastPull) >= time.Duration(st.PullMinutes)*time.Minute
		retry := pending > 0 && now.Sub(lastTry) >= retryEvery
		if (first && st.PullOnStart) || kicked || pullDue || retry {
			lastTry, lastPull = now, now
			_, _, err := s.Sync(ctx)
			switch {
			case errors.Is(err, ErrRunning):
				lastTry = time.Time{} // a manual sync is running; try again on the next tick
			case err != nil && !errors.Is(err, ErrNotConfigured):
				log.Printf("sync: %v", err)
			}
		}
		first = false
	}
}

// growFor makes every tab that data writes to big enough for it (EnsureGrid, once per tab):
// Sheets rejects a write past a tab's grid, and a new copy of the template may have only
// the columns its own formulas use, or 1000 rows.
func growFor(ctx context.Context, c sheets.Client, data []sheets.Range) error {
	need := map[string][2]int{}
	var order []string
	for _, d := range data {
		tab, c1, r1, _, _, err := sheets.ParseA1(d.A1)
		if err != nil {
			return err
		}
		n, ok := need[tab]
		if !ok {
			order = append(order, tab)
		}
		for i, row := range d.Values {
			n[0] = max(n[0], r1+i+1)
			n[1] = max(n[1], c1+len(row))
		}
		need[tab] = n
	}
	for _, tab := range order {
		if err := c.EnsureGrid(ctx, tab, need[tab][0], need[tab][1]); err != nil {
			return err
		}
	}
	return nil
}
