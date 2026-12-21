/**
 * YouNote — API Google Apps Script
 * ---------------------------------------
 * Ce script est attaché à ton Google Sheet (Extensions → Apps Script).
 * Il lit/écrit les mêmes colonnes que l'app Streamlit : les deux restent compatibles.
 *
 * Propriétés du script à renseigner (⚙️ Paramètres du projet → Propriétés du script) :
 *   APP_PASSWORD  (obligatoire) mot de passe de l'app
 *   CALENDAR_ID   (optionnel)   identifiant du Google Agenda (le même que dans Streamlit)
 *   APP_URL       (optionnel)   adresse de la PWA (ouverte quand on touche une notification)
 *   RAPPEL_EMAIL  (optionnel)   ton adresse : destinataire des e-mails « m'envoyer » et des rappels
 *   MAIL_ALLOWED  (optionnel)   autres adresses autorisées pour les modèles d'e-mails (séparées par des virgules)
 *   SHEET_NAME    (optionnel)   nom de l'onglet (par défaut : le premier onglet)
 *   SHEET_ID      (optionnel)   seulement si le script n'est PAS attaché au Sheet
 *
 * Après avoir collé ce code :
 *   1. Exécute « testerConfiguration » une fois (autorise l'accès au Sheet, à l'Agenda, à Internet).
 *   2. Exécute « testerSauvegarde » une fois (autorise Drive pour les sauvegardes du fichier entier).
 *   3. Déployer → Nouveau déploiement → Application Web
 *      (Exécuter en tant que : Moi, Accès : Tout le monde).
 */

const COLS = ['id', 'status', 'date_archive', 'image_b64', 'notif_sent', 'gros_titre', 'titre',
  'echeance', 'contenu', 'type', 'cal_event_id', 'google_type', 'compteur_relance',
  'liste', 'cree_le', 'recurrence', 'epingle', 'ordre']; // recurrence : '' | daily | weekdays | weekly | biweekly | monthly | yearly
// liste : '' (note) | 'long' (liste long terme) | 'jour' (note du jour)
const LISTES = ['long', 'jour'];
const RECURRENCES = ['daily', 'weekdays', 'weekly', 'biweekly', 'monthly', 'yearly'];
const VERSION = 10; // l'app compare ce numéro pour t'avertir si Apps Script n'est pas à jour
const TZ = 'Europe/Paris';
const DAY_TYPE = 'Tâche (Journée)';
const HOUR_TYPE = 'Événement (Heure)';
const MAX_IMAGE_CHARS = 49000; // une cellule Google Sheets accepte 50 000 caractères max

// ---------------------------------------------------------------------------
// Point d'entrée HTTP
// ---------------------------------------------------------------------------

function doGet() {
  return json_({ ok: true, app: 'YouNote API', info: "L'API fonctionne. L'app utilise des requêtes POST." });
}

function doPost(e) {
  let req;
  try {
    req = JSON.parse(e.postData.contents);
  } catch (err) {
    return json_({ ok: false, error: 'Requête illisible' });
  }
  const pwd = prop_('APP_PASSWORD');
  if (!pwd) return json_({ ok: false, error: "APP_PASSWORD n'est pas configuré dans les propriétés du script" });
  if (req.password !== pwd) return json_({ ok: false, code: 'auth', error: 'Mot de passe incorrect' });

  try {
    const fn = ACTIONS[req.action];
    if (!fn) throw new Error('Action inconnue : ' + req.action);
    // Une opération envoyée deux fois (réponse perdue, réseau coupé) n'est exécutée qu'une fois.
    const cache = CacheService.getScriptCache();
    const key = req.opId ? 'op:' + String(req.opId).slice(0, 80) : '';
    if (key) {
      const done = cache.get(key);
      if (done) return ContentService.createTextOutput(done).setMimeType(ContentService.MimeType.JSON);
    }
    const out = JSON.stringify(Object.assign({ ok: true }, fn(req)));
    if (key && out.length < 90000) cache.put(key, out, 21600);
    return ContentService.createTextOutput(out).setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    console.error(err);
    return json_({ ok: false, error: String((err && err.message) || err) });
  }
}

