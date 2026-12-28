package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"time"

	"github.com/google/uuid"
)

var (
	ErrNotFound = errors.New("record not found")
	// ErrConflict means the caller edited a stale copy (its rev no longer matches).
	ErrConflict = errors.New("record changed since it was loaded")
	ErrInvalid  = errors.New("invalid input")
)

// Record mirrors the sheet's `record` tab, columns A–R (KeyID is the unique key; ID may repeat).
type Record struct {
	KeyID       string `json:"keyId"`
	ID          string `json:"id"` // empty until the sheet allocates one at push time
	Key         string `json:"key"`
	AcceptDate  string `json:"acceptDate"`  // YYYY-MM-DD
	ReceiveDate string `json:"receiveDate"` // YYYY-MM-DD
	Channel     string `json:"channel"`
	Reporter    string `json:"reporter"`
	Address     string `json:"address"`
	Contact     string `json:"contact"`
	Description string `json:"description"`
	District    string `json:"district"`
	Type        string `json:"type"`
	SubType     string `json:"subType"`
	SubDistrict string `json:"subDistrict"` // ตำบล (column AG)
	Province    string `json:"province"`    // จังหวัด (column AH); blank = the home province
	Respondent  string `json:"respondent"`  // ผู้ถูกร้อง (column AI)
	State       string `json:"state"`
	Officer     string `json:"officer"`
	Remark      string `json:"remark"`
	Pin         string `json:"pin"`
	Topic       string `json:"topic"` // short headline (column R)
	Rev         int64  `json:"rev"`
	UpdatedAt   string `json:"updatedAt"`
	DeletedAt   string `json:"deletedAt,omitempty"`
}

// Actor is who deleted an item and why (required on delete; ignored on add and edit).
type Actor struct {
	Officer string `json:"officer"`
	Reason  string `json:"reason"`
}

type LogEntry struct {
	ID      int64  `json:"id"`
	KeyID   string `json:"keyId"`
	Action  string `json:"action"`
	Officer string `json:"officer"`
	Reason  string `json:"reason"`
	At      string `json:"at"`
}

// ListQuery filters the record list. Zero values mean "no filter".
type ListQuery struct {
	Year           string // 4-digit year of AcceptDate
	From, To       string // inclusive AcceptDate range, YYYY-MM-DD
	Search         string
	Sort           string // one of sortColumns' keys
	Desc           bool
	IncludeDeleted bool
}

var sortColumns = map[string]string{
	"id":         "id",
	"acceptDate": "accept_date",
	"topic":      "topic",
	"reporter":   "reporter",
	"district":   "district",
	"type":       "type",
	"state":      "state",
	"officer":    "officer",
}

const recordCols = `key_id, id, key, accept_date, receive_date, channel, reporter, address, contact,
  description, district, type, sub_type, state, officer, remark, pin, topic, rev, updated_at, deleted_at, sub_district, province, respondent`

type scanner interface{ Scan(...any) error }

func scanRecord(s scanner) (Record, error) {
	var r Record
	var key, recv, ch, addr, contact, dist, typ, sub, state, off, remark, pin, topic, upd, del, subd, prov, resp sql.NullString
	err := s.Scan(&r.KeyID, &r.ID, &key, &r.AcceptDate, &recv, &ch, &r.Reporter, &addr, &contact,
		&r.Description, &dist, &typ, &sub, &state, &off, &remark, &pin, &topic, &r.Rev, &upd, &del, &subd, &prov, &resp)
	r.SubDistrict, r.Province, r.Respondent = subd.String, prov.String, resp.String
	r.Key, r.ReceiveDate, r.Channel, r.Address, r.Contact = key.String, recv.String, ch.String, addr.String, contact.String
	r.District, r.Type, r.SubType, r.State, r.Officer = dist.String, typ.String, sub.String, state.String, off.String
	r.Remark, r.Pin, r.Topic, r.UpdatedAt, r.DeletedAt = remark.String, pin.String, topic.String, upd.String, del.String
	return r, err
}

