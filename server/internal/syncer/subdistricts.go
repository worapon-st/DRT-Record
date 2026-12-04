package syncer

import (
	"context"
	"fmt"

	"github.com/worapon-st/drt-complain-tracker/server/internal/sheets"
	"github.com/worapon-st/drt-complain-tracker/server/internal/store"
)

// defaultSubDistricts is every ตำบล of Nakhon Pathom by อำเภอ (106 in all). When the
// `database` tab has no SubDistrict column yet, ensureLayout writes this list there
// (SubDistrict, with its อำเภอ in SubDistrictOf); after that the sheet's list is used.
var defaultSubDistricts = []struct {
	district string
	names    []string
}{
	{"เมืองนครปฐม", []string{"พระปฐมเจดีย์", "บางแขม", "พระประโทน", "ธรรมศาลา", "ตาก้อง", "มาบแค", "สนามจันทร์", "ดอนยายหอม", "ถนนขาด", "บ่อพลับ", "นครปฐม", "วังตะกู", "หนองปากโลง", "สามควายเผือก", "ทุ่งน้อย", "หนองดินแดง", "วังเย็น", "โพรงมะเดื่อ", "ลำพยา", "สระกะเทียม", "สวนป่าน", "ห้วยจรเข้", "ทัพหลวง", "หนองงูเหลือม", "บ้านยาง"}},
	{"กำแพงแสน", []string{"ทุ่งกระพังโหม", "กระตีบ", "ทุ่งลูกนก", "ห้วยขวาง", "ทุ่งขวาง", "สระสี่มุม", "ทุ่งบัว", "ดอนข่อย", "สระพัฒนา", "ห้วยหมอนทอง", "ห้วยม่วง", "กำแพงแสน", "รางพิกุล", "หนองกระทุ่ม", "วังน้ำเขียว"}},
	{"นครชัยศรี", []string{"นครชัยศรี", "บางกระเบา", "วัดแค", "ท่าตำหนัก", "บางแก้ว", "ท่ากระชับ", "ขุนแก้ว", "ท่าพระยา", "พะเนียด", "บางระกำ", "โคกพระเจดีย์", "ศีรษะทอง", "แหลมบัว", "ศรีมหาโพธิ์", "สัมปทวน", "วัดสำโรง", "ดอนแฝก", "ห้วยพลู", "วัดละมุด", "บางพระ", "บางแก้วฟ้า", "ลานตากฟ้า", "งิ้วราย", "ไทยาวาส"}},
	{"ดอนตูม", []string{"สามง่าม", "ห้วยพระ", "ลำเหย", "ดอนพุทรา", "บ้านหลวง", "ดอนรวก", "ห้วยด้วน", "ลำลูกบัว"}},
	{"สามพราน", []string{"ท่าข้าม", "ทรงคนอง", "หอมเกร็ด", "บางกระทึก", "บางเตย", "สามพราน", "บางช้าง", "ไร่ขิง", "ท่าตลาด", "กระทุ่มล้ม", "คลองใหม่", "ตลาดจินดา", "คลองจินดา", "ยายชา", "บ้านใหม่", "อ้อมใหญ่"}},
	{"บางเลน", []string{"บางเลน", "บางปลา", "บางหลวง", "บางภาษี", "บางระกำ", "บางไทรป่า", "หินมูล", "ไทรงาม", "ดอนตูม", "นิลเพชร", "บัวปากท่า", "คลองนกกระทุง", "นราภิรมย์", "ลำพญา", "ไผ่หูช้าง"}},
	{"พุทธมณฑล", []string{"ศาลายา", "คลองโยง", "มหาสวัสดิ์"}},
}

// subDistrictSetup returns the writes that add the ตำบล list to the `database` tab when it
// has no SubDistrict column yet: SubDistrict and SubDistrictOf (its อำเภอ), after the last
// header in row 1. A sheet that already has the column keeps its own list.
func subDistrictSetup(ctx context.Context, c sheets.Client, st store.Settings) ([]sheets.Range, error) {
	if st.DatabaseTab == "" {
		return nil, nil
	}
	v, err := c.BatchGet(ctx, []string{rng(st.DatabaseTab, "A1:Z1")})
	if err != nil {
		return nil, err
	}
	var head []any
	if len(v) > 0 && len(v[0]) > 0 {
		head = v[0][0]
	}
	for _, h := range head {
		if str(h) == "SubDistrict" {
			return nil, nil
		}
	}
	col := len(head)
	rows := [][]any{{"SubDistrict", "SubDistrictOf"}}
	for _, d := range defaultSubDistricts {
		for _, n := range d.names {
			rows = append(rows, []any{sheets.Text(n), sheets.Text(d.district)})
		}
	}
	a1 := fmt.Sprintf("%s1:%s%d", sheets.ColName(col), sheets.ColName(col+1), len(rows))
	return []sheets.Range{{A1: rng(st.DatabaseTab, a1), Values: rows}}, nil
}