const ACTIONS = {
  ping: () => ({ now: nowStr_(), version: VERSION }),

  /** Toute la liste, sans les photos (pour que ce soit léger et rapide). */
  list: () => withLock_(() => {
    const t = table_();
    ensureIds_(t);
    const items = [];
    t.values.forEach(r => {
      const o = rowObj_(t, r);
      if (!o.gros_titre && !o.titre) return;
      items.push(public_(o));
    });
    return { items: items, journal: journalRows_(), mails: mailRows_(), version: VERSION, modules: modulesConfig_(), calendar: prop_('CALENDAR_ID') || Session.getEffectiveUser().getEmail(), now: nowStr_() };
  }),

  /** La photo d'un élément, chargée seulement quand on la demande. */
  image: (req) => {
    const t = table_();
    const i = find_(t, req.id);
    return { id: String(req.id), image_b64: rowObj_(t, t.values[i]).image_b64 };
  },

  /** Création (sans id) ou modification (avec id). */
  save: (req) => withLock_(() => {
    const t = table_();
    const it = req.item || {};
    const gt = String(it.gros_titre || '').trim();
    const ti = String(it.titre || '').trim();
    if (!gt || !ti) throw new Error('Dossier et Titre obligatoires');
    const ech = normDate_(it.echeance);
    const fields = {
      gros_titre: gt,
      titre: ti,
      contenu: String(it.contenu || ''),
      echeance: ech,
      type: ech ? 'Task' : 'Note',
      google_type: it.google_type === DAY_TYPE ? DAY_TYPE : HOUR_TYPE,
    };
    if (it.recurrence !== undefined) fields.recurrence = ech && RECURRENCES.indexOf(it.recurrence) !== -1 ? it.recurrence : '';
    if (ech) fields.liste = ''; // une tâche datée n'est dans aucune liste
    else if (it.liste !== undefined) fields.liste = LISTES.indexOf(it.liste) !== -1 ? it.liste : '';
    if (it.image_b64 !== undefined && it.image_b64 !== null) {
      const img = String(it.image_b64);
      if (img.length > MAX_IMAGE_CHARS) throw new Error('Photo trop lourde');
      fields.image_b64 = img;
    }

    if (it.id) {
      const i = find_(t, it.id);
      const cur = rowObj_(t, t.values[i]);
      const next = Object.assign({}, cur, fields);
      if (cur.echeance !== next.echeance) next.notif_sent = '';
      if (next.liste === 'jour' && !next.cree_le) next.cree_le = nowStr_();
      next.cal_event_id = syncCalendar_(next);
      writeRow_(t, i, next);
      return { item: public_(next) };
    }

    const next = Object.assign(blank_(), fields, {
      id: String(nextId_(t)), status: 'En cours', compteur_relance: '0', cree_le: nowStr_(),
    });
    next.cal_event_id = syncCalendar_(next);
    appendRow_(t, next);
    return { item: public_(next) };
  }),

  complete: (req) => mutate_(req.id, o => {
    o.status = 'Terminé';
    o.date_archive = /^\d{4}-\d{2}-\d{2}$/.test(req.today || '') ? req.today : Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
  }),

  restore: (req) => mutate_(req.id, o => {
    o.status = 'En cours';
    o.date_archive = '';
  }),

  /** Report rapide : J+n à 08:00, compteur de reports +1 (comme dans Streamlit). */
  reschedule: (req) => mutate_(req.id, o => {
    if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/.test(req.to || '')) { // report à une date et heure précises
      o.echeance = req.to.length === 16 ? req.to + ':00' : req.to;
      o.type = 'Task';
      o.notif_sent = '';
      o.compteur_relance = String((parseInt(parseFloat(o.compteur_relance), 10) || 0) + 1);
      return;
    }
    const days = Math.max(0, parseInt(req.days, 10) || 1);
    const base = /^\d{4}-\d{2}-\d{2}$/.test(req.today || '') ? Utilities.parseDate(req.today + ' 12:00:00', TZ, 'yyyy-MM-dd HH:mm:ss') : new Date();
    const d = new Date(base.getTime() + days * 86400000);
    o.echeance = Utilities.formatDate(d, TZ, 'yyyy-MM-dd') + ' 08:00:00';
    o.type = 'Task';
    o.notif_sent = '';
    o.compteur_relance = String((parseInt(parseFloat(o.compteur_relance), 10) || 0) + 1);
  }),

  // ----- Journal du soir (un onglet « Journal » du Sheet, une ligne par date) -----
  // coucher_reel = heure d'endormissement. Un envoi partiel (check-up du matin) ne touche que les champs envoyés.
  journal_save: (req) => withLock_(() => {
    const e = req.entry || {};
    const date = String(e.date || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Date invalide');
    const a = auxTable_('Journal', JOURNAL_COLS, JOURNAL_FMT);
    const cur = a.rows.find(r => r.date === date) || {};
    const o = Object.assign({}, cur, { date: date, maj: nowStr_() });
    const set = (k, v) => { if (e[k] !== undefined) o[k] = v; };
    ['humeur', 'fatigue', 'lever', 'stress', 'precipitation', 'travail'].forEach(k => {
      const n = parseInt(e[k], 10);
      set(k, n >= 1 && n <= 5 ? String(n) : '');
    });
    ['coucher_prevu', 'coucher_reel', 'reveil', 'sortie_lit', 'eveil'].forEach(k => {
      set(k, /^\d{2}:\d{2}$/.test(String(e[k] || '')) ? e[k] : '');
    });
    ['cauchemar', 'panique'].forEach(k => set(k, ['0', '1'].indexOf(String(e[k])) !== -1 ? String(e[k]) : ''));
    set('vacances', String(e.vacances) === '1' ? '1' : '');
    set('sans_reveil', String(e.sans_reveil) === '1' ? '1' : '');
    if (o.sans_reveil === '1') o.reveil = ''; // pas de réveil = pas d'heure de réveil sonné
    set('commentaire', String(e.commentaire || '').slice(0, 5000));
    auxUpsert_(a, 'date', o);
    return { entry: o };
  }),

  journal_delete: (req) => withLock_(() => {
    auxDelete_(auxTable_('Journal', JOURNAL_COLS, JOURNAL_FMT), 'date', String(req.date));
    return { date: String(req.date) };
  }),

  // ----- Modèles d'e-mails et envoi -----
  mail_save: (req) => withLock_(() => {
    const m = req.mail || {};
    const o = {
      id: String(m.id || Utilities.getUuid()).slice(0, 40),
      nom: String(m.nom || '').trim().slice(0, 80),
      to: String(m.to || 'moi').trim().slice(0, 200) || 'moi',
      sujet: String(m.sujet || '').slice(0, 300),
      corps: String(m.corps || '').slice(0, 20000),
      photo: m.photo === '0' ? '0' : '1', // joindre la photo de la note
    };
    if (!o.nom) throw new Error('Le modèle doit avoir un nom');
    auxUpsert_(auxTable_('Mails', MAIL_COLS, {}), 'id', o);
    return { mail: o };
  }),

  mail_delete: (req) => withLock_(() => {
    auxDelete_(auxTable_('Mails', MAIL_COLS, {}), 'id', String(req.id));
    return { id: String(req.id) };
  }),

  mail_send: (req) => {
    const me = ownEmail_();
    const want = String(req.to || 'moi').trim();
    const allowed = [me].concat(String(prop_('MAIL_ALLOWED') || '').split(',').map(s => s.trim()).filter(Boolean));
    const to = want.toLowerCase() === 'moi' ? me : want;
    if (!to) throw new Error("Adresse introuvable : renseigne RAPPEL_EMAIL dans les propriétés du script");
    if (allowed.map(s => s.toLowerCase()).indexOf(to.toLowerCase()) === -1) {
      throw new Error('Destinataire non autorisé : ajoute-le dans la propriété MAIL_ALLOWED');
    }
    const subject = String(req.subject || '(sans objet)').slice(0, 300);
    // photo de la note en pièce jointe (envoyée par l'app, ou lue dans le Sheet à partir de l'id)
    let b64 = String(req.image_b64 || '');
    if (!b64 && req.itemId) {
      try { const t = table_(); b64 = String(rowObj_(t, t.values[find_(t, req.itemId)]).image_b64 || ''); } catch (e) { b64 = ''; }
    }
    const attachments = [];
    if (b64.length > 100 && b64.length < 200000) {
      attachments.push(Utilities.newBlob(Utilities.base64Decode(b64), 'image/jpeg', 'photo.jpg'));
    }
    MailApp.sendEmail({ to: to, subject: subject, body: String(req.body || '').trim() || '(message vide)', name: 'YouNote', attachments: attachments });
    return { sent: to, photo: attachments.length > 0, quota: MailApp.getRemainingDailyQuota() };
  },

  // ----- Modules côté serveur : récap e-mail et sauvegarde (déclencheurs Apps Script) -----
  modules_save: (req) => withLock_(() => {
    const c = normModules_(req.config || {});
    PropertiesService.getScriptProperties().setProperty('MODULES', JSON.stringify(c));
    syncTriggers_(c);
    return { modules: c };
  }),

  recap_send: (req) => {
    const to = ownEmail_();
    if (!to) throw new Error('Adresse introuvable : renseigne RAPPEL_EMAIL dans les propriétés du script');
    const r = recap_(req.kind === 'matin' ? 'matin' : 'soir');
    MailApp.sendEmail({ to: to, subject: r.subject, body: r.body, name: 'YouNote' });
    return { sent: to };
  },

  // Ordre manuel de tâches qui ont exactement la même échéance (glisser-déposer dans l'app)
  reorder: (req) => withLock_(() => {
    const t = table_();
    const ids = (req.ids || []).map(String).slice(0, 200);
    ids.forEach((id, k) => {
      const i = t.values.findIndex(r => cell_(r[t.idx.id], 'id') === id);
      if (i === -1) return;
      const rng = t.sh.getRange(i + 2, t.idx.ordre + 1);
      rng.setNumberFormat('@');
      rng.setValue(String(k + 1));
    });
    return { ids: ids };
  }),

  pin: (req) => mutate_(req.id, o => { o.epingle = req.pinned ? '1' : ''; }),

  backup_now: () => faireSauvegarde_(modulesConfig_().backup.format),

  delete: (req) => withLock_(() => {
    const t = table_();
    const i = find_(t, req.id);
    const o = rowObj_(t, t.values[i]);
    const calId = prop_('CALENDAR_ID');
    if (calId && clean_(o.cal_event_id)) deleteEvent_(calId, clean_(o.cal_event_id));
    t.sh.deleteRow(i + 2);
    return { id: String(req.id) };
  }),
};

