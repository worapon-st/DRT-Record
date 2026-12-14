package api

import (
	"fmt"
	"io"
	"net/http"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/worapon-st/drt-complain-tracker/server/internal/export"
	"github.com/worapon-st/drt-complain-tracker/server/internal/store"
)

var registerLabel = map[string]string{
	store.RegRecord:   "เรื่องร้องเรียน",
	store.RegReport:   "หนังสือรายงานผล",
	store.RegExtraDoc: "หนังสือเข้าอื่น",
}

// saveCSV writes the file to the user's Downloads folder (the desktop window has no
// download UI of its own) and answers {path, rows}.
func saveCSV(c *gin.Context, register string, rows int, fill func(io.Writer) error) {
	dir, err := export.DownloadsDir()
	if err != nil {
		fail(c, err)
		return
	}
	now := time.Now()
	name := fmt.Sprintf("ทะเบียน%s_%04d-%02d-%02d.csv", registerLabel[register], now.Year()+543, now.Month(), now.Day())
	name = c.GetString("orgLabel") + name // e.g. สคบ_ทะเบียน…, so two organizations' files never mix
	p, err := export.Save(dir, name, fill)
	if err != nil {
		fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"path": p, "rows": rows})
}

// keepIf drops the items whose field is not one of the query's repeated `param` values
// (the ledger's type, state and sender filters, which run in the UI, not in SQL).
func keepIf[T any](c *gin.Context, items []T, param string, field func(T) string) []T {
	vals := c.QueryArray(param)
	if len(vals) == 0 {
		return items
	}
	keep := map[string]bool{}
	for _, v := range vals {
		keep[v] = true
	}
	out := items[:0]
	for _, it := range items {
		if keep[field(it)] {
			out = append(out, it)
		}
	}
	return out
}

// onlyKeys keeps, in the given order, the items named in the optional JSON body {keys}
// (the rows the ledger shows after all its client-side filters). No body: items unchanged.
func onlyKeys[T any](c *gin.Context, items []T, key func(T) string) []T {
	var body struct {
		Keys []string `json:"keys"`
	}
	if c.Request.ContentLength == 0 || c.ShouldBindJSON(&body) != nil || body.Keys == nil {
		return items
	}
	by := make(map[string]T, len(items))
	for _, it := range items {
		by[key(it)] = it
	}
	out := make([]T, 0, len(body.Keys))
	for _, k := range body.Keys {
		if it, ok := by[k]; ok {
			out = append(out, it)
		}
	}
	return out
}

// POST /records/export.csv?year=&from=&to=&q=&sort=&order=&type=&state= — the list as currently filtered.
func (h handler) exportRecords(c *gin.Context) {
	recs, err := store.ListRecords(c, h.db, listQuery(c))
	if err != nil {
		fail(c, err)
		return
	}
	recs = keepIf(c, recs, "type", func(r store.Record) string { return r.Type })
	recs = keepIf(c, recs, "state", func(r store.Record) string { return r.State })
	recs = onlyKeys(c, recs, func(r store.Record) string { return r.KeyID })
	saveCSV(c, store.RegRecord, len(recs), func(w io.Writer) error { return export.Records(w, recs) })
}

// POST /docs/:register/export.csv?…&sender= — the list as currently filtered.
func (h handler) exportDocs(c *gin.Context) {
	reg, ok := docRegister(c)
	if !ok {
		return
	}
	docs, err := store.ListDocs(c, h.db, reg, listQuery(c))
	if err != nil {
		fail(c, err)
		return
	}
	docs = keepIf(c, docs, "sender", func(d store.Doc) string { return d.Sender })
	docs = onlyKeys(c, docs, func(d store.Doc) string { return d.KeyID })
	saveCSV(c, reg, len(docs), func(w io.Writer) error { return export.Docs(w, reg, docs) })
}
