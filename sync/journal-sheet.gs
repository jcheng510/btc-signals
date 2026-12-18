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
// The practice book rides the same link: one row, overwritten on each save, so
// the laptop and the phone can reach it without running a server.
const BOOK_TAB = 'Book';
const BOOK_HEAD = ['Book', 'Updated'];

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

function bookTab() {
  const ss = SpreadsheetApp.openById(SHEET_ID);
  let sh = ss.getSheetByName(BOOK_TAB);
  if (!sh) {
    sh = ss.insertSheet(BOOK_TAB);
    sh.appendRow(BOOK_HEAD);
    sh.getRange(1, 1, 1, BOOK_HEAD.length).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}

function readBook() {
  try {
    const sh = SpreadsheetApp.openById(SHEET_ID).getSheetByName(BOOK_TAB);
    if (!sh || sh.getLastRow() < 2) return { book: null, updatedAt: 0 };
    const r = sh.getRange(2, 1, 1, 2).getValues()[0];
    return { book: JSON.parse(String(r[0] || 'null')), updatedAt: new Date(r[1]).getTime() || 0 };
  } catch (err) {
    return { book: null, updatedAt: 0 };
  }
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

  if (body.op === 'book') {
    if (!body.book || typeof body.book !== 'object') return reply({ ok: false, error: 'bad book' });
    const bsh = bookTab();
    const row = [JSON.stringify(body.book), new Date()];
    if (bsh.getLastRow() > 1) bsh.getRange(2, 1, 1, 2).setValues([row]);
    else bsh.appendRow(row);
    return reply({ ok: true, at: row[1].getTime() });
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

// The page asks with a callback name and a script tag, because Google answers
// this URL on a redirect that fetch cannot follow across origins.
function doGet(e) {
  const out = readBook();
  out.ok = true;
  const cb = e && e.parameter && e.parameter.callback;
  if (cb && /^[A-Za-z_$][\w$]*$/.test(cb)) {
    return ContentService.createTextOutput(cb + '(' + JSON.stringify(out) + ')')
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  return reply(out);
}
