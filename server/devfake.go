package main

import (
	"context"
	"fmt"
	"strings"
	"sync"

	"github.com/worapon-st/drt-complain-tracker/server/internal/sheets"
	"github.com/worapon-st/drt-complain-tracker/server/internal/syncer"
)

// fakeSheets (the -fake-sheets dev flag) points a syncer at in-memory sheets shaped like
// the template instead of Google: one per web-app URL or sheet id, kept while the server
// runs, so the setup and sheet-switch screens can be tried without a real sheet. An
// address containing "seed" starts with sample records for the organization that opened it
// first (สคบ. gets consumer complaints with ผู้ถูกร้อง); any other starts empty.
type fakeSheets struct {
	mu sync.Mutex
	m  map[string]*sheets.Fake
}

func (f *fakeSheets) get(key, org string) *sheets.Fake {
	f.mu.Lock()
	defer f.mu.Unlock()
	if s, ok := f.m[key]; ok {
		return s
	}
	s := devTemplate(strings.Contains(strings.ToLower(key), "seed"), org)
	f.m[key] = s
	return s
}

func (f *fakeSheets) attach(sy *syncer.Syncer, org string) {
	sy.Connect = func(_ context.Context, _ []byte, id string) (sheets.Client, error) { return f.get(id, org), nil }
	sy.ConnectScript = func(url, _ string) (sheets.Client, error) { return f.get(url, org), nil }
}

func devTemplate(seed bool, org string) *sheets.Fake {
	f := sheets.NewFake()
	rec := []string{"KeyID", "ID", "Key", "AcceptDate", "ReceiveDate", "Channel", "Reporter", "Adress", "Contact",
		"Description", "District", "Type", "SubType", "State", "Officer", "Remark", "Pin", "Topic"}
	for i, h := range rec {
		f.Set("record", 4, i, h)
	}
	doc := []string{"KeyID", "ID", "AcceptDate", "BookDate", "Sender", "BookNumber", "Description", "Ref", "Officer", "Pin", "Topic"}
	for _, tab := range []string{"report", "extra-doc"} {
		for i, h := range doc {
			f.Set(tab, 0, i, h)
		}
	}
	f.Set("database", 0, 0, "Type")
	f.Set("database", 0, 1, "Officer")
	if seed && org == "ocpb" {
		seedOCPB(f)
		return f
	}
	if seed {
		f.Set("database", 1, 0, "ประเภทจากชีต")
		for i, r := range [][]any{
			{"R1", "0001/2569", "", "02-01-2026", "", "", "ผู้ร้องหนึ่ง", "", "", "เรื่องจากชีตหนึ่ง", "เมืองนครปฐม", "ประเภทจากชีต", "", "รอรับเรื่อง"},
			{"R2", "0002/2569", "", "05-01-2026", "", "", "ผู้ร้องสอง", "", "", "เรื่องจากชีตสอง", "สามพราน", "ประเภทจากชีต", "", "ยุติ"},
			{"R3", "0003/2569", "", "09-01-2026", "", "", "ผู้ร้องสาม", "", "", "เรื่องจากชีตสาม", "บางเลน", "ประเภทจากชีต", "", "ระหว่างดำเนินการ"},
		} {
			for c, v := range r {
				f.Set("record", 5+i, c, v)
			}
		}
	}
	return f
}