function mutate_(id, change) {
  return withLock_(() => {
    const t = table_();
    const i = find_(t, id);
    const o = rowObj_(t, t.values[i]);
    change(o);
    o.cal_event_id = syncCalendar_(o);
    writeRow_(t, i, o);
    return { item: public_(o) };
  });
}

// ---------------------------------------------------------------------------
// Google Sheet
// ---------------------------------------------------------------------------

function sheet_() {
  const id = prop_('SHEET_ID');
  const ss = id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error('Sheet introuvable : attache le script au Sheet ou renseigne SHEET_ID');
  const name = prop_('SHEET_NAME');
  const sh = name ? ss.getSheetByName(name) : ss.getSheets()[0];
  if (!sh) throw new Error('Onglet introuvable : ' + name);
  return { ss: ss, sh: sh };
}

function table_() {
  const s = sheet_();
  const sh = s.sh;
  const lastCol = Math.max(sh.getLastColumn(), 1);
  let headers = sh.getRange(1, 1, 1, lastCol).getValues()[0].map(h => String(h).trim());
  if (headers.length === 1 && headers[0] === '') headers = [];
  const missing = COLS.filter(c => headers.indexOf(c) === -1);
  if (missing.length) {
    sh.getRange(1, headers.length + 1, 1, missing.length).setValues([missing]);
    headers = headers.concat(missing);
  }
  const lastRow = sh.getLastRow();
  const values = lastRow > 1 ? sh.getRange(2, 1, lastRow - 1, headers.length).getValues() : [];
  const idx = {};
  headers.forEach((h, i) => { if (h && idx[h] === undefined) idx[h] = i; });
  return { sh: sh, tz: s.ss.getSpreadsheetTimeZone() || TZ, headers: headers, idx: idx, values: values };
}