func (q ListQuery) where() (string, []any) {
	var conds []string
	var args []any
	if !q.IncludeDeleted {
		conds = append(conds, "deleted_at IS NULL")
	}
	if q.Year != "" {
		conds = append(conds, "substr(accept_date, 1, 4) = ?")
		args = append(args, q.Year)
	}
	if q.From != "" {
		conds = append(conds, "accept_date >= ?")
		args = append(args, q.From)
	}
	if q.To != "" {
		conds = append(conds, "accept_date <= ?")
		args = append(args, q.To)
	}
	if s := strings.TrimSpace(q.Search); s != "" {
		like := "%" + strings.NewReplacer(`\`, `\\`, "%", `\%`, "_", `\_`).Replace(s) + "%"
		var ors []string
		for _, c := range []string{"id", "topic", "reporter", "description", "district", "sub_district", "province", "respondent", "type", "sub_type", "officer", "contact", "address"} {
			ors = append(ors, c+` LIKE ? ESCAPE '\'`)
			args = append(args, like)
		}
		conds = append(conds, "("+strings.Join(ors, " OR ")+")")
	}
	if len(conds) == 0 {
		return "", nil
	}
	return " WHERE " + strings.Join(conds, " AND "), args
}

// orderBy sorts by col, then breaks ties by the ID in the same direction, so several items
// on one day list as 974, 973, … in a descending list. IDs look like 0974/2569: the year
// after the slash, then the number. Items still waiting for an ID count as the newest.
func orderBy(col string, desc bool) string {
	dir := "ASC"
	if desc {
		dir = "DESC"
	}
	idYear := "CASE WHEN instr(id, '/') > 0 THEN CAST(substr(id, instr(id, '/') + 1) AS INTEGER) ELSE 0 END"
	byID := "(id = '') " + dir + ", " + idYear + " " + dir + ", CAST(id AS INTEGER) " + dir + ", id " + dir
	if col == "id" {
		return " ORDER BY " + byID + ", key_id"
	}
	return " ORDER BY " + col + " " + dir + ", " + byID + ", key_id"
}

