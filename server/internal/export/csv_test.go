package export

import (
	"bytes"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/worapon-st/drt-complain-tracker/server/internal/store"
)

func TestRecordsCSV(t *testing.T) {
	var b bytes.Buffer
	err := Records(&b, []store.Record{{ID: "0974/2569", AcceptDate: "2026-01-12", Reporter: "ผู้ร้องทดสอบ",
		Description: "=HYPERLINK(\"x\")", Contact: "-0812", Remark: "บรรทัด 1\nบรรทัด 2, มีจุลภาค"}})
	if err != nil {
		t.Fatal(err)
	}
	s := b.String()
	if !strings.HasPrefix(s, bom+"เลขที่,") {
		t.Errorf("missing BOM or header: %q", s[:20])
	}
	for _, want := range []string{"0974/2569,12/1/2569,", `"'=HYPERLINK(""x"")"`, ",-0812,", "\"บรรทัด 1\r\nบรรทัด 2, มีจุลภาค\""} {
		if !strings.Contains(s, want) {
			t.Errorf("CSV lacks %q:\n%s", want, s)
		}
	}
}

func TestSaveDoesNotOverwrite(t *testing.T) {
	dir := t.TempDir()
	fill := func(s string) func(w io.Writer) error {
		return func(w io.Writer) error { _, err := w.Write([]byte(s)); return err }
	}
	p1, err := Save(dir, "a.csv", fill("one"))
	if err != nil {
		t.Fatal(err)
	}
	p2, err := Save(dir, "a.csv", fill("two"))
	if err != nil {
		t.Fatal(err)
	}
	if filepath.Base(p2) != "a (2).csv" {
		t.Errorf("second file = %s", p2)
	}
	if b, _ := os.ReadFile(p1); string(b) != "one" {
		t.Errorf("first file overwritten: %q", b)
	}
}