function cell_(v, col, tz) {
  if (v === null || v === undefined) return '';
  if (Object.prototype.toString.call(v) === '[object Date]') {
    return Utilities.formatDate(v, tz || TZ, col === 'date_archive' ? 'yyyy-MM-dd' : 'yyyy-MM-dd HH:mm:ss');
  }
  const s = String(v);
  if (s === 'nan' || s === 'NaN' || s === 'None') return '';
  if (col === 'id' && /^\d+\.0+$/.test(s)) return s.split('.')[0];
  return s;
}

function rowObj_(t, r) {
  const o = {};
  COLS.forEach(c => { o[c] = cell_(r[t.idx[c]], c, t.tz); });
  o.status = o.status.trim() || 'En cours';
  if (o.echeance) o.echeance = normDate_(o.echeance) || o.echeance;
  return o;
}

function public_(o) {
  const p = {};
  COLS.forEach(c => { if (c !== 'image_b64') p[c] = o[c] || ''; });
  p.has_image = String(o.image_b64 || '').length > 100;
  return p;
}

function blank_() {
  const o = {};
  COLS.forEach(c => { o[c] = ''; });
  return o;
}

function writeRow_(t, i, o) {
  const row = t.values[i].slice();
  COLS.forEach(c => { row[t.idx[c]] = o[c] == null ? '' : String(o[c]); });
  const rng = t.sh.getRange(i + 2, 1, 1, t.headers.length);
  rng.setNumberFormat('@'); // texte brut : les dates restent au format AAAA-MM-JJ lisible par Streamlit
  rng.setValues([row]);
  t.values[i] = row;
}

function appendRow_(t, o) {
  const row = new Array(t.headers.length).fill('');
  COLS.forEach(c => { row[t.idx[c]] = o[c] == null ? '' : String(o[c]); });
  t.values.push(row);
  const rng = t.sh.getRange(t.values.length + 1, 1, 1, t.headers.length);
  rng.setNumberFormat('@');
  rng.setValues([row]);
}

function find_(t, id) {
  const want = String(id);
  const i = t.values.findIndex(r => cell_(r[t.idx.id], 'id') === want);
  if (i === -1) throw new Error('Élément introuvable (id ' + want + '). Rafraîchis la liste.');
  return i;
}

function nextId_(t) {
  let max = 0;
  t.values.forEach(r => {
    const n = parseFloat(cell_(r[t.idx.id], 'id'));
    if (!isNaN(n) && n > max) max = n;
  });
  return Math.floor(max) + 1;
}