// seedOCPB fills a สคบ. sample sheet: its lists and twelve consumer complaints, some from
// other provinces (AH) and each with a made-up ผู้ถูกร้อง (AI). Names are invented.
func seedOCPB(f *sheets.Fake) {
	// the database tab holds the same lists a new สคบ. database starts with (orgs.go)
	sd := seeds["ocpb"]
	var subs []string
	for _, t := range sd.Types {
		subs = append(subs, sd.SubTypes[t]...)
	}
	for c, l := range [][]string{sd.Types, sd.Lists["Officer"], subs, sd.Lists["Channel"]} {
		if c >= 2 {
			f.Set("database", 0, c, []string{"", "", "SubType", "Channel"}[c])
		}
		for i, v := range l {
			f.Set("database", 1+i, c, v)
		}
	}
	sub := []string{"เครื่องใช้ไฟฟ้า", "สั่งซื้อออนไลน์ไม่ได้รับของ", "", "อาคารชุด", "สถานออกกำลังกาย", "โฆษณาเกินจริง",
		"ท่องเที่ยวและที่พัก", "เครื่องใช้ไฟฟ้า", "ขายตรง", "ฉลากไม่ถูกต้อง", "", "บ้านจัดสรร"}
	for i, r := range [][]any{
		{"0001/2569", "06-01-2026", "สายด่วน 1166", "นางสาวสุดา ทดสอบ", "โทรศัพท์มือถือเปิดไม่ติดหลังซื้อ 3 วัน", "เมืองนครปฐม", "สินค้า", "ยุติ", "นางสาวกนกพร ใจดี", "", "ร้านสมมติโฟน"},
		{"0002/2569", "09-01-2026", "เว็บไซต์", "นายสมชาย ตัวอย่าง", "สั่งรองเท้าออนไลน์ ได้ของไม่ตรงปก", "", "ขายตรงและขายออนไลน์", "ระหว่างดำเนินการ", "นายธนวัฒน์ มั่นคง", "ราชบุรี", "ร้านค้าออนไลน์ตัวอย่าง"},
		{"0003/2569", "14-01-2026", "ยื่นด้วยตนเอง", "นางมาลัย ทดลอง", "ผู้รับเหมาทิ้งงานต่อเติมบ้าน ไม่คืนเงินมัดจำ", "สามพราน", "บริการ", "ระหว่างดำเนินการ", "นางสาวพิมพ์ชนก แสงทอง", "", "หจก. ช่างสมมติ"},
		{"0004/2569", "20-01-2026", "สายด่วน 1166", "นายวิชัย ตัวอย่าง", "คอนโดส่งมอบล่าช้ากว่าสัญญา 8 เดือน", "", "อสังหาริมทรัพย์", "รอรับเรื่อง", "", "กรุงเทพมหานคร", "บริษัท ตัวอย่างเรสซิเดนซ์ จำกัด"},
		{"0005/2569", "27-01-2026", "แอปพลิเคชัน", "นางสาวอรทัย ทดสอบ", "ยกเลิกสมาชิกฟิตเนสแล้วยังถูกตัดบัตร", "เมืองนครปฐม", "สัญญา", "ยุติ", "นายวีรยุทธ ศรีสุข", "", "ฟิตเนสสมมติ"},
		{"0006/2569", "03-02-2026", "ไปรษณีย์", "นายประยุทธ ทดลอง", "อาหารเสริมโฆษณาเกินจริงว่ารักษาโรคได้", "นครชัยศรี", "โฆษณาและฉลาก", "ระหว่างดำเนินการ", "นางสาวกนกพร ใจดี", "", "บริษัท สมมติเฮลท์ จำกัด"},
		{"0007/2569", "11-02-2026", "เว็บไซต์", "นางสาวจันทร์เพ็ญ ตัวอย่าง", "ซื้อแพ็กเกจทัวร์ แล้วบริษัทยกเลิกไม่คืนเงิน", "", "บริการ", "รอรับเรื่อง", "", "สุพรรณบุรี", "ทัวร์ตัวอย่าง"},
		{"0008/2569", "18-02-2026", "สายด่วน 1166", "นายเอกชัย ทดสอบ", "ตู้เย็นรับประกัน 1 ปี แต่ศูนย์ไม่ยอมซ่อม", "กำแพงแสน", "สินค้า", "ระหว่างดำเนินการ", "นายธนวัฒน์ มั่นคง", "", "ร้านเครื่องใช้ไฟฟ้าสมมติ"},
		{"0009/2569", "02-03-2026", "ยื่นด้วยตนเอง", "นางบุญมี ทดลอง", "ถูกชักชวนลงทุนขายตรง สินค้าเก็บค้างไม่รับคืน", "บางเลน", "ขายตรงและขายออนไลน์", "ยุติ", "นางสาวพิมพ์ชนก แสงทอง", "", "บริษัท ตัวอย่างเน็ตเวิร์ก จำกัด"},
		{"0010/2569", "10-03-2026", "แอปพลิเคชัน", "นายกิตติ ตัวอย่าง", "ฉลากขนมไม่มีวันหมดอายุ", "ดอนตูม", "โฆษณาและฉลาก", "รอรับเรื่อง", "", "", "โรงงานขนมสมมติ"},
		{"0011/2569", "17-03-2026", "สายด่วน 1166", "นางสาวรัตนา ทดสอบ", "สัญญาเช่ารถมีค่าปรับที่ไม่ได้แจ้ง", "", "สัญญา", "ระหว่างดำเนินการ", "นายวีรยุทธ ศรีสุข", "นนทบุรี", "รถเช่าตัวอย่าง"},
		{"0012/2569", "24-03-2026", "เว็บไซต์", "นายสุรชัย ทดลอง", "ซื้อที่ดินจัดสรร ถนนส่วนกลางไม่ได้ทำตามโฆษณา", "พุทธมณฑล", "อสังหาริมทรัพย์", "รอรับเรื่อง", "", "", "หมู่บ้านสมมติวิลล์"},
	} {
		// ID, AcceptDate, Channel, Reporter, Description, District, Type, State, Officer, Province, Respondent
		row := 5 + i
		for c, v := range map[int]any{1: r[0], 3: r[1], 5: r[2], 6: r[3], 9: r[4], 10: r[5], 11: r[6], 13: r[7], 14: r[8], 17: r[4], 33: r[9], 34: r[10]} {
			f.Set("record", row, c, v)
		}
		f.Set("record", row, 0, fmt.Sprintf("O%04d", i+1))
		f.Set("record", row, 12, sub[i])
	}
}
