package main

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"io"
	"net/http"
	"strings"

	"github.com/worapon-st/drt-complain-tracker/server/internal/store"
)

// orgs are the organizations this app keeps records for; the first is the default.
// ศูนย์ดำรงธรรม (drt) and สำนักงานคณะกรรมการคุ้มครองผู้บริโภค (ocpb).
var orgs = []string{"drt", "ocpb"}

// seeds are sample lists for an organization's empty database, until its sheet's own
// lists arrive. ศูนย์ดำรงธรรม gets its lists from its sheet.
var seeds = map[string]store.Seed{
	"ocpb": {
		Types: []string{"สินค้า", "บริการ", "อสังหาริมทรัพย์", "สัญญา", "โฆษณาและฉลาก", "ขายตรงและขายออนไลน์"},
		SubTypes: map[string][]string{
			"สินค้า":              {"อาหารและเครื่องดื่ม", "เครื่องใช้ไฟฟ้า", "รถยนต์และจักรยานยนต์", "เครื่องสำอาง"},
			"บริการ":              {"ขนส่งและการเดินทาง", "ท่องเที่ยวและที่พัก", "ความงามและสุขภาพ", "โทรศัพท์และอินเทอร์เน็ต"},
			"อสังหาริมทรัพย์":     {"บ้านจัดสรร", "อาคารชุด"},
			"สัญญา":               {"เช่าซื้อ", "สินเชื่อและบัตรเครดิต", "สถานออกกำลังกาย"},
			"โฆษณาและฉลาก":        {"โฆษณาเกินจริง", "ฉลากไม่ถูกต้อง"},
			"ขายตรงและขายออนไลน์": {"ขายตรง", "สั่งซื้อออนไลน์ไม่ได้รับของ"},
		},
		Lists: map[string][]string{
			"Officer": {"นางสาวกนกพร ใจดี", "นายธนวัฒน์ มั่นคง", "นางสาวพิมพ์ชนก แสงทอง", "นายวีรยุทธ ศรีสุข"},
			"Channel": {"สายด่วน 1166", "เว็บไซต์", "ยื่นด้วยตนเอง", "ไปรษณีย์", "แอปพลิเคชัน"},
		},
	},
}

// orgLabels prefix the CSV files an organization exports, so the two never get mixed up.
var orgLabels = map[string]string{"drt": "", "ocpb": "สคบ_"}

// sheetTaken stops one organization from connecting to the sheet (or Apps Script web app)
// another organization already uses: both would then push into the same tabs and mix their
// records and เลขที่. It reads the PUT /settings body and puts it back for the handler.
func sheetTaken(r *http.Request, org string, dbs map[string]*sql.DB) string {
	body, err := io.ReadAll(io.LimitReader(r.Body, 1<<20))
	r.Body = io.NopCloser(bytes.NewReader(body))
	if err != nil {
		return ""
	}
	var in store.Settings
	if json.Unmarshal(body, &in) != nil {
		return "" // the handler answers a bad body itself
	}
	id, _ := in.SheetID()
	script := strings.TrimSpace(in.ScriptURL)
	for other, db := range dbs {
		if other == org {
			continue
		}
		st, err := store.GetSettings(r.Context(), db)
		if err != nil {
			continue
		}
		oid, _ := st.SheetID()
		if (id != "" && id == oid) || (script != "" && script == strings.TrimSpace(st.ScriptURL)) {
			return "ชีตนี้ใช้กับอีกหน่วยงานอยู่แล้ว — แต่ละหน่วยงานต้องใช้ชีตของตัวเอง (ทำสำเนาจากแม่แบบ) ไม่อย่างนั้นข้อมูลสองหน่วยงานจะปนกัน"
		}
	}
	return ""
}
