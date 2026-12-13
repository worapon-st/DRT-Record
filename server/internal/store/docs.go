package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"

	"github.com/google/uuid"
)

// Registers: the complaint register plus the two letter registers that share the Doc shape.
const (
	RegRecord   = "record"
	RegReport   = "report"    // ทะเบียนหนังสือรายงานผล (Ref = RootNumber)
	RegExtraDoc = "extra-doc" // ทะเบียนหนังสือเข้าอื่น (Ref = Attach)
)

func IsDocRegister(r string) bool { return r == RegReport || r == RegExtraDoc }

// Doc mirrors the `report` and `extra-doc` tabs, columns A–J plus Topic in K. Column H is RootNumber in
// `report` and Attach in `extra-doc`; both are stored as Ref.
type Doc struct {
	KeyID       string `json:"keyId"`
	Register    string `json:"register"`
	ID          string `json:"id"`         // empty until the sheet push allocates one
	AcceptDate  string `json:"acceptDate"` // YYYY-MM-DD
	BookDate    string `json:"bookDate"`   // YYYY-MM-DD, the date on the letter
	Sender      string `json:"sender"`
	BookNumber  string `json:"bookNumber"`
	Description string `json:"description"`
	Ref         string `json:"ref"`
	Officer     string `json:"officer"`
	Pin         string `json:"pin"`
	Topic       string `json:"topic"` // short headline (column K)
	Rev         int64  `json:"rev"`
	UpdatedAt   string `json:"updatedAt"`
	DeletedAt   string `json:"deletedAt,omitempty"`
}

var docSortColumns = map[string]string{
	"id":         "id",
	"acceptDate": "accept_date",
	"bookDate":   "book_date",
	"topic":      "topic",
	"sender":     "sender",
	"bookNumber": "book_number",
	"officer":    "officer",
}

const docCols = `key_id, register, id, accept_date, book_date, sender, book_number, description, ref, officer, pin,
  topic, rev, updated_at, deleted_at`

func scanDoc(s scanner) (Doc, error) {
	var d Doc
	var acc, book, sender, num, desc, ref, off, pin, topic, upd, del sql.NullString
	err := s.Scan(&d.KeyID, &d.Register, &d.ID, &acc, &book, &sender, &num, &desc, &ref, &off, &pin, &topic, &d.Rev, &upd, &del)
	d.AcceptDate, d.BookDate, d.Sender, d.BookNumber, d.Description = acc.String, book.String, sender.String, num.String, desc.String
	d.Ref, d.Officer, d.Pin, d.Topic, d.UpdatedAt, d.DeletedAt = ref.String, off.String, pin.String, topic.String, upd.String, del.String
	return d, err
}

func ListDocs(ctx context.Context, db *sql.DB, register string, q ListQuery) ([]Doc, error) {
	conds := []string{"register = ?"}
	args := []any{register}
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
		for _, c := range []string{"id", "topic", "sender", "book_number", "description", "ref", "officer"} {
			ors = append(ors, c+` LIKE ? ESCAPE '\'`)
			args = append(args, like)
		}
		conds = append(conds, "("+strings.Join(ors, " OR ")+")")
	}
	col, ok := docSortColumns[q.Sort]
	if !ok {
		col = "accept_date"
	}
	rows, err := db.QueryContext(ctx, "SELECT "+docCols+" FROM docs WHERE "+strings.Join(conds, " AND ")+
		orderBy(col, q.Desc), args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Doc{}
	for rows.Next() {
		d, err := scanDoc(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, d)
	}
	return out, rows.Err()
}

// DocYears lists accept-years with live counts for one letter register, newest first.
func DocYears(ctx context.Context, db *sql.DB, register string) ([]YearCount, error) {
	rows, err := db.QueryContext(ctx, `SELECT substr(accept_date, 1, 4) AS y, COUNT(*) FROM docs
		WHERE register = ? AND deleted_at IS NULL AND accept_date GLOB '[0-9][0-9][0-9][0-9]-*' GROUP BY y ORDER BY y DESC`, register)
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

func GetDoc(ctx context.Context, db *sql.DB, keyID string) (Doc, error) {
	d, err := scanDoc(db.QueryRowContext(ctx, "SELECT "+docCols+" FROM docs WHERE key_id = ?", keyID))
	if errors.Is(err, sql.ErrNoRows) {
		return d, ErrNotFound
	}
	return d, err
}

func (d *Doc) normalize() error {
	for _, f := range []*string{&d.AcceptDate, &d.BookDate, &d.Sender, &d.BookNumber, &d.Description, &d.Ref, &d.Officer, &d.Pin, &d.Topic} {
		*f = strings.TrimSpace(*f)
	}
	switch {
	case d.Description == "":
		return fmt.Errorf("%w: description is required", ErrInvalid)
	case !validDate(d.AcceptDate):
		return fmt.Errorf("%w: acceptDate must be YYYY-MM-DD", ErrInvalid)
	case d.BookDate != "" && !validDate(d.BookDate):
		return fmt.Errorf("%w: bookDate must be YYYY-MM-DD", ErrInvalid)
	}
	return nil
}

// CreateDoc stores a new letter in register with a fresh KeyID; the push allocates its ID.
func CreateDoc(ctx context.Context, db *sql.DB, register string, d Doc, a Actor) (Doc, error) {
	if !IsDocRegister(register) {
		return d, fmt.Errorf("%w: unknown register %q", ErrInvalid, register)
	}
	if err := d.normalize(); err != nil {
		return d, err
	}
	d.KeyID, d.Register, d.ID, d.Rev, d.DeletedAt = uuid.NewString(), register, "", 0, ""
	d.UpdatedAt = now()
	err := inTx(ctx, db, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, "INSERT INTO docs ("+docCols+") VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,NULL)",
			d.KeyID, d.Register, d.ID, d.AcceptDate, d.BookDate, d.Sender, d.BookNumber, d.Description, d.Ref,
			d.Officer, d.Pin, d.Topic, d.Rev, d.UpdatedAt); err != nil {
			return err
		}
		return logAndQueue(ctx, tx, register, d.KeyID, d, "create", 0, a, d.UpdatedAt)
	})
	return d, err
}

