package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"strings"

	"github.com/google/uuid"
)

// TypeStyle is the local colour/icon for a problem type (icons match the prototype's TypeIcon set).
type TypeStyle struct {
	Color string `json:"color"`
	Icon  string `json:"icon"`
	// Parent was a sub-type's problem type; since migration 8 it lives in the lookups (SubTypeOf).
	Parent string `json:"parent,omitempty"`
}

// Settings are per-device. SheetURL must be the same on every device that shares records.
type Settings struct {
	// Connection is how the app reaches the sheet: "script" (the Apps Script web app in
	// appscript/, at ScriptURL) or "service" (a service-account key and SheetURL).
	Connection  string               `json:"connection"`
	ScriptURL   string               `json:"scriptUrl"`
	SheetURL    string               `json:"sheetUrl"`
	RecordTab   string               `json:"recordTab"`
	ReportTab   string               `json:"reportTab"`   // "" = don't sync this register
	ExtraDocTab string               `json:"extraDocTab"` // "" = don't sync this register
	LogTab      string               `json:"logTab"`
	DatabaseTab string               `json:"databaseTab"`
	PullMinutes int                  `json:"pullMinutes"` // 0 = only when the user presses Pull
	PullOnStart bool                 `json:"pullOnStart"`
	TypeStyles  map[string]TypeStyle `json:"typeStyles"`
	// SubTypeStyles are the same for sub-types (kept apart: a sub-type may share a type's name).
	SubTypeStyles map[string]TypeStyle `json:"subTypeStyles"`
	// InactiveOfficers are switched off on this device: left out of the officer pickers
	// (records that name them still show and keep the name).
	InactiveOfficers []string `json:"inactiveOfficers"`
}

const (
	ConnService = "service"
	ConnScript  = "script"
)

func DefaultSettings() Settings {
	return Settings{Connection: ConnService, RecordTab: "record", ReportTab: "report", ExtraDocTab: "extra-doc",
		LogTab: "log", DatabaseTab: "database", PullMinutes: 1, PullOnStart: true, TypeStyles: map[string]TypeStyle{},
		SubTypeStyles: map[string]TypeStyle{}, InactiveOfficers: []string{}}
}

var scriptURLRe = regexp.MustCompile(`^https://script\.google\.com/macros/s/[A-Za-z0-9_-]+/exec$`)

// DocTab is the tab of a letter register ("" when it isn't synced).
func (s Settings) DocTab(register string) string {
	if register == RegReport {
		return s.ReportTab
	}
	return s.ExtraDocTab
}

var sheetIDRe = regexp.MustCompile(`/spreadsheets/d/([A-Za-z0-9_-]{20,})`)

// SheetID extracts the spreadsheet id from a docs.google.com URL (or accepts a bare id).
func (s Settings) SheetID() (string, error) {
	u := strings.TrimSpace(s.SheetURL)
	if m := sheetIDRe.FindStringSubmatch(u); m != nil {
		return m[1], nil
	}
	if regexp.MustCompile(`^[A-Za-z0-9_-]{20,}$`).MatchString(u) {
		return u, nil
	}
	return "", fmt.Errorf("%w: not a Google Sheets address", ErrInvalid)
}

func getKV(ctx context.Context, db *sql.DB, table, k string) (string, error) {
	var v string
	err := db.QueryRowContext(ctx, "SELECT v FROM "+table+" WHERE k = ?", k).Scan(&v)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	return v, err
}

func setKV(ctx context.Context, db *sql.DB, table, k, v string) error {
	_, err := db.ExecContext(ctx, "INSERT INTO "+table+" (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v", k, v)
	return err
}

func GetSettings(ctx context.Context, db *sql.DB) (Settings, error) {
	s := DefaultSettings()
	raw, err := getKV(ctx, db, "settings", "app")
	if err != nil || raw == "" {
		return s, err
	}
	if err := json.Unmarshal([]byte(raw), &s); err != nil {
		return s, err
	}
	if s.TypeStyles == nil {
		s.TypeStyles = map[string]TypeStyle{}
	}
	if s.SubTypeStyles == nil {
		s.SubTypeStyles = map[string]TypeStyle{}
	}
	if s.InactiveOfficers == nil {
		s.InactiveOfficers = []string{}
	}
	return s, nil
}

