// Journal entries typed in the page land in the "App entries" tab of the journal
// sheet. The page reads that tab back, so a trade typed on the laptop shows up on
// the phone, and the other way round.
//
// Set it up once:
//   1. Open the journal sheet > Extensions > Apps Script.
//   2. Delete what is there, paste this file, Save.
//   3. Deploy > New deployment > Web app.
//        Execute as: Me
//        Who has access: Anyone
//   4. Copy the /exec link and paste it into the Journal's "Sheet sync link" box.
//      On the phone, open the page once with ?sync=<that link> instead of typing it.
//
// Anyone with the link can add a row to this one tab. It cannot read your other
// tabs, and it cannot change anything else in the sheet.

const SHEET_ID = '1-CB3rNj7Uh6Jm_JHLzk0SKkPzTheDW_C4tqCK-QvznI';
const TAB = 'App entries';
const HEAD = ['Date', 'P&L', 'Id', 'Added'];

function tab() {
  const ss = SpreadsheetApp.openById(SHEET_ID);
  let sh = ss.getSheetByName(TAB);
  if (!sh) {
    sh = ss.insertSheet(TAB);
    sh.appendRow(HEAD);
    sh.getRange(1, 1, 1, HEAD.length).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}

function reply(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function doPost(e) {
  let body;
  try {
    body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return reply({ ok: false, error: 'bad body' });
  }

  const sh = tab();
  const last = sh.getLastRow();
  const rows = last > 1 ? sh.getRange(2, 1, last - 1, 3).getValues() : [];
  const date = String(body.d || '').slice(0, 10);
  const pnl = Number(body.pnl);

  if (body.op === 'add') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !isFinite(pnl)) return reply({ ok: false, error: 'bad trade' });
    if (body.id && rows.some(r => String(r[2]) === String(body.id))) return reply({ ok: true, already: true });
    const r = sh.getLastRow() + 1;
    // Text format first, so 2026-12-18 stays the string the page reads back.
    sh.getRange(r, 1).setNumberFormat('@');
    sh.getRange(r, 1, 1, 4).setValues([[date, pnl, String(body.id || ''), new Date()]]);
    return reply({ ok: true });
  }

  if (body.op === 'remove') {
    for (let i = 0; i < rows.length; i++) {
      if (String(rows[i][0]).replace(/^'/, '').slice(0, 10) === date && Number(rows[i][1]) === pnl) {
        sh.deleteRow(i + 2);
        return reply({ ok: true, removed: true });
      }
    }
    return reply({ ok: true, removed: false });
  }

  return reply({ ok: false, error: 'unknown op' });
}

function doGet() {
  return reply({ ok: true, tab: TAB });
}
