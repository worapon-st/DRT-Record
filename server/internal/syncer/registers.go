package syncer

import (
	"context"
	"database/sql"
	"encoding/json"

	"github.com/worapon-st/drt-complain-tracker/server/internal/sheets"
	"github.com/worapon-st/drt-complain-tracker/server/internal/store"
)

// Layout of the `report` and `extra-doc` tabs: data in A–J, Topic in K, app columns after it.
const (
	docLastCol = 10 // K (Topic)
	docColRev  = 11 // L; DeletedAt in M, WrittenBy in N
)

// item is an outbox payload reduced to what push needs, whatever the register.
type item struct {
	keyID, id, acceptDate, deletedAt string
	rev                              int64
	values                           []any // A..lastCol, ready to write; values[1] is the ID
	extra                            []any // the register's extra columns, after WrittenBy
}

// register describes one synced tab and the local table behind it.
type register struct {
	name    string // outbox.register
	table   string
	scope   string // SQL condition selecting this register's rows in table
	tab     func(store.Settings) string
	lastCol int // last data column (Topic)
	colRev  int // Rev; DeletedAt and WrittenBy follow it
	// extra are data columns the app added after WrittenBy (headers, in order), so the
	// template's formula columns never move. ensureLayout writes a blank header.
	extra   []string
	dateCol int // AcceptDate, for ID allocation
	parse   func(row []any) (keyID string, v any, unparsed bool)
	upsert  func(ctx context.Context, tx *sql.Tx, v any, now string) error
	decode  func(payload []byte) (item, error)
	// current is the local version, for re-queuing it after "keep mine".
	current func(ctx context.Context, db *sql.DB, keyID string) (v any, rev int64, deleted bool, err error)
}

var recordReg = &register{
	name: store.RegRecord, table: "records", scope: "1 = 1",
	tab:     func(s store.Settings) string { return s.RecordTab },
	lastCol: lastDataCol, colRev: colRev, dateCol: 3,
	extra: []string{"SubDistrict", "Province", "Respondent"}, // AG (colSubDist), AH (colProvince), AI (colRespond)
	parse: func(row []any) (string, any, bool) {
		r, unparsed := fromRow(row)
		return r.KeyID, r, unparsed
	},
	upsert: func(ctx context.Context, tx *sql.Tx, v any, now string) error {
		r := v.(store.Record)
		_, err := tx.ExecContext(ctx, `INSERT INTO records (key_id, id, key, accept_date, receive_date, channel,
			reporter, address, contact, description, district, type, sub_type, state, officer, remark, pin,
			topic, rev, updated_at, deleted_at, sub_district, province, respondent) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
			ON CONFLICT(key_id) DO UPDATE SET id = excluded.id, key = excluded.key, accept_date = excluded.accept_date,
			receive_date = excluded.receive_date, channel = excluded.channel, reporter = excluded.reporter,
			address = excluded.address, contact = excluded.contact, description = excluded.description,
			district = excluded.district, type = excluded.type, sub_type = excluded.sub_type, state = excluded.state,
			officer = excluded.officer, remark = excluded.remark, pin = excluded.pin, topic = excluded.topic, deleted_at = excluded.deleted_at,
			sub_district = excluded.sub_district, province = excluded.province, respondent = excluded.respondent,
			updated_at = CASE WHEN records.rev = excluded.rev THEN records.updated_at ELSE excluded.updated_at END,
			rev = excluded.rev`,
			r.KeyID, r.ID, r.Key, r.AcceptDate, r.ReceiveDate, r.Channel, r.Reporter, r.Address, r.Contact,
			r.Description, r.District, r.Type, r.SubType, r.State, r.Officer, r.Remark, r.Pin, r.Topic, r.Rev, now,
			nullable(r.DeletedAt), r.SubDistrict, r.Province, r.Respondent)
		return err
	},
	decode: func(payload []byte) (item, error) {
		var r store.Record
		err := json.Unmarshal(payload, &r)
		return item{keyID: r.KeyID, id: r.ID, acceptDate: r.AcceptDate, deletedAt: r.DeletedAt, rev: r.Rev, values: toRow(r),
			extra: []any{sheets.Text(r.SubDistrict), sheets.Text(r.Province), sheets.Text(r.Respondent)}}, err
	},
	current: func(ctx context.Context, db *sql.DB, keyID string) (any, int64, bool, error) {
		r, err := store.GetRecord(ctx, db, keyID)
		return r, r.Rev, r.DeletedAt != "", err
	},
}