func PutSettings(ctx context.Context, db *sql.DB, s Settings) (Settings, error) {
	s, err := NormalizeSettings(s)
	if err != nil {
		return s, err
	}
	return s, saveSettings(ctx, db, s)
}

// SheetKey names the spreadsheet these settings sync with: its id, else the web-app
// address ("" when not connected). Two settings with different keys are different sheets.
func (s Settings) SheetKey() string {
	if id, err := s.SheetID(); err == nil {
		return id
	}
	return strings.TrimSpace(s.ScriptURL)
}

func saveSettings(ctx context.Context, db interface {
	ExecContext(context.Context, string, ...any) (sql.Result, error)
}, s Settings) error {
	b, err := json.Marshal(s)
	if err != nil {
		return err
	}
	_, err = db.ExecContext(ctx, "INSERT INTO settings (k, v) VALUES ('app', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v", string(b))
	return err
}

// NormalizeSettings trims and checks settings and fills in the defaults.
func NormalizeSettings(s Settings) (Settings, error) {
	s.SheetURL = strings.TrimSpace(s.SheetURL)
	s.ScriptURL = strings.TrimSpace(s.ScriptURL)
	for _, f := range []*string{&s.RecordTab, &s.ReportTab, &s.ExtraDocTab, &s.LogTab, &s.DatabaseTab} {
		*f = strings.TrimSpace(*f)
	}
	d := DefaultSettings()
	switch s.Connection {
	case "":
		s.Connection = d.Connection
	case ConnService, ConnScript:
	default:
		return s, fmt.Errorf("%w: connection must be %q or %q", ErrInvalid, ConnService, ConnScript)
	}
	if s.ScriptURL != "" && !scriptURLRe.MatchString(s.ScriptURL) {
		return s, fmt.Errorf("%w: the web app address must look like https://script.google.com/macros/s/…/exec", ErrInvalid)
	}
	if s.RecordTab == "" {
		s.RecordTab = d.RecordTab
	}
	if s.LogTab == "" {
		s.LogTab = d.LogTab
	}
	if s.DatabaseTab == "" {
		s.DatabaseTab = d.DatabaseTab
	}
	if s.SheetURL != "" {
		if _, err := s.SheetID(); err != nil {
			return s, err
		}
	}
	if s.PullMinutes < 0 {
		return s, fmt.Errorf("%w: pullMinutes must be 0 or more", ErrInvalid)
	}
	if s.TypeStyles == nil {
		s.TypeStyles = map[string]TypeStyle{}
	}
	if s.SubTypeStyles == nil {
		s.SubTypeStyles = map[string]TypeStyle{}
	}
	if s.InactiveOfficers == nil {
		s.InactiveOfficers = []string{}
	}
	return s, nil
}

// DeviceID identifies this install in the sheet lock and log; created on first use.
func DeviceID(ctx context.Context, db *sql.DB) (string, error) {
	id, err := getKV(ctx, db, "settings", "device_id")
	if err != nil || id != "" {
		return id, err
	}
	id = uuid.NewString()
	return id, setKV(ctx, db, "settings", "device_id", id)
}

// Secret blobs (already encrypted by the caller) live in the settings table.
func GetSecret(ctx context.Context, db *sql.DB, k string) (string, error) {
	return getKV(ctx, db, "settings", "secret:"+k)
}

func PutSecret(ctx context.Context, db *sql.DB, k, v string) error {
	return setKV(ctx, db, "settings", "secret:"+k, v)
}

func GetState(ctx context.Context, db *sql.DB, k string) (string, error) {
	return getKV(ctx, db, "sync_state", k)
}

func SetState(ctx context.Context, db *sql.DB, k, v string) error {
	return setKV(ctx, db, "sync_state", k, v)
}
