// Package export writes the registers as CSV files that Excel opens with Thai intact.
package export

import (
	"encoding/csv"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"

	"github.com/worapon-st/drt-complain-tracker/server/internal/store"
)

// bom makes Excel read the file as UTF-8 instead of the Windows code page.
const bom = "\xEF\xBB\xBF"

// beDate turns YYYY-MM-DD into d/m/BBBB (Buddhist era), the format the sheet uses.
// Anything else is passed through unchanged.
func beDate(iso string) string {
	var y, m, d int
	if len(iso) == 10 {
		if _, err := fmt.Sscanf(iso, "%4d-%2d-%2d", &y, &m, &d); err == nil {
			return fmt.Sprintf("%d/%d/%d", d, m, y+543)
		}
	}
	return iso
}

// cell keeps a value from being run as a formula when the file is opened in a spreadsheet.
func cell(s string) string {
	if s != "" && strings.ContainsRune("=+@\t\r", rune(s[0])) {
		return "'" + s
	}
	if len(s) > 1 && s[0] == '-' && !strings.ContainsRune("0123456789 ", rune(s[1])) {
		return "'" + s
	}
	return s
}

func write(w io.Writer, header []string, rows [][]string) error {
	if _, err := io.WriteString(w, bom); err != nil {
		return err
	}
	cw := csv.NewWriter(w)
	cw.UseCRLF = true
	if err := cw.Write(header); err != nil {
		return err
	}
	for _, r := range rows {
		for i := range r {
			r[i] = cell(r[i])
		}
		if err := cw.Write(r); err != nil {
			return err
		}
	}
	cw.Flush()
	return cw.Error()
}

// Records writes complaint records with the sheet's columns, in Thai.
func Records(w io.Writer, recs []store.Record) error {
	header := []string{"เลขที่", "วันที่รับเรื่อง", "วันที่ลงรับ", "ช่องทาง", "ผู้ร้อง", "ที่อยู่", "ติดต่อ", "ผู้ถูกร้อง", "หัวข้อ", "รายละเอียดเรื่อง",
		"จังหวัด", "อำเภอ", "ตำบล", "ประเภท", "ประเภทย่อย", "สถานะ", "เจ้าหน้าที่ผู้รับผิดชอบ", "หมายเหตุ", "ปักหมุด"}
	rows := make([][]string, len(recs))
	for i, r := range recs {
		rows[i] = []string{r.ID, beDate(r.AcceptDate), beDate(r.ReceiveDate), r.Channel, r.Reporter, r.Address, r.Contact, r.Respondent,
			r.Topic, r.Description, r.Province, r.District, r.SubDistrict, r.Type, r.SubType, r.State, r.Officer, r.Remark, r.Pin}
	}
	return write(w, header, rows)
}

// Docs writes the letters of the report or extra-doc register.
func Docs(w io.Writer, register string, docs []store.Doc) error {
	ref := "สิ่งที่ส่งมาด้วย"
	if register == store.RegReport {
		ref = "เลขที่เรื่องเดิม"
	}
	header := []string{"เลขที่", "วันที่รับหนังสือ", "ลงวันที่", "จาก", "เลขที่หนังสือ", "หัวข้อ", "เรื่อง", ref, "เจ้าหน้าที่", "ปักหมุด"}
	rows := make([][]string, len(docs))
	for i, d := range docs {
		rows[i] = []string{d.ID, beDate(d.AcceptDate), beDate(d.BookDate), d.Sender, d.BookNumber, d.Topic, d.Description, d.Ref, d.Officer, d.Pin}
	}
	return write(w, header, rows)
}

// Save writes a new file named base (plus " (2)", " (3)" … if taken) in dir, and returns its path.
func Save(dir, base string, fill func(io.Writer) error) (string, error) {
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", err
	}
	ext := filepath.Ext(base)
	stem := strings.TrimSuffix(base, ext)
	for n := 1; n < 1000; n++ {
		name := base
		if n > 1 {
			name = fmt.Sprintf("%s (%d)%s", stem, n, ext)
		}
		p := filepath.Join(dir, name)
		f, err := os.OpenFile(p, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o644)
		if os.IsExist(err) {
			continue
		}
		if err != nil {
			return "", err
		}
		if err := fill(f); err != nil {
			f.Close()
			os.Remove(p)
			return "", err
		}
		return p, f.Close()
	}
	return "", fmt.Errorf("too many files named %s in %s", base, dir)
}

// DownloadsDir is the user's Downloads folder.
func DownloadsDir() (string, error) {
	home, err := os.UserHomeDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(home, "Downloads"), nil
}