/** Donne un id aux lignes qui n'en ont pas (lignes saisies à la main dans le Sheet). */
function ensureIds_(t) {
  let next = nextId_(t);
  t.values.forEach((r, i) => {
    const id = cell_(r[t.idx.id], 'id');
    const hasContent = cell_(r[t.idx.gros_titre]) || cell_(r[t.idx.titre]);
    if (!id && hasContent) {
      const v = String(next++);
      t.sh.getRange(i + 2, t.idx.id + 1).setNumberFormat('@').setValue(v);
      r[t.idx.id] = v;
    }
  });
}

// ---------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------

/** Ramène toute date « AAAA-MM-JJ[ HH:MM[:SS]] » au format AAAA-MM-JJ HH:MM:SS. */
function normDate_(s) {
  const m = String(s || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (!m) return '';
  return m[1] + '-' + m[2] + '-' + m[3] + ' ' + (m[4] || '08') + ':' + (m[5] || '00') + ':' + (m[6] || '00');
}

function parseDate_(s) {
  const n = normDate_(s);
  return n ? Utilities.parseDate(n, TZ, 'yyyy-MM-dd HH:mm:ss') : null;
}

function nowStr_() {
  return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm:ss');
}

// ---------------------------------------------------------------------------
// Onglets annexes : Journal, Mails
// ---------------------------------------------------------------------------

// Les nouvelles colonnes se rajoutent À LA FIN (les anciennes lignes restent valides).
const JOURNAL_COLS = ['date', 'humeur', 'fatigue', 'lever', 'coucher_prevu', 'coucher_reel', 'reveil', 'sortie_lit', 'commentaire', 'maj', 'stress', 'precipitation', 'travail', 'eveil', 'cauchemar', 'panique', 'vacances', 'sans_reveil'];
const JOURNAL_FMT = { date: 'yyyy-MM-dd', coucher_prevu: 'HH:mm', coucher_reel: 'HH:mm', reveil: 'HH:mm', sortie_lit: 'HH:mm', eveil: 'HH:mm', maj: 'yyyy-MM-dd HH:mm:ss' };
const MAIL_COLS = ['id', 'nom', 'to', 'sujet', 'corps', 'photo'];

function auxTable_(name, cols, fmts) {
  const ss = sheet_().ss;
  let sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  if (sh.getLastRow() === 0) sh.getRange(1, 1, 1, cols.length).setValues([cols]);
  let headers = sh.getRange(1, 1, 1, Math.max(sh.getLastColumn(), 1)).getValues()[0].map(h => String(h).trim());
  const missing = cols.filter(c => headers.indexOf(c) === -1);
  if (missing.length) {
    sh.getRange(1, headers.length + 1, 1, missing.length).setValues([missing]);
    headers = headers.concat(missing);
  }
  const idx = {};
  headers.forEach((h, i) => { if (h && idx[h] === undefined) idx[h] = i; });
  const last = sh.getLastRow();
  const raw = last > 1 ? sh.getRange(2, 1, last - 1, headers.length).getValues() : [];
  const rows = raw.map(r => {
    const o = {};
    cols.forEach(c => {
      const v = r[idx[c]];
      o[c] = Object.prototype.toString.call(v) === '[object Date]'
        ? Utilities.formatDate(v, TZ, (fmts && fmts[c]) || 'yyyy-MM-dd HH:mm:ss')
        : (v === null || v === undefined ? '' : String(v));
    });
    return o;
  });
  return { sh: sh, cols: cols, headers: headers, idx: idx, raw: raw, rows: rows };
}

function auxUpsert_(a, key, o) {
  const i = a.rows.findIndex(r => r[key] === o[key]);
  const row = i === -1 ? new Array(a.headers.length).fill('') : a.raw[i].slice();
  a.cols.forEach(c => { row[a.idx[c]] = o[c] == null ? '' : String(o[c]); });
  const rowNum = i === -1 ? Math.max(a.sh.getLastRow(), 1) + 1 : i + 2;
  const rng = a.sh.getRange(rowNum, 1, 1, a.headers.length);
  rng.setNumberFormat('@');
  rng.setValues([row]);
}

function auxDelete_(a, key, value) {
  const i = a.rows.findIndex(r => r[key] === value);
  if (i !== -1) a.sh.deleteRow(i + 2);
}

function journalRows_() {
  return auxTable_('Journal', JOURNAL_COLS, JOURNAL_FMT).rows
    .filter(r => r.date).sort((x, y) => y.date.localeCompare(x.date)).slice(0, 400);
}

function mailRows_() {
  return auxTable_('Mails', MAIL_COLS, {}).rows.filter(r => r.id);
}

function ownEmail_() {
  return prop_('RAPPEL_EMAIL') || Session.getEffectiveUser().getEmail() || '';
}

// ---------------------------------------------------------------------------
// Modules serveur : récap e-mail et sauvegarde hebdomadaire
// ---------------------------------------------------------------------------

function normModules_(c) {
  const h = (v, d, lo, hi) => { const n = parseInt(v, 10); return n >= lo && n <= hi ? n : d; };
  return {
    digestMorning: { on: !!(c.digestMorning && c.digestMorning.on), hour: h(c.digestMorning && c.digestMorning.hour, 7, 0, 23) },
    digestEvening: { on: !!(c.digestEvening && c.digestEvening.on), hour: h(c.digestEvening && c.digestEvening.hour, 20, 0, 23) },
    backup: {
      on: !!(c.backup && c.backup.on),
      freq: c.backup && c.backup.freq === 'daily' ? 'daily' : 'weekly',
      format: c.backup && c.backup.format === 'xlsx' ? 'xlsx' : 'sheet',
    },
  };
}

function modulesConfig_() {
  let c = {};
  try { c = JSON.parse(prop_('MODULES') || '{}'); } catch (e) { c = {}; }
  return normModules_(c);
}

function syncTriggers_(c) {
  const mine = ['recapMatin', 'recapSoir', 'sauvegardeAuto', 'sauvegardeHebdo', 'verifierRappels'];
  ScriptApp.getProjectTriggers().forEach(t => {
    if (mine.indexOf(t.getHandlerFunction()) !== -1) ScriptApp.deleteTrigger(t);
  });
  if (c.digestMorning.on) ScriptApp.newTrigger('recapMatin').timeBased().everyDays(1).atHour(c.digestMorning.hour).create();
  if (c.digestEvening.on) ScriptApp.newTrigger('recapSoir').timeBased().everyDays(1).atHour(c.digestEvening.hour).create();
  if (c.backup.on) {
    const tb = ScriptApp.newTrigger('sauvegardeAuto').timeBased();
    (c.backup.freq === 'daily' ? tb.everyDays(1) : tb.onWeekDay(ScriptApp.WeekDay.SUNDAY)).atHour(3).create();
  }
}

function recapMatin() { sendRecap_('matin'); }
function recapSoir() { sendRecap_('soir'); }

function sendRecap_(kind) {
  const to = ownEmail_();
  if (!to) return;
  const r = recap_(kind);
  MailApp.sendEmail({ to: to, subject: r.subject, body: r.body, name: 'YouNote' });
}

/** Un seul e-mail de synthèse : compteurs et quelques titres, jamais toute la liste. */
function recap_(kind) {
  const t = table_();
  const rows = t.values.map(r => rowObj_(t, r)).filter(o => o.id && o.titre);
  const open = rows.filter(o => o.status === 'En cours');
  const today = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
  const tomorrow = Utilities.formatDate(new Date(Date.now() + 86400000), TZ, 'yyyy-MM-dd');
  const tasks = open.filter(o => o.type === 'Task' && o.echeance).sort((a, b) => a.echeance.localeCompare(b.echeance));
  const overdue = tasks.filter(o => o.echeance.slice(0, 10) < today);
  const todays = tasks.filter(o => o.echeance.slice(0, 10) === today);
  const tomorrows = tasks.filter(o => o.echeance.slice(0, 10) === tomorrow);
  const doneToday = rows.filter(o => o.status !== 'En cours' && o.date_archive === today).length;
  const dayNotes = open.filter(o => o.type === 'Note' && o.liste === 'jour').length;
  const longNotes = open.filter(o => o.type === 'Note' && o.liste === 'long').length;
  const when = o => (o.google_type === DAY_TYPE ? '' : o.echeance.slice(11, 16) + ' ');
  const lines = (arr, max) => arr.slice(0, max).map(o => '  • ' + when(o) + o.titre + ' (' + o.gros_titre + ')')
    .concat(arr.length > max ? ['  … et ' + (arr.length - max) + ' autre' + (arr.length - max > 1 ? 's' : '')] : []);
  const out = [];
  const section = (title, arr, max) => { if (arr.length) out.push(title + ' (' + arr.length + ')', ...lines(arr, max), ''); };

  const dateLabel = Utilities.formatDate(new Date(), TZ, 'dd/MM/yyyy');
  if (kind === 'matin') {
    section('⚠️ En retard', overdue, 5);
    section("☀️ Aujourd'hui", todays, 8);
    if (!overdue.length && !todays.length) out.push("☀️ Rien de prévu aujourd'hui.", '');
    if (tomorrows.length) out.push('📅 Demain : ' + tomorrows.length + ' tâche' + (tomorrows.length > 1 ? 's' : ''), '');
  } else {
    out.push('✅ Terminées aujourd\'hui : ' + doneToday, '');
    section('☀️ Encore ouvertes aujourd\'hui', todays.concat(overdue), 5);
    section('📅 Demain', tomorrows, 6);
    const j = journalRows_().filter(e => e.date === today)[0];
    out.push(j && (j.humeur || j.fatigue || j.commentaire)
      ? '🌙 Journal : rempli (humeur ' + (j.humeur || '–') + '/5, énergie ' + (j.fatigue || '–') + '/5, stress ' + (j.stress || '–') + '/5)'
      : '🌙 Journal : pas encore rempli', '');
  }
  if (dayNotes) out.push('🗒️ ' + dayNotes + ' note' + (dayNotes > 1 ? 's' : '') + ' du jour à trier');
  if (longNotes) out.push('📋 ' + longNotes + ' élément' + (longNotes > 1 ? 's' : '') + ' en liste long terme');
  const url = prop_('APP_URL');
  if (url) out.push('', 'Ouvrir l\'app : ' + url);
  return {
    subject: (kind === 'matin' ? '📬 Récap du matin' : '📬 Récap du soir') + ' · ' + dateLabel,
    body: out.join('\n').trim(),
  };
}

const BACKUP_FOLDER = 'YouNote sauvegardes';
const BACKUP_PREFIX = 'YouNote sauvegarde ';
const BACKUP_KEEP = 4;

// Anciens noms (avant le changement de nom en YouNote) : le dossier est renommé, les anciennes copies restent comptées.
const BACKUP_LEGACY_FOLDER = 'YounDesign sauvegardes';
const BACKUP_LEGACY_PREFIX = 'YounDesign sauvegarde ';

function backupFolder_() {
  let it = DriveApp.getFoldersByName(BACKUP_FOLDER);
  if (it.hasNext()) return it.next();
  it = DriveApp.getFoldersByName(BACKUP_LEGACY_FOLDER);
  if (it.hasNext()) {
    const old = it.next();
    old.setName(BACKUP_FOLDER);
    return old;
  }
  return DriveApp.createFolder(BACKUP_FOLDER);
}

/**
 * Copie le fichier ENTIER (tous les onglets) dans le dossier Drive « YouNote sauvegardes ».
 * Seules les 4 copies les plus récentes sont gardées : la plus ancienne part à la corbeille (récupérable 30 jours).
 */
function faireSauvegarde_(format) {
  const ss = sheet_().ss;
  const folder = backupFolder_();
  const base = BACKUP_PREFIX + Utilities.formatDate(new Date(), TZ, "yyyy-MM-dd HH'h'mm");
  if (format === 'xlsx') {
    const res = UrlFetchApp.fetch('https://docs.google.com/spreadsheets/d/' + ss.getId() + '/export?format=xlsx', {
      headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true,
    });
    if (res.getResponseCode() !== 200) throw new Error('Export Excel impossible (code ' + res.getResponseCode() + ')');
    folder.createFile(res.getBlob().setName(base + '.xlsx'));
  } else {
    DriveApp.getFileById(ss.getId()).makeCopy(base, folder);
  }
  const files = [];
  const it = folder.getFiles();
  while (it.hasNext()) {
    const f = it.next();
    if (f.getName().indexOf(BACKUP_PREFIX) === 0 || f.getName().indexOf(BACKUP_LEGACY_PREFIX) === 0) files.push(f);
  }
  files.sort((a, b) => b.getDateCreated() - a.getDateCreated());
  files.slice(BACKUP_KEEP).forEach(f => f.setTrashed(true));
  return { name: base, kept: Math.min(files.length, BACKUP_KEEP), folder: folder.getUrl() };
}

function sauvegardeAuto() { faireSauvegarde_(modulesConfig_().backup.format); }

/** À exécuter une fois depuis l'éditeur : autorise Drive et fait une première sauvegarde. */
function testerSauvegarde() {
  const r = faireSauvegarde_('sheet');
  console.log('Sauvegarde faite : ' + r.name + ' (' + r.kept + '/' + BACKUP_KEEP + ' copies) → ' + r.folder);
}

/** À exécuter pour essayer le récap sans attendre. */
function testerRecap() { sendRecap_('soir'); console.log('Récap envoyé à ' + ownEmail_()); }

// ---------------------------------------------------------------------------
// Google Agenda (service avancé « Calendar » : mêmes identifiants d'événement que Streamlit)
// ---------------------------------------------------------------------------

function clean_(v) {
  const s = String(v || '').trim();
  return ['', 'nan', 'none'].indexOf(s.toLowerCase()) === -1 ? s : '';
}

function syncCalendar_(o) {
  const calId = prop_('CALENDAR_ID');
  const existing = clean_(o.cal_event_id);
  if (!calId) return existing;

  const wanted = o.status === 'En cours' && o.type === 'Task' && o.echeance;
  if (!wanted) {
    if (existing) deleteEvent_(calId, existing);
    return '';
  }
  const d = parseDate_(o.echeance);
  if (!d) return existing;

  let start, end;
  if (o.google_type === DAY_TYPE) {
    start = { date: Utilities.formatDate(d, TZ, 'yyyy-MM-dd') };
    end = { date: Utilities.formatDate(new Date(d.getTime() + 86400000), TZ, 'yyyy-MM-dd') };
  } else {
    start = { dateTime: Utilities.formatDate(d, TZ, "yyyy-MM-dd'T'HH:mm:ss"), timeZone: TZ };
    end = { dateTime: Utilities.formatDate(new Date(d.getTime() + 30 * 60000), TZ, "yyyy-MM-dd'T'HH:mm:ss"), timeZone: TZ };
  }
  const body = {
    summary: o.titre, location: o.gros_titre, description: o.contenu,
    start: start, end: end, status: 'confirmed',
  };
  // Notification Google Agenda sur le téléphone :
  // - événement à heure fixe : à l'heure pile (ou RAPPEL_MINUTES avant)
  // - tâche « Journée » : notifications par défaut de l'agenda (réglables dans Google Agenda)
  if (o.google_type === DAY_TYPE) {
    body.reminders = { useDefault: true };
  } else {
    const minutes = Math.max(0, parseInt(prop_('RAPPEL_MINUTES'), 10) || 0);
    body.reminders = { useDefault: false, overrides: [{ method: 'popup', minutes: minutes }] };
  }
  try {
    if (existing) {
      try {
        return Calendar.Events.update(body, calId, existing).id;
      } catch (e) { /* événement supprimé à la main : on en recrée un */ }
    }
    return Calendar.Events.insert(body, calId).id;
  } catch (e) {
    console.error('Agenda : ' + e);
    return existing;
  }
}

function deleteEvent_(calId, eventId) {
  try { Calendar.Events.remove(calId, eventId); } catch (e) { /* déjà supprimé */ }
}

// ---------------------------------------------------------------------------
// Ancien système de rappels (ntfy / un e-mail par tâche) : supprimé
// ---------------------------------------------------------------------------
// Les rappels passent maintenant par Google Agenda, les notifications de l'app et le récap e-mail.
// Ces deux fonctions restent seulement pour retirer proprement l'ancien déclencheur « toutes les 5 minutes ».

function supprimerAncienRappel_() {
  ScriptApp.getProjectTriggers()
    .filter(tr => tr.getHandlerFunction() === 'verifierRappels')
    .forEach(tr => ScriptApp.deleteTrigger(tr));
}
function verifierRappels() { supprimerAncienRappel_(); }
function installerRappels() { supprimerAncienRappel_(); console.log('Ancien déclencheur de rappels supprimé.'); }

function sendEmail_(title, message) {
  const to = ownEmail_();
  if (!to) return;
  MailApp.sendEmail({ to: to, subject: title, body: message, name: 'YouNote' });
}

// ---------------------------------------------------------------------------
// Test de configuration (à exécuter depuis l'éditeur)
// ---------------------------------------------------------------------------

/** À exécuter depuis l'éditeur : envoie un e-mail de test et affiche l'adresse utilisée. */
function testerMail() {
  const to = ownEmail_();
  if (!to) throw new Error("Adresse introuvable : renseigne RAPPEL_EMAIL dans les propriétés du script");
  MailApp.sendEmail({ to: to, subject: '✅ Test YouNote', body: 'Si tu lis ceci, les e-mails fonctionnent.', name: 'YouNote' });
  console.log('E-mail envoyé à : ' + to + ' | envois restants aujourd\'hui : ' + MailApp.getRemainingDailyQuota());
  console.log('Pas de message ? Regarde dans les Spams, et vérifie que cette adresse est bien la tienne.');
}

function testerConfiguration() {
  console.log('APP_PASSWORD : ' + (prop_('APP_PASSWORD') ? 'OK' : '❌ MANQUANT'));
  const t = table_();
  console.log('Sheet : ' + t.sh.getName() + ' — ' + t.values.length + ' lignes');
  const calId = prop_('CALENDAR_ID');
  if (calId) {
    try {
      Calendar.Calendars.get(calId);
      console.log('Agenda : OK');
    } catch (e) {
      console.log('Agenda : ❌ ' + e);
    }
  } else {
    console.log('Agenda : non configuré (CALENDAR_ID vide)');
  }
  if (prop_('RAPPEL_EMAIL')) {
    sendEmail_('Test YouNote', 'Si tu lis ça, les e-mails fonctionnent ✅');
    console.log('E-mail : test envoyé à ' + prop_('RAPPEL_EMAIL'));
  } else {
    console.log('E-mail : non configuré (RAPPEL_EMAIL vide)');
  }
}

// ---------------------------------------------------------------------------
// Utilitaires
// ---------------------------------------------------------------------------

function prop_(k) {
  const v = PropertiesService.getScriptProperties().getProperty(k);
  return v ? String(v).trim() : '';
}

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try { return fn(); } finally { lock.releaseLock(); }
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