func ListRecords(ctx context.Context, db *sql.DB, q ListQuery) ([]Record, error) {
	where, args := q.where()
	col, ok := sortColumns[q.Sort]
	if !ok {
		col = "accept_date"
	}
	rows, err := db.QueryContext(ctx,
		"SELECT "+recordCols+" FROM records"+where+orderBy(col, q.Desc), args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Record{}
	for rows.Next() {
		r, err := scanRecord(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

type YearCount struct {
	Year  string `json:"year"`
	Count int    `json:"count"`
}

// Years lists accept-years with live record counts, newest first (for the year chips).
func Years(ctx context.Context, db *sql.DB) ([]YearCount, error) {
	rows, err := db.QueryContext(ctx, `SELECT substr(accept_date, 1, 4) AS y, COUNT(*) FROM records
		WHERE deleted_at IS NULL AND accept_date GLOB '[0-9][0-9][0-9][0-9]-*' GROUP BY y ORDER BY y DESC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []YearCount{}
	for rows.Next() {
		var y YearCount
		if err := rows.Scan(&y.Year, &y.Count); err != nil {
			return nil, err
		}
		out = append(out, y)
	}
	return out, rows.Err()
}

func GetRecord(ctx context.Context, db *sql.DB, keyID string) (Record, error) {
	r, err := scanRecord(db.QueryRowContext(ctx, "SELECT "+recordCols+" FROM records WHERE key_id = ?", keyID))
	if errors.Is(err, sql.ErrNoRows) {
		return r, ErrNotFound
	}
	return r, err
}

func History(ctx context.Context, db *sql.DB, keyID string) ([]LogEntry, error) {
	rows, err := db.QueryContext(ctx,
		"SELECT id, key_id, action, officer, reason, at FROM change_log WHERE key_id = ? AND action = 'delete' ORDER BY id DESC", keyID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []LogEntry{}
	for rows.Next() {
		var e LogEntry
		if err := rows.Scan(&e.ID, &e.KeyID, &e.Action, &e.Officer, &e.Reason, &e.At); err != nil {
			return nil, err
		}
		out = append(out, e)
	}
	return out, rows.Err()
}

func validDate(s string) bool {
	_, err := time.Parse("2006-01-02", s)
	return err == nil
}

func (r *Record) normalize() error {
	for _, f := range []*string{&r.AcceptDate, &r.ReceiveDate, &r.Reporter, &r.Description, &r.Channel,
		&r.Address, &r.Contact, &r.District, &r.SubDistrict, &r.Province, &r.Respondent, &r.Type, &r.SubType, &r.State, &r.Officer, &r.Remark, &r.Pin, &r.Topic, &r.Key} {
		*f = strings.TrimSpace(*f)
	}
	// nothing but the date is required: a blank reporter or description is kept as "-"
	for _, f := range []*string{&r.Reporter, &r.Description} {
		if *f == "" {
			*f = "-"
		}
	}
	switch {
	case !validDate(r.AcceptDate):
		return fmt.Errorf("%w: acceptDate must be YYYY-MM-DD", ErrInvalid)
	case r.ReceiveDate != "" && !validDate(r.ReceiveDate):
		return fmt.Errorf("%w: receiveDate must be YYYY-MM-DD", ErrInvalid)
	}
	return nil
}

// checkActor requires the officer and reason of a delete. When officer lookups exist
// (after the first pull), the officer must be one of them.
func checkActor(ctx context.Context, tx *sql.Tx, a *Actor, needReason bool) error {
	a.Officer, a.Reason = strings.TrimSpace(a.Officer), strings.TrimSpace(a.Reason)
	if a.Officer == "" {
		return fmt.Errorf("%w: officer is required", ErrInvalid)
	}
	if needReason && a.Reason == "" {
		return fmt.Errorf("%w: reason is required", ErrInvalid)
	}
	var known, total int
	err := tx.QueryRowContext(ctx,
		"SELECT COUNT(*), COALESCE(SUM(value = ?), 0) FROM lookups WHERE kind = 'Officer'", a.Officer).Scan(&total, &known)
	if err != nil {
		return err
	}
	if total > 0 && known == 0 {
		return fmt.Errorf("%w: unknown officer %q", ErrInvalid, a.Officer)
	}
	return nil
}

func now() string { return time.Now().UTC().Format(time.RFC3339) }

// logAndQueue queues the outbox item in the caller's transaction, so a local change can
// never exist without its pending push. Only deletes get a change-log entry: a delete is
// the one change that takes a record out of view, so who did it and why must be kept.
// Adds and edits stay visible in the record itself (its officer, the sheet's history).
// register is "record", "report" or "extra-doc"; payload is the Record or Doc as written.
func logAndQueue(ctx context.Context, tx *sql.Tx, register, keyID string, payload any, op string, baseRev int64, a Actor, at string) error {
	if op == "delete" {
		if _, err := tx.ExecContext(ctx,
			"INSERT INTO change_log (uid, key_id, action, officer, reason, at) VALUES (?, ?, ?, ?, ?, ?)",
			uuid.NewString(), keyID, op, a.Officer, a.Reason, at); err != nil {
			return err
		}
	}
	b, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	_, err = tx.ExecContext(ctx,
		"INSERT INTO outbox (register, key_id, op, base_rev, payload, queued) VALUES (?, ?, ?, ?, ?, ?)",
		register, keyID, op, baseRev, string(b), at)
	return err
}

func inTx(ctx context.Context, db *sql.DB, fn func(*sql.Tx) error) error {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	if err := fn(tx); err != nil {
		tx.Rollback()
		return err
	}
	return tx.Commit()
}

// idRe is a typed เลขที่: number/BE year, as the sheet writes them (0123/2569).
var idRe = regexp.MustCompile(`^\d{1,6}/\d{4}$`)

// checkID accepts an ID typed by the user: the sheet's format, and not used by another
// live item of the same table here. The push still checks the sheet (syncer.push).
func checkID(ctx context.Context, tx *sql.Tx, table, id, self string) error {
	if !idRe.MatchString(id) {
		return fmt.Errorf("%w: id must look like 0123/2569", ErrInvalid)
	}
	var n int
	if err := tx.QueryRowContext(ctx, "SELECT COUNT(*) FROM "+table+" WHERE id = ? AND key_id <> ? AND deleted_at IS NULL", id, self).Scan(&n); err != nil {
		return err
	}
	if n > 0 {
		return fmt.Errorf("%w: id %s is already used", ErrInvalid, id)
	}
	return nil
}

// CreateRecord stores a new record with a fresh KeyID. Its ID stays empty until the
// sheet push allocates one, so two devices can't claim the same ID offline, unless the
// user typed one: the push keeps it if the sheet doesn't have it yet.
func CreateRecord(ctx context.Context, db *sql.DB, r Record, a Actor) (Record, error) {
	if err := r.normalize(); err != nil {
		return r, err
	}
	r.ID = strings.TrimSpace(r.ID)
	r.KeyID, r.Rev, r.DeletedAt = uuid.NewString(), 0, ""
	r.UpdatedAt = now()
	err := inTx(ctx, db, func(tx *sql.Tx) error {
		if r.ID != "" {
			if err := checkID(ctx, tx, "records", r.ID, r.KeyID); err != nil {
				return err
			}
		}
		if _, err := tx.ExecContext(ctx, "INSERT INTO records ("+recordCols+") VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,NULL,?,?,?)",
			r.KeyID, r.ID, r.Key, r.AcceptDate, r.ReceiveDate, r.Channel, r.Reporter, r.Address, r.Contact,
			r.Description, r.District, r.Type, r.SubType, r.State, r.Officer, r.Remark, r.Pin, r.Topic, r.Rev, r.UpdatedAt, r.SubDistrict, r.Province, r.Respondent); err != nil {
			return err
		}
		return logAndQueue(ctx, tx, RegRecord, r.KeyID, r, "create", 0, a, r.UpdatedAt)
	})
	return r, err
}

// UpdateRecord replaces the editable fields of keyID. r.Rev must equal the stored rev
// (the copy the user was looking at), otherwise ErrConflict.
func UpdateRecord(ctx context.Context, db *sql.DB, keyID string, r Record, a Actor) (Record, error) {
	if err := r.normalize(); err != nil {
		return r, err
	}
	var out Record
	err := inTx(ctx, db, func(tx *sql.Tx) error {
		cur, err := scanRecord(tx.QueryRowContext(ctx, "SELECT "+recordCols+" FROM records WHERE key_id = ?", keyID))
		if errors.Is(err, sql.ErrNoRows) || (err == nil && cur.DeletedAt != "") {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		if cur.Rev != r.Rev {
			return ErrConflict
		}
		// A corrected เลขที่: the push writes it, and the sheet's KeyID formula follows it.
		if r.ID = strings.TrimSpace(r.ID); r.ID == "" {
			r.ID = cur.ID
		} else if r.ID != cur.ID {
			if err := checkID(ctx, tx, "records", r.ID, keyID); err != nil {
				return err
			}
		}
		r.KeyID, r.Rev, r.DeletedAt = cur.KeyID, cur.Rev+1, ""
		r.UpdatedAt = now()
		if _, err := tx.ExecContext(ctx, `UPDATE records SET id = ?, key = ?, accept_date = ?, receive_date = ?, channel = ?,
			reporter = ?, address = ?, contact = ?, description = ?, district = ?, type = ?, sub_type = ?, state = ?,
			officer = ?, remark = ?, pin = ?, topic = ?, sub_district = ?, province = ?, respondent = ?, rev = ?, updated_at = ? WHERE key_id = ?`,
			r.ID, r.Key, r.AcceptDate, r.ReceiveDate, r.Channel, r.Reporter, r.Address, r.Contact, r.Description,
			r.District, r.Type, r.SubType, r.State, r.Officer, r.Remark, r.Pin, r.Topic, r.SubDistrict, r.Province, r.Respondent, r.Rev, r.UpdatedAt, keyID); err != nil {
			return err
		}
		out = r
		return logAndQueue(ctx, tx, RegRecord, r.KeyID, r, "update", cur.Rev, a, r.UpdatedAt)
	})
	return out, err
}

// DeleteRecord soft-deletes keyID; rev must match the stored rev.
func DeleteRecord(ctx context.Context, db *sql.DB, keyID string, rev int64, a Actor) error {
	return inTx(ctx, db, func(tx *sql.Tx) error {
		if err := checkActor(ctx, tx, &a, true); err != nil {
			return err
		}
		cur, err := scanRecord(tx.QueryRowContext(ctx, "SELECT "+recordCols+" FROM records WHERE key_id = ?", keyID))
		if errors.Is(err, sql.ErrNoRows) || (err == nil && cur.DeletedAt != "") {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		if cur.Rev != rev {
			return ErrConflict
		}
		at := now()
		cur.Rev, cur.UpdatedAt, cur.DeletedAt = cur.Rev+1, at, at
		if _, err := tx.ExecContext(ctx, "UPDATE records SET rev = ?, updated_at = ?, deleted_at = ? WHERE key_id = ?",
			cur.Rev, at, at, keyID); err != nil {
			return err
		}
		return logAndQueue(ctx, tx, RegRecord, cur.KeyID, cur, "delete", rev, a, at)
	})
}

// RestoreRecord brings back a record deleted here (undo): rev must be the rev the delete
// left. The push clears the row's DeletedAt in the sheet.
func RestoreRecord(ctx context.Context, db *sql.DB, keyID string, rev int64) (Record, error) {
	var out Record
	err := inTx(ctx, db, func(tx *sql.Tx) error {
		cur, err := scanRecord(tx.QueryRowContext(ctx, "SELECT "+recordCols+" FROM records WHERE key_id = ?", keyID))
		if errors.Is(err, sql.ErrNoRows) || (err == nil && cur.DeletedAt == "") {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		if cur.Rev != rev {
			return ErrConflict
		}
		at := now()
		cur.Rev, cur.UpdatedAt, cur.DeletedAt = cur.Rev+1, at, ""
		if _, err := tx.ExecContext(ctx, "UPDATE records SET rev = ?, updated_at = ?, deleted_at = NULL WHERE key_id = ?", cur.Rev, at, keyID); err != nil {
			return err
		}
		out = cur
		return logAndQueue(ctx, tx, RegRecord, cur.KeyID, cur, "update", rev, Actor{}, at)
	})
	return out, err
}

// Lookup is one value from the sheet's `database` tab (Type, District, Officer, …).
// Hidden officers are kept and flagged: still pickable in forms, excluded from stats.
// A SubDistrict (ตำบล) carries its อำเภอ in Parent, a SubType its problem type.
type Lookup struct {
	Kind   string `json:"kind"`
	Value  string `json:"value"`
	Hidden bool   `json:"hidden"`
	Parent string `json:"parent,omitempty"`
}

func Lookups(ctx context.Context, db *sql.DB) ([]Lookup, error) {
	rows, err := db.QueryContext(ctx, `SELECT kind, value, hidden, parent, rowid FROM lookups
		UNION ALL SELECT 'SubDistrict', name, 0, district, rowid FROM subdistricts
		ORDER BY 1, 5`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Lookup{}
	for rows.Next() {
		var l Lookup
		if err := rows.Scan(&l.Kind, &l.Value, &l.Hidden, &l.Parent, new(int64)); err != nil {
			return nil, err
		}
		out = append(out, l)
	}
	return out, rows.Err()
}