func docReg(name string) *register {
	return &register{
		name: name, table: "docs", scope: "register = '" + name + "'",
		tab:     func(s store.Settings) string { return s.DocTab(name) },
		lastCol: docLastCol, colRev: docColRev, dateCol: 2,
		parse: func(row []any) (string, any, bool) {
			d, unparsed := fromDocRow(name, row)
			return d.KeyID, d, unparsed
		},
		upsert: func(ctx context.Context, tx *sql.Tx, v any, now string) error {
			d := v.(store.Doc)
			_, err := tx.ExecContext(ctx, `INSERT INTO docs (key_id, register, id, accept_date, book_date, sender,
				book_number, description, ref, officer, pin, topic, rev, updated_at, deleted_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
				ON CONFLICT(key_id) DO UPDATE SET register = excluded.register, id = excluded.id,
				accept_date = excluded.accept_date, book_date = excluded.book_date, sender = excluded.sender,
				book_number = excluded.book_number, description = excluded.description, ref = excluded.ref,
				officer = excluded.officer, pin = excluded.pin, topic = excluded.topic, deleted_at = excluded.deleted_at,
				updated_at = CASE WHEN docs.rev = excluded.rev THEN docs.updated_at ELSE excluded.updated_at END,
				rev = excluded.rev`,
				d.KeyID, d.Register, d.ID, d.AcceptDate, d.BookDate, d.Sender, d.BookNumber, d.Description, d.Ref,
				d.Officer, d.Pin, d.Topic, d.Rev, now, nullable(d.DeletedAt))
			return err
		},
		decode: func(payload []byte) (item, error) {
			var d store.Doc
			err := json.Unmarshal(payload, &d)
			return item{keyID: d.KeyID, id: d.ID, acceptDate: d.AcceptDate, deletedAt: d.DeletedAt, rev: d.Rev, values: toDocRow(d)}, err
		},
		current: func(ctx context.Context, db *sql.DB, keyID string) (any, int64, bool, error) {
			d, err := store.GetDoc(ctx, db, keyID)
			return d, d.Rev, d.DeletedAt != "", err
		},
	}
}

var registers = []*register{recordReg, docReg(store.RegReport), docReg(store.RegExtraDoc)}

func registerByName(name string) *register {
	for _, r := range registers {
		if r.name == name {
			return r
		}
	}
	return nil
}

// fromDocRow maps a `report` / `extra-doc` row (A..M) to a Doc.
func fromDocRow(register string, row []any) (d store.Doc, unparsed bool) {
	s := func(i int) string { return str(cell(row, i)) }
	date := func(i int) (string, bool) {
		raw := cell(row, i)
		if v, ok := parseDate(raw); ok {
			return v, true
		}
		return str(raw), str(raw) == ""
	}
	var ok bool
	d.Register, d.KeyID, d.ID = register, s(0), s(1)
	d.AcceptDate, ok = date(2)
	unparsed = !ok
	d.BookDate, _ = date(3)
	d.Sender, d.BookNumber, d.Description, d.Ref, d.Officer, d.Pin = s(4), s(5), s(6), s(7), s(8), s(9)
	d.Topic = s(docLastCol)
	d.Rev = num(cell(row, docColRev))
	d.DeletedAt = s(docColRev + 1)
	return d, unparsed
}

func toDocRow(d store.Doc) []any {
	t := sheets.Text
	return []any{t(d.KeyID), t(d.ID), sheetDate(d.AcceptDate), sheetDate(d.BookDate), t(d.Sender), t(d.BookNumber), t(d.Description),
		t(d.Ref), t(d.Officer), t(d.Pin), t(d.Topic)}
}

// lastAppCol is the last column the app reads or writes on this register's tab.
func (r *register) lastAppCol() int { return r.colRev + 2 + len(r.extra) }
