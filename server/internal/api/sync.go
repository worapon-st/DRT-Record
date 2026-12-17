package api

import (
	"errors"
	"io"
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"

	"github.com/worapon-st/drt-complain-tracker/server/internal/sheets"
	"github.com/worapon-st/drt-complain-tracker/server/internal/store"
	"github.com/worapon-st/drt-complain-tracker/server/internal/syncer"
)

func RegisterSync(r gin.IRouter, s *syncer.Syncer) {
	h := syncHandler{s}
	r.GET("/settings", h.getSettings)
	r.PUT("/settings", h.putSettings)
	r.PUT("/settings/key", h.putKey)
	r.PUT("/settings/script-token", h.putScriptToken)
	r.GET("/sync/status", h.status)
	r.POST("/sync/test", h.test)
	r.POST("/sync/pull", h.pull)
	r.POST("/sync/push", h.push)
	r.POST("/sync/conflicts/:id/resolve", h.resolve)
	r.POST("/sync/reset", h.reset)
}

type syncHandler struct{ s *syncer.Syncer }

func syncFail(c *gin.Context, err error) {
	// `code` lets the UI show its own Thai message; `error` stays for logs and unknown cases.
	switch {
	case errors.Is(err, syncer.ErrNotConfigured):
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error(), "code": "not_configured"})
	case errors.Is(err, store.ErrInvalid):
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
	case errors.Is(err, syncer.ErrBusy):
		c.JSON(http.StatusConflict, gin.H{"error": err.Error(), "code": "sheet_locked"})
	case errors.Is(err, syncer.ErrKeyColumn):
		c.JSON(http.StatusConflict, gin.H{"error": err.Error(), "code": "key_column"})
	case errors.Is(err, syncer.ErrRunning):
		c.JSON(http.StatusConflict, gin.H{"error": err.Error(), "code": "sync_running"})
	case errors.Is(err, store.ErrNotFound):
		c.JSON(http.StatusNotFound, gin.H{"error": err.Error()})
	case errors.Is(err, sheets.ErrToken):
		c.JSON(http.StatusForbidden, gin.H{"error": err.Error(), "code": "bad_token"})
	case errors.Is(err, sheets.ErrAccess):
		c.JSON(http.StatusForbidden, gin.H{"error": err.Error(), "code": "no_access"})
	case errors.Is(err, sheets.ErrScriptOld):
		c.JSON(http.StatusBadGateway, gin.H{"error": err.Error(), "code": "script_old"})
	case errors.Is(err, sheets.ErrScript):
		c.JSON(http.StatusBadGateway, gin.H{"error": err.Error(), "code": "script_setup"})
	default:
		// Sheet/network errors: the message is what the officer needs to see to fix it.
		c.JSON(http.StatusBadGateway, gin.H{"error": err.Error()})
	}
}

func (h syncHandler) getSettings(c *gin.Context) {
	st, err := store.GetSettings(c, h.s.DB)
	if err != nil {
		fail(c, err)
		return
	}
	email, _ := h.s.ClientEmail(c)
	c.JSON(http.StatusOK, gin.H{"settings": st, "clientEmail": email})
}

func (h syncHandler) putSettings(c *gin.Context) {
	var st store.Settings
	if err := c.ShouldBindJSON(&st); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	st, err := h.s.SaveSettings(c, st)
	if errors.Is(err, store.ErrPending) {
		c.JSON(http.StatusConflict, gin.H{"error": err.Error(), "code": "pending_items"})
		return
	}
	if err != nil {
		fail(c, err)
		return
	}
	c.JSON(http.StatusOK, st)
}

// PUT /settings/key — body is the service-account JSON file as-is.
func (h syncHandler) putKey(c *gin.Context) {
	key, err := io.ReadAll(io.LimitReader(c.Request.Body, 64<<10))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	email, err := h.s.SetKey(c, key)
	if err != nil {
		syncFail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"clientEmail": email})
}

// PUT /settings/script-token {token} — the DRT_TOKEN shared with the Apps Script web app.
func (h syncHandler) putScriptToken(c *gin.Context) {
	var req struct {
		Token string `json:"token"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	if err := h.s.SetScriptToken(c, req.Token); err != nil {
		syncFail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

func (h syncHandler) status(c *gin.Context) {
	st, err := h.s.Status(c)
	if err != nil {
		fail(c, err)
		return
	}
	c.JSON(http.StatusOK, st)
}

func (h syncHandler) test(c *gin.Context) {
	title, err := h.s.Test(c)
	if err != nil {
		syncFail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"title": title})
}

func (h syncHandler) pull(c *gin.Context) {
	res, err := h.s.Pull(c)
	if err != nil {
		syncFail(c, err)
		return
	}
	c.JSON(http.StatusOK, res)
}

func (h syncHandler) push(c *gin.Context) {
	push, pull, err := h.s.Sync(c)
	if err != nil {
		syncFail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"push": push, "pull": pull})
}

// POST /sync/reset — setup's last step before its first pull: forget the cached copy of
// the sheet (409 pending_items while changes still wait to be pushed).
func (h syncHandler) reset(c *gin.Context) {
	err := h.s.ClearCache(c)
	if errors.Is(err, store.ErrPending) {
		c.JSON(http.StatusConflict, gin.H{"error": err.Error(), "code": "pending_items"})
		return
	}
	if err != nil {
		fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

func (h syncHandler) resolve(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "bad conflict id"})
		return
	}
	var req struct {
		Keep string `json:"keep"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	if err := h.s.Resolve(c, id, req.Keep); err != nil {
		syncFail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}
