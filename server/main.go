package main

import (
	"context"
	"crypto/subtle"
	"flag"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"

	"github.com/gin-gonic/gin"

	"github.com/worapon-st/drt-complain-tracker/server/internal/api"
	"github.com/worapon-st/drt-complain-tracker/server/internal/store"
	"github.com/worapon-st/drt-complain-tracker/server/internal/syncer"
)

func main() {
	dbPath := flag.String("db", "drt.db", "SQLite database path")
	addr := flag.String("addr", "127.0.0.1:0", "listen address (a fixed port for running the frontend in a browser)")
	token := flag.String("token", os.Getenv("DRT_TOKEN"), "per-launch auth token shared with the Tauri shell")
	flag.Parse()

	db, err := store.Open(*dbPath)
	if err != nil {
		log.Fatal(err)
	}
	defer db.Close()

	gin.SetMode(gin.ReleaseMode)
	r := gin.New()
	r.Use(gin.Recovery(), cors(), auth(*token))
	r.GET("/health", func(c *gin.Context) { c.JSON(http.StatusOK, gin.H{"ok": true}) })
	sy := syncer.New(db)
	api.Register(r, db, sy.Kick) // every local write asks for a push straight away
	api.RegisterSync(r, sy)
	go sy.Loop(context.Background())

	// Random free port on loopback only; the shell reads it from the first stdout line.
	ln, err := net.Listen("tcp", *addr)
	if err != nil {
		log.Fatal(err)
	}
	fmt.Printf("PORT=%d\n", ln.Addr().(*net.TCPAddr).Port)
	log.Fatal(http.Serve(ln, r))
}

// Origins of the Tauri webview (prod on Windows / macOS+Linux) and the Vite dev server.
var allowedOrigins = map[string]bool{
	"http://tauri.localhost": true,
	"tauri://localhost":      true,
	"http://localhost:1420":  true,
}

// cors answers preflights (the X-DRT-Token header triggers one) before auth runs.
func cors() gin.HandlerFunc {
	return func(c *gin.Context) {
		if o := c.GetHeader("Origin"); allowedOrigins[o] {
			h := c.Writer.Header()
			h.Set("Access-Control-Allow-Origin", o)
			h.Set("Access-Control-Allow-Headers", "Content-Type, X-DRT-Token")
			h.Set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE")
			h.Set("Vary", "Origin")
		}
		if c.Request.Method == http.MethodOptions {
			c.AbortWithStatus(http.StatusNoContent)
			return
		}
		c.Next()
	}
}

// auth rejects requests without the per-launch token (skipped when no token is set, e.g. local dev).
func auth(token string) gin.HandlerFunc {
	return func(c *gin.Context) {
		if token != "" && subtle.ConstantTimeCompare([]byte(c.GetHeader("X-DRT-Token")), []byte(token)) != 1 {
			c.AbortWithStatus(http.StatusUnauthorized)
			return
		}
		c.Next()
	}
}
