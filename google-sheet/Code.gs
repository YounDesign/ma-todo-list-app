// ===== HEURES MESURE - sauvegarde dans Google Sheet =====
// 1) Changez le mot de passe ci-dessous (mettez ce que vous voulez, sans espace).
// 2) Collez le même mot de passe dans l'application.
const TOKEN = 'CHANGEZ-MOI';

const SHEET = 'Données';
const BILAN = 'Bilan';
const HEAD = ['id','Date','Début','Fin','Type','Client','Pièce','Code','Pièces','Heures','Note','Mois','H mesure','H programme'];

function doGet() { return ContentService.createTextOutput('Heures Mesure : le script fonctionne.'); }
function doPost(e) {
  let out;
  try { out = handle_(JSON.parse(e.postData.contents)); }
  catch (err) { out = { ok: false, error: String(err) }; }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

function handle_(p) {
  if (!TOKEN || TOKEN === 'CHANGEZ-MOI') return { ok: false, error: 'token-non-change' };
  if (p.token !== TOKEN) return { ok: false, error: 'token' };
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sh = getSheet_(ss);
    const props = PropertiesService.getScriptProperties();
    const rev = Number(props.getProperty('rev') || 0);
    const n = Math.max(0, sh.getLastRow() - 1);
    if (p.action === 'info') return { ok: true, rev: rev, count: n };
    if (p.action === 'get') return { ok: true, rev: rev, entries: read_(sh, ss) };
    if (p.action === 'replace') {
      const entries = p.entries;
      if (!Array.isArray(entries)) return { ok: false, error: 'format' };
      if (!entries.length && n > 0 && !p.force) return { ok: false, error: 'vide' };
      const mine = (p.rev === null || p.rev === undefined) ? -1 : Number(p.rev);
      if (!p.force && n > 0 && mine !== rev) return { ok: false, error: 'conflict', rev: rev, count: n };
      snapshot_(ss, sh);
      write_(sh, entries);
      props.setProperty('rev', String(rev + 1));
      return { ok: true, rev: rev + 1, count: entries.length };
    }
    return { ok: false, error: 'action' };
  } finally { lock.releaseLock(); }
}

function toMin_(t) { const a = String(t).split(':'); return Number(a[0]) * 60 + Number(a[1]); }
function hours_(s, e) { return Math.round(((toMin_(e) - toMin_(s) + 1440) % 1440) / 60 * 10000) / 10000; }

function getSheet_(ss) {
  let sh = ss.getSheetByName(SHEET);
  if (!sh) sh = ss.insertSheet(SHEET);
  if (sh.getLastRow() < 1) sh.getRange(1, 1, 1, HEAD.length).setValues([HEAD]).setFontWeight('bold');
  if (!ss.getSheetByName(BILAN)) makeBilan_(ss);
  return sh;
}

function makeBilan_(ss) {
  const b = ss.insertSheet(BILAN);
  b.getRange('A1').setFormula("=QUERY('Données'!A1:N,\"select L,G,sum(I),sum(M),sum(N),sum(J) where A is not null group by L,G order by L,G label L 'Mois', G 'Pièce', sum(I) 'Pièces', sum(M) 'H mesure', sum(N) 'H programme', sum(J) 'H total'\",1)");
  b.getRange('G1').setValue('Pièces / heure').setFontWeight('bold');
  b.getRange('G2').setFormula('=ARRAYFORMULA(IF(F2:F="","",IF(F2:F>0,C2:C/F2:F,0)))');
  b.getRange('C2:G').setNumberFormat('0.00');
  b.setFrozenRows(1);
}

function write_(sh, entries) {
  const list = entries.slice().sort(function (a, b) { return (a.date + a.start).localeCompare(b.date + b.start); });
  const rows = list.map(function (e) {
    const d = e.date.split('-').map(Number);
    const h = hours_(e.start, e.end);
    const prog = e.type === 'programme';
    return [e.id, new Date(d[0], d[1] - 1, d[2], 12, 0, 0), e.start, e.end, prog ? 'Programme' : 'Mesure',
      e.client || '', e.piece || '', e.code || '', prog ? 0 : (Number(e.qty) || 0), h, e.note || '',
      e.date.slice(0, 7), prog ? 0 : h, prog ? h : 0];
  });
  sh.clear();
  sh.getRange(1, 1, 1, HEAD.length).setValues([HEAD]).setFontWeight('bold');
  if (rows.length) {
    const n = rows.length;
    sh.getRange(2, 1, n, HEAD.length).setNumberFormat('@');            // texte : évite les conversions automatiques
    sh.getRange(2, 2, n, 1).setNumberFormat('dd/mm/yyyy');
    sh.getRange(2, 9, n, 1).setNumberFormat('0.##');
    sh.getRange(2, 10, n, 1).setNumberFormat('0.00');
    sh.getRange(2, 13, n, 2).setNumberFormat('0.00');
    sh.getRange(2, 1, n, HEAD.length).setValues(rows);
  }
  sh.setFrozenRows(1);
}

function read_(sh, ss) {
  const n = sh.getLastRow() - 1;
  if (n < 1) return [];
  const tz = ss.getSpreadsheetTimeZone();
  const t = function (v) { return v instanceof Date ? Utilities.formatDate(v, tz, 'HH:mm') : String(v); };
  return sh.getRange(2, 1, n, HEAD.length).getValues()
    .filter(function (r) { return r[0] !== ''; })
    .map(function (r) {
      return { id: String(r[0]),
        date: r[1] instanceof Date ? Utilities.formatDate(r[1], tz, 'yyyy-MM-dd') : String(r[1]),
        start: t(r[2]), end: t(r[3]), type: r[4] === 'Programme' ? 'programme' : 'mesure',
        client: String(r[5]), piece: String(r[6]), code: String(r[7]), qty: Number(r[8]) || 0, note: String(r[10]) };
    });
}

// Copie de sécurité : 1 onglet masqué par jour (les 7 derniers jours sont gardés)
function snapshot_(ss, sh) {
  if (sh.getLastRow() < 2) return;
  const name = 'Sauvegarde ' + Utilities.formatDate(new Date(), ss.getSpreadsheetTimeZone(), 'yyyy-MM-dd');
  if (!ss.getSheetByName(name)) {
    const c = sh.copyTo(ss);
    c.setName(name);
    c.hideSheet();
  }
  ss.getSheets().map(function (s) { return s.getName(); })
    .filter(function (nm) { return /^Sauvegarde \d{4}-\d{2}-\d{2}$/.test(nm); })
    .sort().reverse().slice(7)
    .forEach(function (nm) { ss.deleteSheet(ss.getSheetByName(nm)); });
}
