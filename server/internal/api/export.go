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
	p, err := export.Save(dir, name, fill)
	if err != nil {
		fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"path": p, "rows": rows})
}

// POST /records/export.csv?year=&from=&to=&q=&sort=&order= — the list as currently filtered.
func (h handler) exportRecords(c *gin.Context) {
	recs, err := store.ListRecords(c, h.db, listQuery(c))
	if err != nil {
		fail(c, err)
		return
	}
	if t := c.QueryArray("type"); len(t) > 0 { // the type chips filter in the UI, not in SQL
		keep := map[string]bool{}
		for _, v := range t {
			keep[v] = true
		}
		out := recs[:0]
		for _, r := range recs {
			if keep[r.Type] {
				out = append(out, r)
			}
		}
		recs = out
	}
	saveCSV(c, store.RegRecord, len(recs), func(w io.Writer) error { return export.Records(w, recs) })
}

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
	saveCSV(c, reg, len(docs), func(w io.Writer) error { return export.Docs(w, reg, docs) })
}
