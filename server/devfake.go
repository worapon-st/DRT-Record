package main

import (
	"context"
	"strings"
	"sync"

	"github.com/worapon-st/drt-complain-tracker/server/internal/sheets"
	"github.com/worapon-st/drt-complain-tracker/server/internal/syncer"
)

// fakeSheets (the -fake-sheets dev flag) points a syncer at in-memory sheets shaped like
// the template instead of Google: one per web-app URL or sheet id, kept while the server
// runs, so the setup and sheet-switch screens can be tried without a real sheet. An
// address containing "seed" starts with three records; any other starts empty.
type fakeSheets struct {
	mu sync.Mutex
	m  map[string]*sheets.Fake
}

func (f *fakeSheets) get(key string) *sheets.Fake {
	f.mu.Lock()
	defer f.mu.Unlock()
	if s, ok := f.m[key]; ok {
		return s
	}
	s := devTemplate(strings.Contains(strings.ToLower(key), "seed"))
	f.m[key] = s
	return s
}

func (f *fakeSheets) attach(sy *syncer.Syncer) {
	sy.Connect = func(_ context.Context, _ []byte, id string) (sheets.Client, error) { return f.get(id), nil }
	sy.ConnectScript = func(url, _ string) (sheets.Client, error) { return f.get(url), nil }
}

func devTemplate(seed bool) *sheets.Fake {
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
