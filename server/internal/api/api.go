// Package api exposes the local store over REST for the Tauri frontend.
package api

import (
	"database/sql"
	"errors"
	"net/http"
	"regexp"
	"strconv"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/worapon-st/drt-complain-tracker/server/internal/store"
)

// Register adds the local data routes. onWrite runs after every successful write (the
// syncer's Kick, so the change reaches the sheet without a button press); nil is allowed.
func Register(r gin.IRouter, db *sql.DB, onWrite func()) {
	h := handler{db}
	// After a write handler answers 2xx, ask for a push.
	w := func(fn gin.HandlerFunc) gin.HandlerFunc {
		return func(c *gin.Context) {
			fn(c)
			if onWrite != nil && c.Writer.Status() < 300 {
				onWrite()
			}
		}
	}
	r.GET("/records", h.list)
	r.GET("/records/years", h.years)
	r.POST("/records/export.csv", h.exportRecords) // same filters as GET /records; saves to Downloads
	r.GET("/records/:keyId", h.get)
	r.POST("/records", w(h.create))
	r.PUT("/records/:keyId", w(h.update))
	r.DELETE("/records/:keyId", w(h.remove))
	r.POST("/records/:keyId/restore", w(h.restore)) // {rev}: undo a delete made here
	r.GET("/lookups", h.lookups)
	r.PUT("/lookups/:kind", w(h.putLookups)) // {values, parents}: pushed to the database tab
	r.POST("/lookups/:kind/rename", w(h.rename)) // {from, to, type}: the name and every item that uses it

	// The `report` and `extra-doc` letter registers. Bodies use the same {record, officer,
	// reason} shape as /records, with a Doc as the record.
	r.GET("/docs/:register", h.listDocs)
	r.GET("/docs/:register/years", h.docYears)
	r.POST("/docs/:register/export.csv", h.exportDocs)
	r.GET("/docs/:register/:keyId", h.getDoc)
	r.POST("/docs/:register", w(h.createDoc))
	r.PUT("/docs/:register/:keyId", w(h.updateDoc))
	r.DELETE("/docs/:register/:keyId", w(h.removeDoc))
	r.POST("/docs/:register/:keyId/restore", w(h.restoreDoc))

	r.GET("/stats", h.stats)
}

func listQuery(c *gin.Context) store.ListQuery {
	return store.ListQuery{
		Year:           c.Query("year"),
		From:           c.Query("from"),
		To:             c.Query("to"),
		Search:         c.Query("q"),
		Sort:           c.Query("sort"),
		Desc:           c.Query("order") == "desc",
		IncludeDeleted: c.Query("deleted") == "1",
	}
}

// docRegister reads :register and answers 404 for anything but report / extra-doc.
func docRegister(c *gin.Context) (string, bool) {
	reg := c.Param("register")
	if !store.IsDocRegister(reg) {
		c.JSON(http.StatusNotFound, gin.H{"error": "unknown register"})
		return "", false
	}
	return reg, true
}

func (h handler) listDocs(c *gin.Context) {
	reg, ok := docRegister(c)
	if !ok {
		return
	}
	docs, err := store.ListDocs(c, h.db, reg, listQuery(c))
	if err != nil {
		fail(c, err)
		return
	}
	c.JSON(http.StatusOK, docs)
}

func (h handler) docYears(c *gin.Context) {
	reg, ok := docRegister(c)
	if !ok {
		return
	}
	ys, err := store.DocYears(c, h.db, reg)
	if err != nil {
		fail(c, err)
		return
	}
	c.JSON(http.StatusOK, ys)
}

// loadDoc fetches :keyId and checks it belongs to :register.
func (h handler) loadDoc(c *gin.Context) (store.Doc, bool) {
	reg, ok := docRegister(c)
	if !ok {
		return store.Doc{}, false
	}
	d, err := store.GetDoc(c, h.db, c.Param("keyId"))
	if err == nil && d.Register != reg {
		err = store.ErrNotFound
	}
	if err != nil {
		fail(c, err)
		return d, false
	}
	return d, true
}

func (h handler) getDoc(c *gin.Context) {
	d, ok := h.loadDoc(c)
	if !ok {
		return
	}
	hist, err := store.History(c, h.db, d.KeyID)
	if err != nil {
		fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"record": d, "history": hist})
}

type writeDocRequest struct {
	Record store.Doc `json:"record"`
	store.Actor
}

func (h handler) createDoc(c *gin.Context) {
	reg, ok := docRegister(c)
	if !ok {
		return
	}
	var req writeDocRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	d, err := store.CreateDoc(c, h.db, reg, req.Record, req.Actor)
	if err != nil {
		fail(c, err)
		return
	}
	c.JSON(http.StatusCreated, d)
}

func (h handler) updateDoc(c *gin.Context) {
	if _, ok := h.loadDoc(c); !ok {
		return
	}
	var req writeDocRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	d, err := store.UpdateDoc(c, h.db, c.Param("keyId"), req.Record, req.Actor)
	if err != nil {
		fail(c, err)
		return
	}
	c.JSON(http.StatusOK, d)
}

func (h handler) removeDoc(c *gin.Context) {
	if _, ok := h.loadDoc(c); !ok {
		return
	}
	var req deleteRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	if err := store.DeleteDoc(c, h.db, c.Param("keyId"), req.Rev, req.Actor); err != nil {
		fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "rev": req.Rev + 1})
}

type handler struct{ db *sql.DB }