func currentDoc(ctx context.Context, tx *sql.Tx, keyID string, rev int64) (Doc, error) {
	cur, err := scanDoc(tx.QueryRowContext(ctx, "SELECT "+docCols+" FROM docs WHERE key_id = ?", keyID))
	if errors.Is(err, sql.ErrNoRows) || (err == nil && cur.DeletedAt != "") {
		return cur, ErrNotFound
	}
	if err == nil && cur.Rev != rev {
		return cur, ErrConflict
	}
	return cur, err
}

// UpdateDoc replaces the editable fields of keyID; d.Rev must equal the stored rev.
func UpdateDoc(ctx context.Context, db *sql.DB, keyID string, d Doc, a Actor) (Doc, error) {
	if err := d.normalize(); err != nil {
		return d, err
	}
	var out Doc
	err := inTx(ctx, db, func(tx *sql.Tx) error {
		cur, err := currentDoc(ctx, tx, keyID, d.Rev)
		if err != nil {
			return err
		}
		d.KeyID, d.Register, d.ID, d.Rev, d.DeletedAt = cur.KeyID, cur.Register, cur.ID, cur.Rev+1, ""
		d.UpdatedAt = now()
		if _, err := tx.ExecContext(ctx, `UPDATE docs SET accept_date = ?, book_date = ?, sender = ?, book_number = ?,
			description = ?, ref = ?, officer = ?, pin = ?, topic = ?, rev = ?, updated_at = ? WHERE key_id = ?`,
			d.AcceptDate, d.BookDate, d.Sender, d.BookNumber, d.Description, d.Ref, d.Officer, d.Pin, d.Topic,
			d.Rev, d.UpdatedAt, keyID); err != nil {
			return err
		}
		out = d
		return logAndQueue(ctx, tx, d.Register, d.KeyID, d, "update", cur.Rev, a, d.UpdatedAt)
	})
	return out, err
}

// RestoreDoc brings back a letter deleted here (undo); rev is the rev the delete left.
func RestoreDoc(ctx context.Context, db *sql.DB, keyID string, rev int64) (Doc, error) {
	var out Doc
	err := inTx(ctx, db, func(tx *sql.Tx) error {
		cur, err := scanDoc(tx.QueryRowContext(ctx, "SELECT "+docCols+" FROM docs WHERE key_id = ?", keyID))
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
		if _, err := tx.ExecContext(ctx, "UPDATE docs SET rev = ?, updated_at = ?, deleted_at = NULL WHERE key_id = ?", cur.Rev, at, keyID); err != nil {
			return err
		}
		out = cur
		return logAndQueue(ctx, tx, cur.Register, cur.KeyID, cur, "update", rev, Actor{}, at)
	})
	return out, err
}

// DeleteDoc soft-deletes keyID; rev must match the stored rev.
func DeleteDoc(ctx context.Context, db *sql.DB, keyID string, rev int64, a Actor) error {
	return inTx(ctx, db, func(tx *sql.Tx) error {
		if err := checkActor(ctx, tx, &a, true); err != nil {
			return err
		}
		cur, err := currentDoc(ctx, tx, keyID, rev)
		if err != nil {
			return err
		}
		at := now()
		cur.Rev, cur.UpdatedAt, cur.DeletedAt = cur.Rev+1, at, at
		if _, err := tx.ExecContext(ctx, "UPDATE docs SET rev = ?, updated_at = ?, deleted_at = ? WHERE key_id = ?",
			cur.Rev, at, at, keyID); err != nil {
			return err
		}
		return logAndQueue(ctx, tx, cur.Register, cur.KeyID, cur, "delete", rev, a, at)
	})
}
