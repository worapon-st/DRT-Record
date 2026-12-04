package sheets

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
)

// script is a Client that goes through the Apps Script web app in appscript/Code.gs.
// The web app runs the same Sheets API calls as the service-account client (UNFORMATTED_VALUE
// reads, USER_ENTERED writes), so sync behaves identically over either connection.
type script struct {
	url, token string
	http       *http.Client
}

// NewScript returns a Client for the web app at url (https://script.google.com/macros/s/…/exec).
// token must match the DRT_TOKEN script property.
func NewScript(url, token string) (Client, error) {
	// Apps Script answers a POST with a 302 to script.googleusercontent.com; Go's client
	// follows it with a GET, which is what that echo URL expects.
	return &script{url: url, token: token, http: &http.Client{Timeout: 90 * time.Second}}, nil
}

type scriptReply struct {
	OK     bool            `json:"ok"`
	Result json.RawMessage `json:"result"`
	Code   string          `json:"code"`
	Error  string          `json:"error"`
}

// ErrScript is a web app that is reachable but not set up (no token or Sheets service).
var ErrScript = errors.New("the Apps Script web app isn't set up")

// ErrScriptOld is a web app deployed from an older Code.gs that lacks a call the app needs.
var ErrScriptOld = errors.New("the Apps Script web app runs an older Code.gs")

// ErrToken is a web app that answered but rejected the token: it doesn't equal DRT_TOKEN.
var ErrToken = errors.New("the web app rejected the token")

func (s *script) call(ctx context.Context, op string, args map[string]any, out any) error {
	body := map[string]any{"token": s.token, "op": op}
	for k, v := range args {
		body[k] = v
	}
	b, err := json.Marshal(body)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, s.url, bytes.NewReader(b))
	if err != nil {
		return err
	}
	// text/plain keeps Apps Script from trying to parse the body as a form.
	req.Header.Set("Content-Type", "text/plain;charset=utf-8")
	resp, err := s.http.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 64<<20))
	if err != nil {
		return err
	}
	var r scriptReply
	if err := json.Unmarshal(raw, &r); err != nil {
		// A sign-in page or an Apps Script error page instead of our JSON.
		if resp.StatusCode == http.StatusNotFound || resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden ||
			bytes.Contains(raw, []byte("accounts.google.com")) {
			return fmt.Errorf("%w (%d): deploy the web app with access \"Anyone\" and check its address", ErrAccess, resp.StatusCode)
		}
		return fmt.Errorf("the web app didn't answer with JSON (HTTP %d): %s", resp.StatusCode, snippet(raw))
	}
	if !r.OK {
		switch r.Code {
		case "unauthorized":
			return fmt.Errorf("%w: %w", ErrAccess, ErrToken)
		case "no_token", "no_sheets_service":
			return fmt.Errorf("%w: %s", ErrScript, r.Error)
		case "bad_request":
			if strings.HasPrefix(r.Error, "unknown op") {
				return fmt.Errorf("%w (%s): paste the new appscript/Code.gs and deploy a new version", ErrScriptOld, r.Error)
			}
		}
		return fmt.Errorf("apps script: %s", r.Error)
	}
	if out == nil {
		return nil
	}
	return json.Unmarshal(r.Result, out)
}

func snippet(b []byte) string {
	s := strings.Join(strings.Fields(string(b)), " ")
	if len(s) > 200 {
		s = s[:200] + "…"
	}
	return s
}

type scriptRange struct {
	Range  string  `json:"range"`
	Values [][]any `json:"values"`
}

func (s *script) BatchGet(ctx context.Context, ranges []string) ([][][]any, error) {
	var out [][][]any
	if err := s.call(ctx, "batchGet", map[string]any{"ranges": ranges}, &out); err != nil {
		return nil, err
	}
	if len(out) != len(ranges) {
		return nil, fmt.Errorf("apps script returned %d ranges for %d requested", len(out), len(ranges))
	}
	return out, nil
}

func (s *script) BatchUpdate(ctx context.Context, data []Range) error {
	rs := make([]scriptRange, len(data))
	for i, d := range data {
		rs[i] = scriptRange{Range: d.A1, Values: d.Values}
	}
	return s.call(ctx, "batchUpdate", map[string]any{"data": rs}, nil)
}

func (s *script) Append(ctx context.Context, a1 string, rows [][]any) error {
	return s.call(ctx, "append", map[string]any{"range": a1, "values": rows}, nil)
}

func (s *script) EnsureTab(ctx context.Context, title string, header []any) error {
	return s.call(ctx, "ensureTab", map[string]any{"title": title, "header": header}, nil)
}

func (s *script) EnsureGrid(ctx context.Context, title string, rows, cols int) error {
	return s.call(ctx, "ensureGrid", map[string]any{"title": title, "rows": rows, "cols": cols}, nil)
}

func (s *script) Title(ctx context.Context) (string, error) {
	var t string
	err := s.call(ctx, "title", nil, &t)
	return t, err
}
