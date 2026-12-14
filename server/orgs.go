package main

import "github.com/worapon-st/drt-complain-tracker/server/internal/store"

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
