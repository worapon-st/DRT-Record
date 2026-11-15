package sheets

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
)

// fakeWebApp behaves like an Apps Script deployment: the POST is answered with a 302 to an
// echo URL, which returns the JSON reply on GET.
func fakeWebApp(t *testing.T, handle func(req map[string]any) any) *httptest.Server {
	t.Helper()
	var last []byte
	mux := http.NewServeMux()
	mux.HandleFunc("/exec", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			t.Errorf("exec got %s", r.Method)
		}
		var req map[string]any
		body, _ := io.ReadAll(r.Body)
		if err := json.Unmarshal(body, &req); err != nil {
			t.Fatal(err)
		}
		last, _ = json.Marshal(handle(req))
		http.Redirect(w, r, "/echo", http.StatusFound)
	})
	mux.HandleFunc("/echo", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			t.Errorf("echo got %s", r.Method)
		}
		w.Header().Set("Content-Type", "application/json")
		w.Write(last)
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	return srv
}

func TestScriptClient(t *testing.T) {
	var gotOp []string
	srv := fakeWebApp(t, func(req map[string]any) any {
		if req["token"] != "secret-token-123456" {
			return map[string]any{"ok": false, "code": "unauthorized", "error": "wrong token"}
		}
		gotOp = append(gotOp, req["op"].(string))
		switch req["op"] {
		case "batchGet":
			return map[string]any{"ok": true, "result": [][][]any{{{"KeyID", "ID"}, {"k1", 125, 46037}}, {}}}
		case "title":
			return map[string]any{"ok": true, "result": "DRT-Record"}
		case "batchUpdate":
			data := req["data"].([]any)
			if data[0].(map[string]any)["range"] != "'record'!A6:B6" {
				t.Errorf("batchUpdate data = %v", data)
			}
			return map[string]any{"ok": true, "result": nil}
		}
		return map[string]any{"ok": false, "code": "error", "error": "boom"}
	})
	ctx := context.Background()
	c, _ := NewScript(srv.URL+"/exec", "secret-token-123456")
	v, err := c.BatchGet(ctx, []string{"'record'!A1:B", "'log'!A2:G"})
	if err != nil {
		t.Fatal(err)
	}
	if len(v) != 2 || v[0][1][0] != "k1" || v[0][1][1] != 125.0 || v[0][1][2] != 46037.0 {
		t.Fatalf("batchGet = %#v", v)
	}
	if title, err := c.Title(ctx); err != nil || title != "DRT-Record" {
		t.Fatalf("title = %q, %v", title, err)
	}
	if err := c.BatchUpdate(ctx, []Range{{A1: "'record'!A6:B6", Values: [][]any{{"'k2", "126"}}}}); err != nil {
		t.Fatal(err)
	}
	if err := c.Append(ctx, "'log'!A1:G", nil); err == nil || err.Error() != "apps script: boom" {
		t.Fatalf("append err = %v", err)
	}

	bad, _ := NewScript(srv.URL+"/exec", "wrong")
	if _, err := bad.Title(ctx); !errors.Is(err, ErrAccess) {
		t.Fatalf("wrong token err = %v, want ErrAccess", err)
	}
}

func TestScriptClientSignInPage(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte(`<html><a href="https://accounts.google.com/ServiceLogin">Sign in</a></html>`))
	}))
	defer srv.Close()
	c, _ := NewScript(srv.URL, "secret-token-123456")
	if _, err := c.Title(context.Background()); !errors.Is(err, ErrAccess) {
		t.Fatalf("err = %v, want ErrAccess (web app not shared with Anyone)", err)
	}
}
