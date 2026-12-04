/**
 * DRT Complain Tracker — web app for reading and writing this spreadsheet by URL.
 *
 * The desktop app sends every sheet read and write here instead of using a service-account
 * key. Each request carries a token; it must equal the DRT_TOKEN script property.
 * The calls are the same Sheets API calls the app makes with a service account, so the
 * data comes back in exactly the same shape (unformatted values, dates as serial numbers).
 *
 * Setup (see appscript/README.md for the steps with screenshots-free detail):
 *   1. Open the spreadsheet → Extensions → Apps Script. Paste this file as Code.gs.
 *   2. Services (+) → Google Sheets API → Add. (Or replace appsscript.json with the one here.)
 *   3. Project Settings → Script properties → add DRT_TOKEN = the token shown in the app's Settings.
 *   4. Deploy → New deployment → Web app: Execute as "Me", Who has access "Anyone".
 *   5. Copy the web app URL (…/exec) into the app's Settings.
 *
 * Request:  POST {token, op, ...args} as JSON.
 * Response: {ok: true, result} or {ok: false, code, error}.
 */

const VERSION = 2;

function doPost(e) {
  let req;
  try {
    req = JSON.parse(e.postData.contents);
  } catch (err) {
    return reply_({ ok: false, code: 'bad_request', error: 'the request body is not JSON' });
  }

  // Trimmed: a space pasted into Script properties must not lock every device out.
  const expected = (PropertiesService.getScriptProperties().getProperty('DRT_TOKEN') || '').trim();
  if (!expected) {
    return reply_({ ok: false, code: 'no_token', error: 'add the DRT_TOKEN script property (Project Settings → Script properties)' });
  }
  if (typeof req.token !== 'string' || !sameText_(req.token, expected)) {
    return reply_({ ok: false, code: 'unauthorized', error: 'wrong token' });
  }
  if (typeof Sheets === 'undefined') {
    return reply_({ ok: false, code: 'no_sheets_service', error: 'add the Google Sheets API service to this Apps Script project (Services → +)' });
  }

  const op = OPS[req.op];
  if (!op) {
    return reply_({ ok: false, code: 'bad_request', error: 'unknown op: ' + req.op });
  }
  try {
    return reply_({ ok: true, result: op(req) });
  } catch (err) {
    return reply_({ ok: false, code: 'error', error: String((err && err.message) || err) });
  }
}

/** A plain GET only says the web app is alive; it never returns sheet data. */
function doGet() {
  return reply_({ ok: true, app: 'drt-complain-tracker', version: VERSION });
}

const OPS = {
  /** ranges: A1 strings → one array of rows per range (trailing empty cells omitted). */
  batchGet: function (req) {
    const resp = Sheets.Spreadsheets.Values.batchGet(sheetId_(), {
      ranges: req.ranges,
      valueRenderOption: 'UNFORMATTED_VALUE',
      dateTimeRenderOption: 'SERIAL_NUMBER',
      majorDimension: 'ROWS',
    });
    const got = resp.valueRanges || [];
    return req.ranges.map(function (_, i) {
      return (got[i] && got[i].values) || [];
    });
  },

  /** data: [{range, values}] → written in one request, parsed as if typed (USER_ENTERED). */
  batchUpdate: function (req) {
    Sheets.Spreadsheets.Values.batchUpdate({
      valueInputOption: 'USER_ENTERED',
      data: req.data.map(function (d) {
        return { range: d.range, values: d.values, majorDimension: 'ROWS' };
      }),
    }, sheetId_());
    return null;
  },

  /** range, values → rows added after the table at range. */
  append: function (req) {
    Sheets.Spreadsheets.Values.append({ values: req.values }, sheetId_(), req.range, {
      valueInputOption: 'USER_ENTERED',
      insertDataOption: 'INSERT_ROWS',
    });
    return null;
  },

  /** title, header → creates the tab with header in row 1 if it doesn't exist. */
  ensureTab: function (req) {
    const id = sheetId_();
    const ss = Sheets.Spreadsheets.get(id, { fields: 'sheets.properties.title' });
    const exists = (ss.sheets || []).some(function (s) {
      return s.properties.title === req.title;
    });
    if (exists) return null;
    Sheets.Spreadsheets.batchUpdate({ requests: [{ addSheet: { properties: { title: req.title } } }] }, id);
    Sheets.Spreadsheets.Values.update({ values: [req.header] }, id, quoteTab_(req.title) + '!A1', {
      valueInputOption: 'USER_ENTERED',
    });
    return null;
  },

  /** title, rows, cols → grows the tab to at least rows × cols (0 = leave that side). Writes
   *  past a tab's grid fail, and a new tab or copy of the template can be smaller than the app needs. */
  ensureGrid: function (req) {
    const id = sheetId_();
    const ss = Sheets.Spreadsheets.get(id, { fields: 'sheets.properties(sheetId,title,gridProperties)' });
    const sh = (ss.sheets || []).filter(function (s) { return s.properties.title === req.title; })[0];
    if (!sh) throw new Error('the sheet has no tab ' + req.title);
    const p = sh.properties, g = p.gridProperties || {}, reqs = [];
    if (req.rows > (g.rowCount || 0)) {
      reqs.push({ appendDimension: { sheetId: p.sheetId, dimension: 'ROWS', length: req.rows - (g.rowCount || 0) } });
    }
    if (req.cols > (g.columnCount || 0)) {
      reqs.push({ appendDimension: { sheetId: p.sheetId, dimension: 'COLUMNS', length: req.cols - (g.columnCount || 0) } });
    }
    if (reqs.length) Sheets.Spreadsheets.batchUpdate({ requests: reqs }, id);
    return null;
  },

  title: function () {
    return Sheets.Spreadsheets.get(sheetId_(), { fields: 'properties.title' }).properties.title;
  },
};

/** The spreadsheet this script is bound to, or SHEET_ID for a standalone script. */
function sheetId_() {
  const id = PropertiesService.getScriptProperties().getProperty('SHEET_ID');
  return id || SpreadsheetApp.getActiveSpreadsheet().getId();
}

function quoteTab_(name) {
  return "'" + String(name).replace(/'/g, "''") + "'";
}

/** Compares without stopping at the first difference, so timing doesn't reveal the token. */
function sameText_(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function reply_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