// writeRequest is the body for create/update: the record plus who is making the change.
type writeRequest struct {
	Record store.Record `json:"record"`
	store.Actor
}

type deleteRequest struct {
	Rev int64 `json:"rev"`
	store.Actor
}

func fail(c *gin.Context, err error) {
	switch {
	case errors.Is(err, store.ErrInvalid):
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
	case errors.Is(err, store.ErrNotFound):
		c.JSON(http.StatusNotFound, gin.H{"error": err.Error()})
	case errors.Is(err, store.ErrConflict):
		c.JSON(http.StatusConflict, gin.H{"error": err.Error()})
	default:
		c.Error(err)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "internal error"})
	}
}

// GET /records?year=2026&from=&to=&q=&sort=acceptDate&order=desc&deleted=1
func (h handler) list(c *gin.Context) {
	recs, err := store.ListRecords(c, h.db, listQuery(c))
	if err != nil {
		fail(c, err)
		return
	}
	c.JSON(http.StatusOK, recs)
}

// GET /records/:keyId returns the record and its change history.
func (h handler) get(c *gin.Context) {
	rec, err := store.GetRecord(c, h.db, c.Param("keyId"))
	if err != nil {
		fail(c, err)
		return
	}
	hist, err := store.History(c, h.db, rec.KeyID)
	if err != nil {
		fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"record": rec, "history": hist})
}

func (h handler) create(c *gin.Context) {
	var req writeRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	rec, err := store.CreateRecord(c, h.db, req.Record, req.Actor)
	if err != nil {
		fail(c, err)
		return
	}
	c.JSON(http.StatusCreated, rec)
}

// PUT /records/:keyId — record.rev must be the rev the user loaded (409 if it moved on).
func (h handler) update(c *gin.Context) {
	var req writeRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	rec, err := store.UpdateRecord(c, h.db, c.Param("keyId"), req.Record, req.Actor)
	if err != nil {
		fail(c, err)
		return
	}
	c.JSON(http.StatusOK, rec)
}

// DELETE /records/:keyId with body {rev, officer, reason} — soft delete.
func (h handler) remove(c *gin.Context) {
	var req deleteRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	if err := store.DeleteRecord(c, h.db, c.Param("keyId"), req.Rev, req.Actor); err != nil {
		fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "rev": req.Rev + 1})
}

// POST /records/:keyId/restore {rev} — brings back a record deleted here (undo).
func (h handler) restore(c *gin.Context) {
	var req struct {
		Rev int64 `json:"rev"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	rec, err := store.RestoreRecord(c, h.db, c.Param("keyId"), req.Rev)
	if err != nil {
		fail(c, err)
		return
	}
	c.JSON(http.StatusOK, rec)
}

func (h handler) restoreDoc(c *gin.Context) {
	if _, ok := docRegister(c); !ok {
		return
	}
	var req struct {
		Rev int64 `json:"rev"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	d, err := store.RestoreDoc(c, h.db, c.Param("keyId"), req.Rev)
	if err != nil {
		fail(c, err)
		return
	}
	c.JSON(http.StatusOK, d)
}

// POST /lookups/:kind/rename {from, to, type} — renames a list name and the items using it.
func (h handler) rename(c *gin.Context) {
	var req struct {
		From string `json:"from"`
		To   string `json:"to"`
		Type string `json:"type"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	n, err := store.RenameValue(c, h.db, c.Param("kind"), req.From, req.To, req.Type)
	if err != nil {
		fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"changed": n})
}

func (h handler) years(c *gin.Context) {
	ys, err := store.Years(c, h.db)
	if err != nil {
		fail(c, err)
		return
	}
	c.JSON(http.StatusOK, ys)
}

// GET /stats?year=2026&district=&from=&to=&only.type=… (a date range replaces the year) — complaint-register statistics (year defaults to this year).
var dateRe = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)

func (h handler) stats(c *gin.Context) {
	year := c.Query("year")
	if year == "" {
		year = strconv.Itoa(time.Now().Year())
	}
	if len(year) != 4 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "year must be 4 digits (CE)"})
		return
	}
	from, to := c.Query("from"), c.Query("to")
	for _, d := range []string{from, to} {
		if d != "" && !dateRe.MatchString(d) {
			c.JSON(http.StatusBadRequest, gin.H{"error": "from and to must be YYYY-MM-DD"})
			return
		}
	}
	sq := store.StatsQuery{Year: year, District: c.Query("district"), From: from, To: to, Only: map[string][]string{}}
	// only.<field>=v (repeatable; an empty v = not filled in) counts only records with one of those values.
	for k := range store.OnlyColumns {
		if vals, ok := c.GetQueryArray("only." + k); ok {
			sq.Only[k] = vals
		}
	}
	st, err := store.ComputeStats(c, h.db, sq)
	if err != nil {
		fail(c, err)
		return
	}
	c.JSON(http.StatusOK, st)
}

func (h handler) putLookups(c *gin.Context) {
	var req struct {
		Values  []string          `json:"values"`
		Parents map[string]string `json:"parents"` // SubType only: the problem type of the names given
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	vals, err := store.PutLookupList(c, h.db, c.Param("kind"), req.Values, req.Parents)
	if err != nil {
		fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"values": vals})
}

func (h handler) lookups(c *gin.Context) {
	ls, err := store.Lookups(c, h.db)
	if err != nil {
		fail(c, err)
		return
	}
	c.JSON(http.StatusOK, ls)
}
