/* YouNote — application (PWA)
 * Données : ton Google Sheet, via l'API Apps Script.
 * Affichage instantané depuis le cache local, puis mise à jour en arrière-plan.
 */
'use strict';

const DAY_TYPE = 'Tâche (Journée)';
const HOUR_TYPE = 'Événement (Heure)';
const KEY = { cfg: 'yd_cfg', cache: 'yd_cache', tab: 'yd_tab', open: 'yd_open', draft: 'yd_draft', notif: 'yd_notif', outbox: 'yd_outbox', ui: 'yd_ui' };
const MAX_IMG = 45000;
const DAILY = 'Notes du jour';
const MODS_DEFAULT = { weekly: true, checklist: true, share: true, agenda: true, reorder: true, pins: true, home: false, daynotes: true, journal: true, insights: true, long: true, recurring: true, mail: true, search: true, pc: true, keys: true };
const UI_DEFAULT = { dailyFolder: 'Notes du jour', dailyTitle: 'Divers', start: 'auto', pp: ['h', 'eve', 't8', 't13', 'd1', 'j1', 'mon', 'fri', 'd7', 'd30'], ppv: 2, am: '08:00', noon: '13:00', hours: 4, eve: '20:00', autoImg: false, vacFilter: 'all' };
function uiCfg() {
  const c = store.get(KEY.ui, {});
  let pp = Array.isArray(c.pp) ? c.pp : UI_DEFAULT.pp;
  if ((c.ppv || 1) < 2) pp = pp.concat(['t8', 't13', 'mon', 'fri'].filter(k => !pp.includes(k))); // nouveaux boutons de report
  return Object.assign({}, UI_DEFAULT, c, { pp, mods: Object.assign({}, MODS_DEFAULT, c.mods) });
}
const dailyFolder = () => (uiCfg().dailyFolder || '').trim() || DAILY;
const dailyTitle = () => (typeof uiCfg().dailyTitle === 'string' ? uiCfg().dailyTitle.trim() : 'Divers');
// ---------- cases à cocher dans les notes : lignes « - [ ] texte » / « - [x] texte » ----------
const CHK_RE = /^(\s*)[-*]\s\[( |x|X)\]\s?(.*)$/;
const hasChecklist = c => modOn('checklist') && String(c || '').split('\n').some(l => CHK_RE.test(l));
function checklistStats(c) {
  let t = 0, d = 0;
  String(c || '').split('\n').forEach(l => { const m = CHK_RE.exec(l); if (m) { t++; if (m[2] !== ' ') d++; } });
  return { t, d };
}
const chkBadge = it => {
  if (!hasChecklist(it.contenu)) return '';
  const s = checklistStats(it.contenu);
  return ` <small class="chk-prog">${s.d === s.t ? '✅' : '☑'} ${s.d}/${s.t}</small>`;
};
/** Texte brut d'une ligne ou d'un contenu : « - [ ] lait » devient « ☐ lait » (e-mails, notifications). */
const plainChecklist = c => String(c || '').replace(/^(\s*)[-*]\s\[ \]\s?/gm, '$1☐ ').replace(/^(\s*)[-*]\s\[[xX]\]\s?/gm, '$1☑ ');
function bodyHtml(it) {
  const c = String(it.contenu || '');
  if (!c) return '';
  if (!hasChecklist(c)) return `<p class="card-body">${esc(c)}</p>`;
  const lock = it.status === 'En cours' ? '' : ' disabled';
  const rows = c.split('\n').map((l, i) => {
    const m = CHK_RE.exec(l);
    if (!m) return l.trim() ? `<div class="chk-text">${esc(l)}</div>` : '';
    const on = m[2] !== ' ';
    return `<label class="chk${on ? ' done' : ''}"><input type="checkbox" data-chk="${i}"${on ? ' checked' : ''}${lock}><span>${esc(m[3])}</span></label>`;
  }).join('');
  return `<div class="card-body chk-list">${rows}</div>`;
}

function saveContenu(i, contenu) {
  const before = state.items[i];
  const payload = {
    id: before.id, gros_titre: before.gros_titre, titre: before.titre, contenu,
    echeance: before.echeance || '', liste: before.liste || '', recurrence: before.recurrence || '',
    google_type: before.google_type === DAY_TYPE ? DAY_TYPE : HOUR_TYPE,
  };
  state.items[i] = Object.assign({}, before, { contenu });
  queueWrite('save', { item: payload });
  saveCache();
  render();
}

function toggleCheck(id, line) {
  const i = state.items.findIndex(x => String(x.id) === String(id));
  if (i === -1) return;
  const lines = String(state.items[i].contenu || '').split('\n');
  const m = CHK_RE.exec(lines[line] || '');
  if (!m) return;
  lines[line] = `${m[1]}- [${m[2] === ' ' ? 'x' : ' '}] ${m[3]}`;
  saveContenu(i, lines.join('\n'));
}

function bindChecklist() {
  $('#main').addEventListener('change', ev => {
    const c = ev.target.closest && ev.target.closest('input[data-chk]');
    const card = c && c.closest('.card');
    if (card) toggleCheck(card.dataset.id, +c.dataset.chk);
  });
  const ta = $('#item-form').contenu;
  const lineBounds = () => {
    const v = ta.value, pos = ta.selectionStart;
    const start = v.lastIndexOf('\n', pos - 1) + 1;
    const end = v.indexOf('\n', pos) === -1 ? v.length : v.indexOf('\n', pos);
    return { v, pos, start, end };
  };
  const touch = () => ta.dispatchEvent(new Event('input', { bubbles: true }));
  // Entrée sur une ligne à cocher : nouvelle case ; sur une case vide : fin de la liste
  const onEnter = ev => {
    if (!modOn('checklist')) return;
    const { v, pos, start, end } = lineBounds();
    const m = CHK_RE.exec(v.slice(start, end));
    if (!m) return;
    ev.preventDefault();
    if (!m[3].trim()) {
      ta.value = v.slice(0, start) + v.slice(end);
      ta.selectionStart = ta.selectionEnd = start;
    } else {
      const ins = `\n${m[1]}- [ ] `;
      ta.value = v.slice(0, pos) + ins + v.slice(pos);
      ta.selectionStart = ta.selectionEnd = pos + ins.length;
    }
    touch();
  };
  ta.addEventListener('keydown', ev => { if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) onEnter(ev); });
  ta.addEventListener('beforeinput', ev => { if (ev.inputType === 'insertParagraph' || ev.inputType === 'insertLineBreak') onEnter(ev); });
  // bouton : (dé)coche-able sur la ligne, ou sur toutes les lignes sélectionnées
  $('#btn-checklist').addEventListener('click', () => {
    const v = ta.value;
    const a0 = v.lastIndexOf('\n', ta.selectionStart - 1) + 1;
    const e0 = v.indexOf('\n', Math.max(ta.selectionEnd, a0));
    const b0 = e0 === -1 ? v.length : e0;
    const lines = v.slice(a0, b0).split('\n');
    const allChk = lines.every(l => CHK_RE.test(l));
    const out = lines.map(l => allChk ? l.replace(CHK_RE, (_, ind, __, txt) => ind + txt) : (CHK_RE.test(l) ? l : `- [ ] ${l.replace(/^\s*[-*]\s+/, '')}`));
    ta.value = v.slice(0, a0) + out.join('\n') + v.slice(b0);
    ta.selectionStart = ta.selectionEnd = a0 + out.join('\n').length;
    ta.focus();
    touch();
  });
  const sync = () => { $('#btn-checklist').hidden = !modOn('checklist'); };
  sync();
  document.addEventListener('click', sync);
}

const hLabel = hm => { const p = String(hm).split(':').map(Number); return p[1] ? `${p[0]}h${pad(p[1])}` : `${p[0]}h`; };
const atTime = (day, hm) => { const p = String(hm).split(':').map(Number); return new Date(day.getFullYear(), day.getMonth(), day.getDate(), p[0] || 0, p[1] || 0, 0, 0); };
const ordreCmp = (x, y) => (+x.ordre || 1e9) - (+y.ordre || 1e9);
const modOn = k => uiCfg().mods[k] !== false;
const TAB_MOD = { pins: 'pins', home: 'home', daynotes: 'daynotes', journal: 'journal', long: 'long' };

/** Affiche ou masque onglets et options selon les modules activés. */
function applyModules() {
  $$('#tabs button').forEach(b => { b.hidden = TAB_MOD[b.dataset.tab] ? !modOn(TAB_MOD[b.dataset.tab]) : false; });
  if (TAB_MOD[state.tab] && !modOn(TAB_MOD[state.tab])) state.tab = 'jour';
  document.body.classList.toggle('pc-side', modOn('pc'));
  const rl = $('#rec-label');
  if (rl) rl.hidden = !modOn('recurring');
}
const SERVER_VERSION = 10;
const APP_BUILD = 13; // numéro de cette version de l'app (affiché dans ⚙︎)
document.addEventListener('DOMContentLoaded', () => { const v = document.getElementById('brand-ver'); if (v) v.textContent = 'v' + APP_BUILD; }); // numéro attendu dans Code.gs (const VERSION)

// ---------- stockage local (protégé : peut échouer en navigation privée) ----------
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* plein ou bloqué */ } },
  del(k) { try { localStorage.removeItem(k); } catch (e) { /* rien */ } },
};

const state = {
  cfg: store.get(KEY.cfg, null),
  items: [],
  journal: [],
  mails: [],
  serverVersion: null,
  serverMods: null,
  calendarId: '',
  syncedAt: null,
  tab: store.get(KEY.tab, 'jour'),
  search: '',
  open: store.get(KEY.open, {}),
  images: {},
  editing: null,      // item en cours de modification (null = nouvelle saisie)
  newImage: undefined, // undefined = inchangée, '' = retirée, 'b64' = nouvelle
  loading: false,
  lastRefresh: 0,
};

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------- API ----------
async function api(action, data = {}) {
  if (!state.cfg) throw new Error('Non connecté');
  let res;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 25000);
  try {
    res = await fetch(state.cfg.api, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' }, // évite la requête CORS préalable
      body: JSON.stringify(Object.assign({ action, password: state.cfg.pwd }, data)),
      redirect: 'follow',
      signal: ctl.signal,
    });
  } catch (e) {
    const err = new Error('Pas de connexion');
    err.network = true;
    throw err;
  } finally {
    clearTimeout(timer);
  }
  let json;
  try { json = await res.json(); } catch (e) {
    const err = new Error("Réponse inattendue de l'API (vérifie l'adresse et le déploiement)");
    err.network = true; // souvent passager (panne Google, réseau captif) : on réessaiera
    throw err;
  }
  if (!json.ok) {
    const err = new Error(json.error || 'Erreur');
    err.code = json.code;
    throw err;
  }
  return json;
}

// ---------- dates (heure locale de l'appareil) ----------
function parseDt(s) {
  const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (!m) return null;
  return new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 8), +(m[5] || 0), +(m[6] || 0));
}
const pad = n => String(n).padStart(2, '0');
const nowLocal = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; };
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const fmtDt = (d, dayOnly) => `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}` + (dayOnly ? '' : ` ${pad(d.getHours())}:${pad(d.getMinutes())}`);
const startOfDay = d => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, d.getHours(), d.getMinutes(), d.getSeconds());
const endOfDay = d => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59);
const dayLabel = d => d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });

// ---------- style des dossiers (mêmes couleurs que Streamlit) ----------
const COLORS = ['#3498db', '#2ecc71', '#9b59b6', '#f1c40f', '#e67e22', '#e74c3c', '#1abc9c', '#34495e'];
function catStyle(gt) {
  const s = String(gt);
  const low = s.toLowerCase();
  let emoji = '📁';
  if (low.includes('travail')) emoji = '💼';
  else if (low.includes('maison')) emoji = '🏠';
  else if (low.includes('idée')) emoji = '💡';
  let sum = 0;
  for (const ch of s) sum += ch.codePointAt(0);
  return { color: COLORS[sum % COLORS.length], emoji };
}
const relances = it => parseInt(parseFloat(it.compteur_relance), 10) || 0;

// ---------- filtrage ----------
const searchTerm = () => state.search.trim();
const searchActive = () => !!searchTerm() && modOn('search');
/** Recherche partout (actifs et archives). « photo: mot » ne garde que les notes avec photo. */
function searchHtml() {
  let q = searchTerm().toLowerCase();
  const onlyPhoto = /^photo:/.test(q);
  if (onlyPhoto) q = q.replace(/^photo:\s*/, '');
  const hit = it => (!onlyPhoto || it.has_image) && (!q || [it.titre, it.contenu, it.gros_titre].some(v => String(v || '').toLowerCase().includes(q)));
  const res = state.items.filter(hit);
  const act = res.filter(it => it.status === 'En cours');
  const old = res.filter(it => it.status !== 'En cours');
  let html = `<div class="banner">🔍 ${res.length} résultat${res.length > 1 ? 's' : ''} pour « ${esc(searchTerm())} » dans tous les onglets <span class="muted">(astuce : photo: mot)</span></div>`;
  if (act.length) html += `<h2 class="section-title">En cours · ${act.length}</h2>` + cards(act);
  if (old.length) html += `<h2 class="section-title">Archive · ${old.length}</h2>` + cards(old.slice(0, 60));
  return res.length ? html : html + empty('🔍', 'Aucun résultat.');
}

function filtered() {
  const q = state.search.trim().toLowerCase();
  if (!q || searchActive()) return state.items;
  return state.items.filter(it => [it.titre, it.contenu, it.gros_titre].some(v => String(v || '').toLowerCase().includes(q)));
}
const isNote = it => it.status === 'En cours' && it.type === 'Note';
const longItems = list => list.filter(it => isNote(it) && it.liste === 'long');
const dayNotes = list => list.filter(it => isNote(it) && it.liste === 'jour')
  .sort((x, y) => String(x.cree_le).localeCompare(String(y.cree_le)));
const plainNotes = list => list.filter(it => isNote(it) && it.liste !== 'long' && it.liste !== 'jour');

function cleanupAt() { return notifCfg().clean.at || '20:00'; }
/** Le ménage est « dû » : heure du soir passée, ou notes laissées depuis un jour précédent. */
function cleanupDue(notes) {
  if (!notes.length) return false;
  const now = new Date();
  const [hh, mm] = cleanupAt().split(':').map(Number);
  const t = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hh || 0, mm || 0);
  const today = startOfDay(now);
  return now >= t || notes.some(n => { const d = parseDt(n.cree_le); return d && d < today; });
}

function activeTasks(list) {
  return list
    .filter(it => it.status === 'En cours' && it.type === 'Task' && parseDt(it.echeance))
    .map(it => ({ it, dt: parseDt(it.echeance) }))
    .sort((a, b) => (a.dt - b.dt) || ordreCmp(a.it, b.it));
}

// ---------- rendu ----------
function cardHtml(it, opts = {}) {
  const { color, emoji } = catStyle(it.gros_titre);
  const n = relances(it);
  const procra = n >= 5;
  const dt = parseDt(it.echeance);
  const dayOnly = it.google_type === DAY_TYPE;
  const active = it.status === 'En cours';
  const pending = String(it.id).startsWith('tmp-');
  const cls = ['card', opts.overdue ? 'overdue' : '', procra ? 'procra' : '', pending ? 'pending' : ''].join(' ');
  const img = state.images[it.id];
  return `
  <article class="${cls}" style="--cat:${color}" data-id="${esc(it.id)}"${active && dt && !pending ? ` data-due="${esc(it.echeance)}"` : ''}>
    <div class="card-head">
      <span class="card-cat">${emoji} ${esc(it.gros_titre)}</span>
      ${n > 0 ? `<span class="card-relances">⚠️ ${n} report${n > 1 ? 's' : ''}</span>` : ''}
    </div>
    <h3>${it.epingle ? '⭐ ' : ''}${dt && it.recurrence && modOn('recurring') ? '🔁 ' : ''}${dt ? (dayOnly ? '📌' : '⏰') : (it.liste === 'long' ? '📋' : it.liste === 'jour' ? '🗒️' : '📝')} ${esc(it.titre)}${chkBadge(it)}</h3>
    ${bodyHtml(it)}
    ${procra && active ? '<div class="card-procra">🚨 STOP PROCRASTINATION ! 🚨</div>' : ''}
    ${dt ? `<div class="card-date">📅 ${fmtDt(dt, dayOnly)}</div>` : ''}
    ${!dt && it.liste === 'jour' && parseDt(it.cree_le) ? `<div class="card-date">🕒 ${esc(whenAdded(it))}</div>` : ''}
    ${it.status === 'Terminé' && it.date_archive ? `<div class="card-date">✔ Terminé le ${esc(it.date_archive.split('-').reverse().join('/'))}</div>` : ''}
    ${img ? `<div class="card-img"><img src="data:image/jpeg;base64,${img}" alt="Photo"></div>` : ''}
    <div class="card-actions">
      ${active ? activeButtons(it, dt) : '<button class="btn sm" data-act="restore">🔄 Restaurer</button>'}
      <span class="spacer"></span>
      ${it.has_image && !img ? '<button class="btn sm" data-act="img" title="Voir la photo">📷</button>' : ''}
      ${modOn('agenda') && dt ? `<a class="btn sm" href="${esc(eventUrl(it))}" target="_blank" rel="noopener" title="Ouvrir dans l'agenda">📅</a>` : ''}
      ${modOn('pins') ? `<button class="btn sm" data-act="pin" title="${it.epingle ? 'Désépingler' : 'Épingler'}">${it.epingle ? '★' : '☆'}</button>` : ''}
      ${modOn('mail') ? '<button class="btn sm" data-act="mail" title="M\'envoyer par e-mail">✉️</button>' : ''}
      <button class="btn sm" data-act="edit" title="Modifier">✏️</button>
    </div>
  </article>`;
}

/** Lien vers l'événement dans Google Agenda (ou, à défaut, vers la journée concernée). */
function eventUrl(it) {
  if (state.calendarId && it.cal_event_id) {
    const eid = btoa(`${String(it.cal_event_id).split('@')[0]} ${state.calendarId}`).replace(/=+$/, '');
    return 'https://calendar.google.com/calendar/event?eid=' + encodeURIComponent(eid);
  }
  return dayUrl(parseDt(it.echeance) || new Date());
}
const dayUrl = d => `https://calendar.google.com/calendar/r/day/${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;

function activeButtons(it, dt) {
  const done = '<button class="check" data-act="done">Fait</button>';
  const plan = '<button class="btn sm" data-act="p1">📅 Demain</button><button class="btn sm" data-act="p7">📅 +7j</button>';
  const long = '<button class="btn sm" data-act="long">📋 Long terme</button>';
  if (dt) {
    const u = uiCfg();
    const dayOnly = it.google_type === DAY_TYPE;
    const am = hLabel(u.am), noon = hLabel(u.noon);
    const B = {
      h: `+${u.hours}h`, eve: `🌙 ${hLabel(u.eve)}`, t8: `Auj. ${am}`, t13: `Auj. ${noon}`,
      d1: `⏩ Demain ${am}`, j1: '+1 jour', mon: `Lundi ${am}`, fri: `Ven. ${noon}`, d7: '+7j', d30: '+30j',
    };
    const NEEDS_HOUR = ['h', 'eve', 't8', 't13'];
    const btns = ['h', 'eve', 't8', 't13', 'd1', 'j1', 'mon', 'fri', 'd7', 'd30']
      .filter(k => u.pp.includes(k) && !(dayOnly && NEEDS_HOUR.includes(k)))
      .map(k => `<button class="btn sm" data-act="pp:${k}">${B[k]}</button>`).join('');
    return done + btns + '<button class="btn sm" data-act="tolist" title="Enlever la date : passe en liste long terme">📋 Long terme</button>';
  }
  if (it.liste === 'jour') return done + plan + long + '<button class="btn sm" data-act="keep">📝 Garder</button><button class="btn sm" data-act="del" title="Supprimer">🗑️</button>';
  if (it.liste === 'long') return done + plan + '<button class="btn sm" data-act="keep">📝 En notes</button>';
  return done + plan + long;
}

function whenAdded(it) {
  const d = parseDt(it.cree_le);
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const diff = Math.round((startOfDay(new Date()) - startOfDay(d)) / 86400000);
  return diff <= 0 ? `Ajouté à ${hm}` : diff === 1 ? `Ajouté hier à ${hm}` : `Ajouté il y a ${diff} jours`;
}

const cards = (list, opts) => `<div class="cards">${list.map(it => cardHtml(it, opts)).join('')}</div>`;
const empty = (emoji, text) => `<div class="empty"><b>${emoji}</b>${text}</div>`;

function groupByDay(rows) {
  let html = '';
  let cur = '';
  let buf = [];
  const flush = () => { if (buf.length) html += `<h2 class="section-title">${esc(cur)}</h2>` + cards(buf); buf = []; };
  rows.forEach(({ it, dt }) => {
    const label = dayLabel(dt);
    if (label !== cur) { flush(); cur = label; }
    buf.push(it);
  });
  flush();
  return html;
}

function render() {
  if (reorderSt) { renderDeferred = true; return; }   // pas de rafraîchissement pendant un glisser-déposer
  setTimeout(autoLoadImages, 0);
  applyModules();
  $$('#tabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === state.tab));
  const list = filtered();
  const now = new Date();
  const today = startOfDay(now);
  const tomorrow = addDays(today, 1);
  const tasks = activeTasks(list);

  const overdue = tasks.filter(x => x.dt < today).map(x => x.it);
  const todays = tasks.filter(x => x.dt >= today && x.dt < tomorrow).map(x => x.it);
  $('#tabs [data-tab=jour] .count').textContent = (overdue.length + todays.length) || '';
  const dn = dayNotes(state.items);
  $('#tabs [data-tab=daynotes] .count').textContent = cleanupDue(dn) ? dn.length : '';
  $('#quick-form').hidden = state.tab !== 'daynotes' || !modOn('daynotes');
  $('#tabs [data-tab=journal] .count').textContent = journalDue() || morningDue() ? '1' : '';

  let html = '';
  if (searchActive()) html = searchHtml();
  else switch (state.tab) {
    case 'home': html = renderHome(overdue, todays); break;
    case 'pins': {
      const pins = list.filter(it => it.status === 'En cours' && it.epingle === '1');
      const dated = pins.filter(it => it.type === 'Task' && parseDt(it.echeance)).sort((x, y) => (parseDt(x.echeance) - parseDt(y.echeance)) || ordreCmp(x, y));
      const rest = pins.filter(it => !dated.includes(it));
      if (dated.length) html += `<h2 class="section-title">⭐ Avec échéance · ${dated.length}</h2>` + cards(dated);
      if (rest.length) html += `<h2 class="section-title">⭐ Sans date · ${rest.length}</h2>` + byFolderHtml(rest);
      if (!html) html = empty('⭐', "Rien d'épinglé. Touche ☆ sur une carte pour la garder ici.");
      break;
    }
    case 'jour':
      if (overdue.length) html += `<h2 class="section-title danger">En retard · ${overdue.length}</h2>` + cards(overdue, { overdue: true });
      if (todays.length) html += `<h2 class="section-title">Aujourd'hui · ${dayLabel(now)}</h2>` + cards(todays);
      if (!html) html = empty('🎉', "Rien de prévu aujourd'hui.");
      break;
    case 'semaine': {
      const end = endOfDay(addDays(today, 7));
      const rows = tasks.filter(x => x.dt >= tomorrow && x.dt <= end);
      html = rows.length ? groupByDay(rows) : empty('🌤️', 'Rien de prévu dans les 7 prochains jours.');
      break;
    }
    case 'mois': {
      const end = endOfDay(addDays(today, 31));
      const rows = tasks.filter(x => x.dt >= tomorrow && x.dt <= end);
      html = rows.length ? groupByDay(rows) : empty('🗓️', 'Rien de prévu dans les 31 prochains jours.');
      break;
    }
    case 'themes': html = renderThemes(list); break;
    case 'notes': {
      const notes = plainNotes(list);
      html = notes.length ? byFolderHtml(notes) : empty('📝', 'Aucune note.');
      break;
    }
    case 'long': {
      const items = longItems(list);
      html = reviewBanner(items.length) + reviewBar();
      html += items.length ? byFolderHtml(items) : empty('📋', 'Ta liste long terme est vide.<br>Une tâche non faite ? Touche « 📋 Long terme » sur sa carte.');
      break;
    }
    case 'daynotes': {
      const notes = dayNotes(list);
      const due = cleanupDue(notes);
      html = due
        ? `<div class="banner alert">🧹 <b>C'est l'heure du ménage</b> : ${notes.length} note${notes.length > 1 ? 's' : ''} à trier. Pour chacune : 📅 planifier, 📋 long terme, 📝 garder, ✓ fait ou 🗑️ supprimer.</div>`
        : `<div class="banner">Note vite ce qui te passe par la tête. Ménage prévu à <b>${cleanupAt()}</b>.</div>`;
      if (!notes.length) { html += empty('🗒️', 'Aucune note du jour. Tout est trié ✨'); break; }
      let cur = '';
      let buf = [];
      const flush = () => { if (buf.length) html += `<h2 class="section-title">${esc(cur)}</h2>` + cards(buf); buf = []; };
      notes.forEach(it => {
        const d = parseDt(it.cree_le);
        const label = d ? (startOfDay(d).getTime() === today.getTime() ? "Aujourd'hui" : dayLabel(d)) : 'Date inconnue';
        if (label !== cur) { flush(); cur = label; }
        buf.push(it);
      });
      flush();
      break;
    }
    case 'journal': {
      html = renderJournal();
      break;
    }
    case 'archive': {
      const arc = list.filter(it => it.status === 'Terminé')
        .sort((a, b) => String(b.date_archive).localeCompare(String(a.date_archive)));
      html = arc.length ? `<h2 class="section-title">${arc.length} élément${arc.length > 1 ? 's' : ''}</h2>` + cards(arc.slice(0, 200)) : empty('🗄️', 'Archive vide.');
      break;
    }
  }
  if (!state.items.length && state.loading) html = empty('⏳', 'Chargement…');
  $('#main').innerHTML = html;
  markGroups();
  const ag = $('#btn-agenda');
  ag.hidden = !modOn('agenda');
  ag.href = dayUrl(new Date());
  renderSync();
}

// ---------- réordonner par appui long : seulement les tâches de MÊME échéance ----------
function peersOf(card) {
  return Array.from(card.parentElement.children).filter(c => c.classList.contains('card') && c.dataset.due === card.dataset.due);
}

function markGroups() {
  $$('#main .cards').forEach(box => {
    const by = {};
    Array.from(box.children).forEach(c => {
      if (c.classList.contains('card') && c.dataset.due) (by[c.dataset.due] = by[c.dataset.due] || []).push(c);
    });
    Object.keys(by).forEach(k => { if (by[k].length > 1 && modOn('reorder')) by[k].forEach(c => { c.dataset.grp = '1'; }); });
  });
}

function applyReorder(ids) {
  if (ids.some(id => String(id).startsWith('tmp-'))) { toast('⏳ Patiente : synchronisation en cours'); return; }
  ids.forEach((id, k) => {
    const it = state.items.find(x => String(x.id) === String(id));
    if (it) it.ordre = String(k + 1);
  });
  queueWrite('reorder', { ids });
  saveCache();
  render();
  toast(savedMsg('↕️ Ordre enregistré'));
}

let reorderSt = null;
let renderDeferred = false;

function bindReorder() {
  const main = $('#main');
  const reset = () => {
    if (!reorderSt) return;
    clearTimeout(reorderSt.timer);
    reorderSt.card.classList.remove('lift');
    reorderSt.card.style.transform = '';
    $$('.grp-on, .drop-before, .drop-after', main).forEach(c => c.classList.remove('grp-on', 'drop-before', 'drop-after'));
    reorderSt = null;
    if (renderDeferred) { renderDeferred = false; render(); }   // les rafraîchissements attendent la fin du geste
  };
  main.addEventListener('pointerdown', ev => {
    if (!modOn('reorder') || (ev.pointerType === 'mouse' && ev.button !== 0)) return;
    if (ev.target.closest('button, a, input, textarea, select')) return;
    const card = ev.target.closest('.card[data-grp]');
    if (!card) return;
    reset();
    reorderSt = { card, pid: ev.pointerId, x: ev.clientX, y: ev.clientY, active: false, over: null, after: false };
    reorderSt.timer = setTimeout(() => {
      if (!reorderSt) return;
      reorderSt.active = true;
      card.classList.add('lift');
      peersOf(card).forEach(c => c.classList.add('grp-on'));
      try { card.setPointerCapture(reorderSt.pid); } catch (e) { /* pas grave */ }
      if (navigator.vibrate) navigator.vibrate(25);
    }, 450);
  });
  main.addEventListener('pointermove', ev => {
    if (!reorderSt) return;
    const dx = ev.clientX - reorderSt.x, dy = ev.clientY - reorderSt.y;
    if (!reorderSt.active) { if (Math.abs(dx) > 10 || Math.abs(dy) > 10) reset(); return; }
    ev.preventDefault();
    reorderSt.card.style.transform = `translateY(${dy}px) scale(1.02)`;
    $$('.drop-before, .drop-after', main).forEach(c => c.classList.remove('drop-before', 'drop-after'));
    reorderSt.over = null;
    peersOf(reorderSt.card).filter(c => c !== reorderSt.card).some(p => {
      const r = p.getBoundingClientRect();
      if (ev.clientY < r.top || ev.clientY > r.bottom) return false;
      reorderSt.over = p;
      reorderSt.after = ev.clientY > r.top + r.height / 2;
      p.classList.add(reorderSt.after ? 'drop-after' : 'drop-before');
      return true;
    });
  });
  main.addEventListener('pointerup', () => {
    if (!reorderSt) return;
    const s = reorderSt;
    if (s.active && s.over) {
      const order = peersOf(s.card).filter(c => c !== s.card);
      order.splice(order.indexOf(s.over) + (s.after ? 1 : 0), 0, s.card);
      reset();
      applyReorder(order.map(c => c.dataset.id));
      return;
    }
    reset();
  });
  main.addEventListener('pointercancel', reset);
  main.addEventListener('contextmenu', ev => { if (reorderSt && reorderSt.active) ev.preventDefault(); });
  main.addEventListener('touchmove', ev => { if (reorderSt && reorderSt.active) ev.preventDefault(); }, { passive: false });
}

function byFolderHtml(items) {
  const byFolder = {};
  items.forEach(it => { (byFolder[it.gros_titre] = byFolder[it.gros_titre] || []).push(it); });
  return Object.keys(byFolder).sort((x, y) => x.toLowerCase().localeCompare(y.toLowerCase(), 'fr')).map(gt => {
    const { emoji } = catStyle(gt);
    const rows = byFolder[gt].slice().sort((x, y) => String(x.titre).localeCompare(String(y.titre), 'fr'));
    return `<h2 class="section-title">${emoji} ${esc(gt)} · ${rows.length}</h2>` + cards(rows);
  }).join('');
}

function reviewBanner(n) {
  const cfg = notifCfg();
  if (cfg.review.on && cfg.review.next && modOn('long')) {
    const d = new Date(cfg.review.next);
    const every = { 1: 'tous les jours', 3: 'tous les 3 jours', 7: 'chaque semaine', 14: 'toutes les 2 semaines', 30: 'chaque mois' }[cfg.review.days] || `tous les ${cfg.review.days} jours`;
    return `<div class="banner">🔔 Revue <b>${every}</b> · prochain rappel : ${d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })} à ${pad(d.getHours())}:${pad(d.getMinutes())}</div>`;
  }
  return `<div class="banner">${n} élément${n > 1 ? 's' : ''} en attente. Active un rappel de revue dans ⚙︎ pour ne pas les oublier.</div>`;
}

function renderThemes(list) {
  const active = list.filter(it => it.status === 'En cours' && it.liste !== 'jour');
  if (!active.length) return empty('📂', 'Aucun élément en cours.');
  const byFolder = {};
  active.forEach(it => { (byFolder[it.gros_titre] = byFolder[it.gros_titre] || []).push(it); });
  const sortKey = (a, b) => a.toLowerCase().localeCompare(b.toLowerCase(), 'fr');
  const forceOpen = !!state.search.trim();
  return Object.keys(byFolder).sort(sortKey).map(gt => {
    const { color, emoji } = catStyle(gt);
    const items = byFolder[gt];
    const byTitle = {};
    items.forEach(it => { (byTitle[it.titre] = byTitle[it.titre] || []).push(it); });
    const fKey = 'f:' + gt;
    const topics = Object.keys(byTitle).sort(sortKey).map(t => {
      const tKey = 't:' + gt + '\u0000' + t;
      const sorted = byTitle[t].slice().sort((a, b) => (parseDt(a.echeance) || Infinity) - (parseDt(b.echeance) || Infinity));
      return `<details class="topic" data-key="${esc(tKey)}" ${forceOpen || state.open[tKey] ? 'open' : ''}>
        <summary>📌 ${esc(t)}<span class="n">${byTitle[t].length}</span></summary>
        ${cards(sorted)}
      </details>`;
    }).join('');
    return `<details class="folder" style="--cat:${color}" data-key="${esc(fKey)}" ${forceOpen || state.open[fKey] ? 'open' : ''}>
      <summary>${emoji} ${esc(gt)}<span class="n">${items.length}</span></summary>
      <div class="folder-body">${topics}</div>
    </details>`;
  }).join('');
}

function renderSync() {
  const el = $('#sync');
  $('#btn-refresh').classList.toggle('spin', state.loading);
  const pending = OUTBOX.get().length;
  el.dataset.pending = pending ? '1' : '0';
  if (state.serverVersion !== null && state.serverVersion < SERVER_VERSION) {
    el.textContent = `⚠️ Apps Script pas à jour${pending ? ` (${pending} modification${pending > 1 ? 's' : ''} gardée${pending > 1 ? 's' : ''} sur l'appareil)` : ''} : Déployer → Gérer les déploiements → ✏️ → Nouvelle version`;
    el.hidden = false;
    return;
  }
  if (pending) {
    el.textContent = `⏳ ${pending} modification${pending > 1 ? 's' : ''} en attente d'envoi (touche pour réessayer)`;
    el.hidden = false;
    return;
  }
  if (state.loading && state.items.length) { el.hidden = true; return; }
  if (state.syncedAt && Date.now() - state.syncedAt > 10 * 60 * 1000) {
    const d = new Date(state.syncedAt);
    el.textContent = `Hors ligne ? Données du ${fmtDt(d)}`;
    el.hidden = false;
  } else {
    el.hidden = true;
  }
}

// ---------- synchronisation ----------
function saveCache() {
  store.set(KEY.cache, { items: state.items, journal: state.journal, mails: state.mails, calendarId: state.calendarId, syncedAt: state.syncedAt });
  scheduleNotifSync();
}

// ---------- file d'attente : rien ne se perd sans réseau ----------
// Chaque écriture est d'abord gardée sur l'appareil, puis envoyée. Sans réseau elle attend,
// et repart toute seule (retour du réseau, ouverture de l'app, toutes les 20 s).
const OUTBOX = { get: () => store.get(KEY.outbox, []), set: v => store.set(KEY.outbox, v) };
let flushing = false;
let warnedListe = false;
const newOpId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 9);
const opTarget = d => String(d.id || (d.item && d.item.id) || '');
const savedMsg = text => (navigator.onLine === false ? '📴 Gardé sur l\'appareil, envoi dès le retour du réseau' : text);

function queueWrite(action, data, tmpId) {
  const q = OUTBOX.get();
  const target = opTarget(data);
  if (target.startsWith('tmp-')) {
    const k = q.findIndex(o => o.tmpId === target && !o.sending);
    if (action === 'save' && k !== -1) {            // modification d'un élément pas encore envoyé : on fusionne
      const item = Object.assign({}, q[k].data.item, data.item);
      delete item.id;
      q[k].data = { item };
      OUTBOX.set(q);
      return;
    }
    if (action === 'delete' && k !== -1) {           // supprimé avant même d'être envoyé : rien à envoyer
      OUTBOX.set(q.filter(o => o.tmpId !== target && opTarget(o.data) !== target));
      renderSync();
      return;
    }
  }
  q.push({ opId: newOpId(), action, data, tmpId });
  OUTBOX.set(q);
  renderSync();
  flushOutbox();
}

function applyResult(op, res, rest) {
  const pendingFor = id => rest.some(o => opTarget(o.data) === String(id));
  if (op.action === 'save' && res.item) {
    if (res.item.liste === undefined && !warnedListe) {
      warnedListe = true;
      toast('⚠️ Mets à jour Apps Script (nouvelle version) pour garder les listes');
    }
    const real = String(res.item.id);
    if (op.tmpId) {
      rest.forEach(o => {
        if (o.data.id === op.tmpId) o.data.id = real;
        if (o.data.item && o.data.item.id === op.tmpId) o.data.item.id = real;
      });
      if (state.images[op.tmpId] !== undefined) { state.images[real] = state.images[op.tmpId]; delete state.images[op.tmpId]; }
      const k = state.items.findIndex(x => x.id === op.tmpId);
      if (k !== -1) {
        state.items[k] = pendingFor(real)
          ? Object.assign({}, state.items[k], { id: real, cal_event_id: res.item.cal_event_id, cree_le: res.item.cree_le })
          : res.item;
      } else if (!pendingFor(real)) {
        upsertLocal(res.item);
      }
    } else if (!pendingFor(real)) {
      upsertLocal(res.item);
    }
  } else if (res.item) {
    if (!pendingFor(res.item.id)) upsertLocal(res.item);
  } else if (op.action === 'journal_save' && res.entry) {
    if (!rest.some(o => o.action.startsWith('journal') && (o.data.entry ? o.data.entry.date : o.data.date) === res.entry.date)) {
      const i = state.journal.findIndex(x => x.date === res.entry.date);
      if (i !== -1) state.journal[i] = res.entry;
    }
  } else if (op.action === 'mail_send') {
    toast(`✉️ Envoyé à ${res.sent}${res.photo ? ' avec la photo 📎' : ''}${res.quota !== undefined ? ` (il reste ${res.quota} envois aujourd'hui)` : ''}. Pas reçu ? Regarde les Spams.`);
  }
}

async function flushOutbox() {
  if (flushing || !state.cfg || !OUTBOX.get().length) return;
  flushing = true;
  renderSync();
  let resync = false;
  try {
    for (;;) {
      let q = OUTBOX.get();
      if (!q.length) break;
      q[0].sending = true;
      OUTBOX.set(q);
      const op = q[0];
      let res;
      try {
        res = await api(op.action, Object.assign({ opId: op.opId }, op.data));
      } catch (e) {
        q = OUTBOX.get();
        const outdated = /^Action inconnue/.test(e.message);
        if (e.network || e.code === 'auth' || outdated) {
          if (q[0]) q[0].sending = false;
          OUTBOX.set(q);
          if (e.code === 'auth') toast('🔒 Mot de passe changé : reconnecte-toi (tes modifications sont gardées)');
          if (outdated) { state.serverVersion = 0; toast('⚠️ Apps Script pas à jour : redéploie la dernière version (tes modifications sont gardées)'); }
          break;
        }
        OUTBOX.set(q.slice(1));              // refus du serveur : inutile de réessayer
        toast('⚠️ Non enregistré : ' + e.message);
        resync = true;
        continue;
      }
      const rest = OUTBOX.get().slice(1);
      applyResult(op, res, rest);
      OUTBOX.set(rest);
    }
  } finally {
    flushing = false;
  }
  saveCache();
  render();
  if (resync) refresh(true);
}

async function refresh(silent) {
  if (state.loading) return;
  state.loading = true;
  renderSync();
  if (!state.items.length) render();
  try {
    await flushOutbox();
    if (OUTBOX.get().length) {
      // toujours hors connexion : on garde l'état de l'appareil, on ne l'écrase pas
      if (!silent) toast('📴 Hors connexion : tes modifications sont gardées sur l\'appareil');
      return;
    }
    const res = await api('list');
    state.items = res.items;
    state.serverVersion = res.version || 0;
    if (res.modules) state.serverMods = res.modules;
    if (res.calendar) state.calendarId = res.calendar;
    if (res.journal) state.journal = res.journal;
    if (res.mails) state.mails = res.mails;
    state.syncedAt = Date.now();
    state.lastRefresh = Date.now();
    saveCache();
  } catch (e) {
    if (e.code === 'auth') return logout('Mot de passe changé : reconnecte-toi.');
    if (!silent) toast('⚠️ ' + e.message);
  } finally {
    state.loading = false;
    render();
  }
}

function upsertLocal(item) {
  const i = state.items.findIndex(x => String(x.id) === String(item.id));
  if (i === -1) state.items.push(item); else state.items[i] = item;
}

/** Applique un changement tout de suite à l'écran, puis le met en file d'envoi. */
function optimistic(id, change, action, data, undoMsg) {
  const i = state.items.findIndex(x => String(x.id) === String(id));
  if (i === -1) return;
  change(state.items[i]);
  const extra = action === 'complete' || action === 'reschedule' ? { today: ymd(new Date()) } : {};
  queueWrite(action, Object.assign({ id }, extra, data));
  saveCache();
  render();
  if (undoMsg) toast(navigator.onLine === false ? savedMsg('') : undoMsg.text, undoMsg.undo);
}

/** Prochaine date d'une tâche récurrente (jamais dans le passé). */
function nextOccurrence(it) {
  const due = parseDt(it.echeance);
  if (!due) return null;
  const today = startOfDay(new Date());
  let d = new Date(due);
  const wantDay = due.getDate();
  for (let guard = 0; guard < 4000; guard++) {
    switch (it.recurrence) {
      case 'daily': d = addDays(d, 1); break;
      case 'weekdays': do { d = addDays(d, 1); } while (d.getDay() === 0 || d.getDay() === 6); break;
      case 'weekly': d = addDays(d, 7); break;
      case 'biweekly': d = addDays(d, 14); break;
      case 'monthly': {
        const first = new Date(d.getFullYear(), d.getMonth() + 1, 1, d.getHours(), d.getMinutes());
        first.setDate(Math.min(wantDay, new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate()));
        d = first;
        break;
      }
      case 'yearly': d = new Date(d.getFullYear() + 1, d.getMonth(), d.getDate(), d.getHours(), d.getMinutes()); break;
      default: return null;
    }
    if (d >= today) return d;
  }
  return null;
}

function spawnNext(it) {
  const d = nextOccurrence(it);
  if (!d) return null;
  const stamp = `${ymd(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}:00`;
  const payload = { gros_titre: it.gros_titre, titre: it.titre, contenu: it.contenu, echeance: stamp, liste: '', recurrence: it.recurrence, google_type: it.google_type === DAY_TYPE ? DAY_TYPE : HOUR_TYPE };
  const local = Object.assign({ id: 'tmp-' + Date.now() + Math.random().toString(36).slice(2, 6), status: 'En cours', compteur_relance: '0', date_archive: '', cal_event_id: '', has_image: false, type: 'Task', cree_le: nowLocal() }, payload);
  upsertLocal(local);
  queueWrite('save', { item: payload }, local.id);
  return { id: local.id, gros_titre: it.gros_titre, titre: it.titre, echeance: stamp, from: it.id, label: dayLabel(d) };
}

function complete(id) {
  const it = state.items.find(x => String(x.id) === String(id));
  let spawned = null;
  const recur = !!(it && it.recurrence && it.echeance && modOn('recurring'));
  optimistic(id, x => { x.status = 'Terminé'; x.date_archive = ymd(new Date()); }, 'complete', {},
    {
      text: recur ? '✅ Terminé · 🔁 prochaine occurrence créée' : '✅ Terminé',
      undo: () => {
        restore(id);
        if (spawned) {
          const dup = state.items.find(x => x.id === spawned.id) || state.items.find(x => x.id !== spawned.from && x.status === 'En cours' && x.gros_titre === spawned.gros_titre && x.titre === spawned.titre && x.echeance === spawned.echeance);
          if (dup) removeItem(dup, false);
        }
      },
    });
  if (recur) spawned = spawnNext(it);
}
function restore(id) {
  optimistic(id, it => { it.status = 'En cours'; it.date_archive = ''; }, 'restore', {});
}
function rescheduleTo(id, d, label) {
  const stamp = `${ymd(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}:00`;
  optimistic(id, it => {
    it.echeance = stamp;
    it.type = 'Task';
    it.compteur_relance = String(relances(it) + 1);
  }, 'reschedule', { to: stamp }, { text: `⏩ Reporté ${label}` });
}

function postpone(id, kind) {
  const it = state.items.find(x => String(x.id) === String(id));
  if (!it) return;
  const u = uiCfg();
  const now = new Date();
  const today = startOfDay(now);
  const soon = new Date(now.getTime() + 300000);
  const hm = d => `${pad(d.getHours())}h${pad(d.getMinutes())}`;
  let d, label;
  switch (kind) {
    case 'h':
      d = new Date(Math.ceil((now.getTime() + u.hours * 3600000) / 300000) * 300000);
      label = `à ${hm(d)} (+${u.hours}h)`;
      break;
    case 'eve':
      d = atTime(today, u.eve);
      if (d <= soon) d = addDays(d, 1);
      label = `à ${hm(d)}`;
      break;
    case 't8': d = atTime(today, u.am); label = `à aujourd'hui ${hLabel(u.am)}`; break;
    case 't13': d = atTime(today, u.noon); label = `à aujourd'hui ${hLabel(u.noon)}`; break;
    case 'd1': d = atTime(addDays(today, 1), u.am); label = `à demain ${hLabel(u.am)}`; break;
    case 'j1': {
      const cur = parseDt(it.echeance) || now;
      d = addDays(today, 1);
      d.setHours(cur.getHours(), cur.getMinutes(), 0, 0);
      label = `à demain ${hm(d)}`;
      break;
    }
    case 'mon':
      d = atTime(addDays(today, ((1 - today.getDay() + 7) % 7) || 7), u.am);
      label = `à lundi ${hLabel(u.am)}`;
      break;
    case 'fri':
      d = atTime(addDays(today, (5 - today.getDay() + 7) % 7), u.noon);
      if (d <= soon) d = addDays(d, 7);
      label = `à vendredi ${hLabel(u.noon)}`;
      break;
    case 'd7': d = atTime(addDays(today, 7), u.am); label = 'de 7 jours'; break;
    case 'd30': d = atTime(addDays(today, 30), u.am); label = 'de 30 jours'; break;
    default: return;
  }
  rescheduleTo(id, d, label);
}

function reschedule(id, days) {
  optimistic(id, it => {
    const d = addDays(startOfDay(new Date()), days);
    d.setHours(8);
    it.echeance = `${ymd(d)} 08:00:00`;
    it.type = 'Task';
    it.compteur_relance = String(relances(it) + 1);
  }, 'reschedule', { days }, { text: `⏩ Reporté au ${days === 1 ? 'demain' : '+' + days + 'j'} 08h` });
}

/** Change la date et/ou le rangement d'un élément : écran tout de suite, envoi ensuite. */
function patchItem(id, changes, msg, withUndo = true) {
  const i = state.items.findIndex(x => String(x.id) === String(id));
  if (i === -1) return;
  const before = Object.assign({}, state.items[i]);
  const next = Object.assign({}, before, changes);
  if (next.echeance) next.liste = '';
  next.type = next.echeance ? 'Task' : 'Note';
  if (next.liste === 'jour' && !next.cree_le) next.cree_le = nowLocal();
  const payload = {
    id: before.id, gros_titre: before.gros_titre, titre: before.titre, contenu: before.contenu,
    echeance: next.echeance || '', liste: next.liste || '',
    google_type: before.google_type === DAY_TYPE ? DAY_TYPE : HOUR_TYPE,
  };
  state.items[i] = next;
  queueWrite('save', { item: payload });
  saveCache();
  render();
  if (msg) toast(navigator.onLine === false ? savedMsg('') : msg, withUndo ? () => patchItem(id, { echeance: before.echeance, liste: before.liste || '' }, '↩️ Annulé', false) : undefined);
}
const toList = id => patchItem(id, { echeance: '', liste: 'long' }, '📋 Passé en liste long terme');
const moveTo = (id, liste, msg) => patchItem(id, { echeance: '', liste }, msg);
function planIn(id, days) {
  const d = addDays(startOfDay(new Date()), days);
  patchItem(id, { echeance: `${ymd(d)} 08:00:00`, liste: '' }, `📅 Planifié ${days === 1 ? 'demain' : 'dans ' + days + ' jours'} à 08h`);
}

function removeItem(it, ask = true) {
  if (!it || (ask && !confirm(`Supprimer définitivement « ${it.titre} » ?`))) return;
  state.items = state.items.filter(x => x.id !== it.id);
  queueWrite('delete', { id: it.id });
  saveCache();
  render();
  toast(savedMsg('🗑️ Supprimé'));
}

/** Ajout rapide d'une note du jour. */
function addQuickNote(text) {
  const raw = text.trim();
  if (!raw) return;
  // Le texte tapé va dans le CONTENU ; le titre est le sous-thème par défaut (« Divers », réglable dans ⚙︎).
  // Si tu as vidé ce réglage, on retombe sur l'ancien comportement : première ligne = titre.
  const dt = dailyTitle();
  const lines = raw.split('\n');
  const titre = dt || lines[0].slice(0, 120);
  const contenu = dt ? raw : (lines[0].slice(120) + '\n' + lines.slice(1).join('\n')).trim();
  const payload = { gros_titre: dailyFolder(), titre, contenu, echeance: '', google_type: HOUR_TYPE, liste: 'jour' };
  const local = Object.assign({ id: 'tmp-' + Date.now() + Math.random().toString(36).slice(2, 6), status: 'En cours', compteur_relance: '0', date_archive: '', cal_event_id: '', has_image: false, type: 'Note', cree_le: nowLocal() }, payload);
  upsertLocal(local);
  queueWrite('save', { item: payload }, local.id);
  saveCache();
  render();
  if (navigator.onLine === false) toast(savedMsg(''));
}

async function loadImage(id, quiet) {
  try {
    const res = await api('image', { id });
    if (res.image_b64) state.images[id] = res.image_b64; else if (!quiet) toast('Pas de photo');
    render();
  } catch (e) { if (!quiet) toast('⚠️ ' + e.message); }
}

const imgPending = new Set();
function autoLoadImages() {
  if (!uiCfg().autoImg || navigator.onLine === false) return;
  let n = 0;
  for (const it of state.items) {
    if (n >= 4) break;
    if (it.status === 'En cours' && it.has_image && !state.images[it.id] && !imgPending.has(it.id) && !String(it.id).startsWith('tmp-')) {
      imgPending.add(it.id);
      loadImage(it.id, true);
      n++;
    }
  }
}

// ---------- formulaire ----------
function fillDatalists(folder) {
  const uniq = arr => Array.from(new Set(arr.filter(Boolean))).sort((a, b) => a.localeCompare(b, 'fr'));
  const folders = uniq(state.items.map(it => it.gros_titre));
  const titles = uniq(state.items.filter(it => !folder || it.gros_titre === folder).map(it => it.titre));
  $('#dl-dossiers').innerHTML = folders.map(v => `<option value="${esc(v)}">`).join('');
  $('#dl-titres').innerHTML = (titles.length ? titles : uniq(state.items.map(it => it.titre))).map(v => `<option value="${esc(v)}">`).join('');
}

function openForm(item, preset) {
  const f = $('#item-form');
  state.editing = item || null;
  state.newImage = undefined;
  f.reset();
  $('#form-title').textContent = item ? '✏️ Modification' : '🖊️ Saisie';
  $('#btn-delete').hidden = !item;
  const src = item || Object.assign({}, store.get(KEY.draft, {}), preset || {});
  f.gros_titre.value = src.gros_titre || '';
  f.titre.value = src.titre || '';
  f.contenu.value = src.contenu || '';
  f.liste.value = src.liste || '';
  f.recurrence.value = src.recurrence || '';
  const dt = parseDt(src.echeance);
  f.date.value = dt ? ymd(dt) : (src.date || '');
  f.heure.value = dt ? `${pad(dt.getHours())}:${pad(dt.getMinutes())}` : (src.heure || '08:00');
  const gtype = src.google_type === DAY_TYPE ? DAY_TYPE : HOUR_TYPE;
  $$('input[name=google_type]', f).forEach(r => { r.checked = r.value === gtype; });
  updatePhotoState();
  updateDateClear();
  // Note du jour : dossier et sous-thème (titre) déjà remplis, curseur directement dans le contenu
  const isDaily = !item && src.liste === 'jour';
  if (isDaily) {
    if (!f.gros_titre.value) f.gros_titre.value = dailyFolder();
    if (!f.titre.value) f.titre.value = dailyTitle();
  }
  fillDatalists(f.gros_titre.value);
  $('#form-dialog').showModal();
  if (isDaily) setTimeout(() => f.contenu.focus(), 80);
  else if (!item && !f.gros_titre.value) setTimeout(() => f.gros_titre.focus(), 50);
}

function updateDateClear() { $('#date-clear').hidden = !$('#item-form').date.value; }

function updatePhotoState() {
  const had = state.editing && state.editing.has_image;
  let txt = '';
  let removable = false;
  if (state.newImage) { txt = '✓ Nouvelle photo prête'; removable = true; }
  else if (state.newImage === '') txt = 'Photo retirée';
  else if (had) { txt = 'Photo actuelle conservée'; removable = true; }
  $('#photo-state').textContent = txt;
  $('#photo-remove').hidden = !removable;
}

function saveDraft() {
  if (state.editing) return;
  const f = $('#item-form');
  store.set(KEY.draft, {
    gros_titre: f.gros_titre.value, titre: f.titre.value, contenu: f.contenu.value,
    date: f.date.value, heure: f.heure.value, liste: f.liste.value, recurrence: f.recurrence.value,
    google_type: ($('input[name=google_type]:checked', f) || {}).value,
  });
}

async function compressImage(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const im = new Image();
      im.onload = () => resolve(im);
      im.onerror = () => reject(new Error('Image illisible'));
      im.src = url;
    });
    for (const max of [400, 320, 240]) {
      const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.naturalWidth * scale));
      c.height = Math.max(1, Math.round(img.naturalHeight * scale));
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(img, 0, 0, c.width, c.height);
      for (const q of [0.7, 0.55, 0.4]) {
        const b64 = c.toDataURL('image/jpeg', q).split(',')[1];
        if (b64.length <= MAX_IMG) return b64;
      }
    }
    throw new Error('Photo trop lourde');
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function submitForm(ev) {
  ev.preventDefault();
  const f = $('#item-form');
  const gt = f.gros_titre.value.trim();
  const ti = f.titre.value.trim();
  if (!gt || !ti) { toast('⚠️ Dossier et Titre obligatoires'); return; }
  const echeance = f.date.value ? `${f.date.value} ${f.heure.value || '08:00'}:00` : '';
  const payload = {
    gros_titre: gt, titre: ti, contenu: f.contenu.value, echeance, liste: echeance ? '' : f.liste.value,
    recurrence: echeance && modOn('recurring') ? f.recurrence.value : '',
    google_type: ($('input[name=google_type]:checked', f) || {}).value || HOUR_TYPE,
  };
  if (state.newImage !== undefined) payload.image_b64 = state.newImage;
  const editing = state.editing;
  const newImage = state.newImage;
  $('#form-dialog').close();

  const local = Object.assign({}, editing || {
    id: 'tmp-' + Date.now() + Math.random().toString(36).slice(2, 6), status: 'En cours', compteur_relance: '0', date_archive: '', cal_event_id: '', has_image: false, cree_le: nowLocal(),
  }, payload, { type: echeance ? 'Task' : 'Note' });
  delete local.image_b64;
  if (newImage !== undefined) local.has_image = !!newImage;
  if (editing) payload.id = editing.id;
  upsertLocal(local);
  if (newImage) state.images[local.id] = newImage;
  else if (newImage === '') delete state.images[local.id];
  queueWrite('save', { item: payload }, editing ? undefined : local.id);
  if (!editing) store.del(KEY.draft);
  saveCache();
  render();
  toast(savedMsg(editing ? '✅ Modifications enregistrées' : '✅ Enregistré'));
}

async function deleteItem() {
  const it = state.editing;
  if (!it || !confirm(`Supprimer définitivement « ${it.titre} » ?`)) return;
  $('#form-dialog').close();
  await removeItem(it, false);
}

// ---------- toast ----------
let toastTimer;
function toast(text, undo) {
  const el = $('#toast');
  el.innerHTML = `<span>${esc(text)}</span>` + (undo ? '<button type="button">Annuler</button>' : '');
  el.hidden = false;
  if (undo) $('button', el).onclick = () => { el.hidden = true; undo(); };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, undo ? 5000 : 3000);
}

// ---------- connexion ----------
function showApp() {
  $('#login').hidden = true;
  $('#app').hidden = false;
  const cache = store.get(KEY.cache, null);
  if (cache && Array.isArray(cache.items)) {
    state.items = cache.items;
    state.journal = cache.journal || [];
    state.mails = cache.mails || [];
    state.calendarId = cache.calendarId || '';
    state.syncedAt = cache.syncedAt;
  }
  // une opération interrompue en plein envoi sera simplement renvoyée (le serveur ignore les doublons)
  OUTBOX.set(OUTBOX.get().map(o => Object.assign(o, { sending: false })));
  render();
  refresh();
  if (pendingShared) { const s = pendingShared; pendingShared = null; handleShared(s); }
}

function showLogin(msg) {
  $('#app').hidden = true;
  $('#login').hidden = false;
  const hashApi = new URLSearchParams(location.hash.slice(1)).get('api');
  $('#login-api').value = hashApi || (state.cfg && state.cfg.api) || '';
  $('#login-error').hidden = !msg;
  $('#login-error').textContent = msg || '';
}

function logout(msg) {
  { const ln = LN(); if (ln) ln.getPending().then(p => p.notifications.length && ln.cancel({ notifications: p.notifications.map(n => ({ id: n.id })) })).catch(() => {}); }
  store.del(KEY.cfg);
  store.del(KEY.cache);
  store.del(KEY.outbox);
  state.cfg = null;
  state.journal = [];
  state.mails = [];
  state.items = [];
  state.images = {};
  $$('dialog[open]').forEach(d => d.close());
  showLogin(msg);
}

async function onLogin(ev) {
  ev.preventDefault();
  const api_ = $('#login-api').value.trim();
  const pwd = $('#login-pwd').value;
  const btn = $('#login-form button[type=submit]');
  btn.disabled = true;
  btn.textContent = 'Connexion…';
  state.cfg = { api: api_, pwd };
  try {
    await api('ping');
    store.set(KEY.cfg, state.cfg);
    if (location.hash) history.replaceState(null, '', location.pathname);
    $('#login-pwd').value = '';
    showApp();
  } catch (e) {
    state.cfg = null;
    $('#login-error').textContent = e.message;
    $('#login-error').hidden = false;
  } finally {
    btn.disabled = false;
    btn.textContent = 'Connexion';
  }
}


// ---------- notifications de l'app (APK Android : notifications locales, sans serveur) ----------
const NOTIF_DEFAULT = { review: { on: false, days: 7, next: '' }, tasks: { on: false }, clean: { on: false, at: '20:00' }, journal: { on: false, at: '21:00' }, morning: { on: false, at: '07:30' }, opts: { persist: true, stop: true, snooze: 30, text: 'texte' }, weekly: { on: false, day: 0, at: '18:00' } };
function notifCfg() {
  const c = store.get(KEY.notif, {});
  return {
    review: Object.assign({}, NOTIF_DEFAULT.review, c.review),
    tasks: Object.assign({}, NOTIF_DEFAULT.tasks, c.tasks),
    clean: Object.assign({}, NOTIF_DEFAULT.clean, c.clean),
    journal: Object.assign({}, NOTIF_DEFAULT.journal, c.journal),
    morning: Object.assign({}, NOTIF_DEFAULT.morning, c.morning),
    opts: Object.assign({}, NOTIF_DEFAULT.opts, c.opts),
    weekly: Object.assign({}, NOTIF_DEFAULT.weekly, c.weekly),
  };
}
const localInput = d => `${ymd(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
function LN() {
  const C = window.Capacitor;
  return (C && C.isNativePlatform && C.isNativePlatform() && C.Plugins && C.Plugins.LocalNotifications) || null;
}

async function notifPermission(ask) {
  const ln = LN();
  if (!ln) return false;
  try {
    let p = await ln.checkPermissions();
    if (p.display !== 'granted' && ask) p = await ln.requestPermissions();
    return p.display === 'granted';
  } catch (e) { return false; }
}

let notifTimer;
function scheduleNotifSync() {
  if (!LN()) return;
  clearTimeout(notifTimer);
  notifTimer = setTimeout(syncNotifications, 2500);
}

/** Première ligne non vide d'un texte (cases à cocher lisibles). */
const firstTextLine = c => plainChecklist(String(c || '').trim()).split('\n').map(l => l.trim()).find(Boolean) || '';

/** Libellé court d'une note dans une liste de notification : son texte (le titre sert au classement), sinon son titre. */
function notifMain(it, max = 40) {
  const mode = notifCfg().opts.text;
  const txt = firstTextLine(it.contenu);
  return (mode === 'titre' || !txt ? String(it.titre || '') : txt).slice(0, max);
}

/** Titre, corps et texte déplié d'une notification de tâche, selon le réglage « texte / titre / les deux ». */
function taskNotifParts(it, dt) {
  const mode = notifCfg().opts.text;
  const icon = it.google_type === DAY_TYPE ? '📌 ' : '⏰ ';
  const when = it.google_type === DAY_TYPE ? "Aujourd'hui" : `à ${pad(dt.getHours())}h${pad(dt.getMinutes())}`;
  const lines = plainChecklist(String(it.contenu || '').trim()).split('\n').map(l => l.trim()).filter(Boolean);
  const full = lines.join('\n').slice(0, 600);
  const titre = String(it.titre || '');
  if (mode === 'titre' || !lines.length) return { title: icon + titre, body: `📁 ${it.gros_titre} · ${when}`, big: `📁 ${it.gros_titre} · ${when}` };
  if (mode === 'les deux') return { title: icon + titre, body: lines.join(' · ').slice(0, 160), big: `${full}\n\n🕒 ${when}` };
  return { title: icon + lines[0].slice(0, 80), body: lines.slice(1).join(' · ').slice(0, 160) || `🕒 ${when}`, big: `${full}\n\n🕒 ${when}` };
}

/** Boutons des notifications : « Plus tard » (re-sonne dans N minutes) et « Ouvrir ». */
function notifActionTypes() {
  const snooze = { id: 'snooze', title: `Plus tard (${notifCfg().opts.snooze} min)` };
  return [
    { id: 'yn-journal', actions: [snooze, { id: 'open', title: 'Ouvrir le journal' }] },
    { id: 'yn-morning', actions: [snooze, { id: 'open', title: 'Ouvrir le check-up' }] },
    { id: 'yn-clean', actions: [snooze, { id: 'open', title: 'Faire le ménage' }] },
    { id: 'yn-weekly', actions: [snooze, { id: 'open', title: 'Faire la revue' }] },
  ];
}

/** Annule puis re-planifie toutes les notifications à partir des données actuelles. */
async function syncNotifications() {
  const ln = LN();
  if (!ln) return;
  const cfg = notifCfg();
  try {
    const pending = await ln.getPending();
    // les reports « Plus tard » (ids 3000-3099) ne sont pas annulés par la re-planification
    const old = (pending.notifications || []).filter(n => !(n.id >= 3000 && n.id < 3100));
    if (old.length) await ln.cancel({ notifications: old.map(n => ({ id: n.id })) });
    if (!cfg.review.on && !cfg.tasks.on && !cfg.clean.on && !cfg.journal.on && !cfg.morning.on && !cfg.weekly.on) return;
    if (!(await notifPermission(false))) return;
    const now = new Date();
    const out = [];
    try { await ln.registerActionTypes({ types: notifActionTypes() }); } catch (e) { /* boutons indisponibles : tant pis */ }
    // canal « importance haute » : la notification s'affiche en bannière et reste dans le volet
    try { await ln.createChannel({ id: 'yn-journal', name: 'Journal, check-up et ménage', description: 'Rappels du matin et du soir', importance: 4, visibility: 1, vibration: true }); } catch (e) { /* canal déjà créé */ }

    if (cfg.review.on && cfg.review.next) {
      const n = Math.max(1, cfg.review.days | 0);
      let at = new Date(cfg.review.next);
      if (isNaN(at)) at = new Date(now.getTime() + 3600000);
      while (at <= now) at = addDays(at, n);
      if (localInput(at) !== cfg.review.next) { cfg.review.next = localInput(at); store.set(KEY.notif, cfg); }
      const notes = longItems(state.items);
      const sample = notes.slice(0, 3).map(it => notifMain(it)).join(', ');
      const body = notes.length
        ? `${notes.length} élément${notes.length > 1 ? 's' : ''} en attente : ${sample}${notes.length > 3 ? '…' : ''}`
        : 'Un coup d\'œil à ta liste long terme ?';
      const count = Math.min(60, Math.ceil(90 / n));
      for (let k = 0; k < count; k++) {
        out.push({ id: 1 + k, title: '📋 Revue de ta liste long terme', body, schedule: { at: addDays(at, k * n), allowWhileIdle: true }, extra: { tab: 'long' } });
      }
    }

    if (cfg.clean.on && modOn('daynotes')) {
      const dn = dayNotes(state.items);
      const [hh, mm] = (cfg.clean.at || '20:00').split(':').map(Number);
      if (dn.length) {
        out.push({
          id: 2000, title: '🧹 Ménage des notes du jour',
          body: `${dn.length} note${dn.length > 1 ? 's' : ''} à trier : ${dn.slice(0, 3).map(it => notifMain(it)).join(', ')}${dn.length > 3 ? '…' : ''}`,
          schedule: { on: { hour: hh || 0, minute: mm || 0 }, allowWhileIdle: true }, extra: { tab: 'daynotes', kind: 'clean' }, actionTypeId: 'yn-clean', channelId: 'yn-journal', ongoing: cfg.opts.persist, autoCancel: true,
        });
      } else {
        cancelSnoozed('clean');
        clearDelivered(2000, 2000, 'clean');
      }
    }

    if (cfg.weekly.on && modOn('weekly')) {
      const [wh, wm] = (cfg.weekly.at || '18:00').split(':').map(Number);
      const body = `${activeTasks(state.items).filter(x => x.dt < startOfDay(now)).length} en retard · ${dayNotes(state.items).length} notes à trier · ${longItems(state.items).length} en long terme`;
      for (let k = 0; k < 8; k++) {
        const delta = ((cfg.weekly.day - now.getDay() + 7) % 7) + 7 * k;
        const at = new Date(now.getFullYear(), now.getMonth(), now.getDate() + delta, wh || 0, wm || 0);
        if (at <= now) continue;
        out.push({ id: 2300 + k, title: '🧭 Revue de la semaine', body, schedule: { at, allowWhileIdle: true }, extra: { tab: 'long', kind: 'weekly' }, actionTypeId: 'yn-weekly', channelId: 'yn-journal', ongoing: false, autoCancel: true });
      }
    }

    if (cfg.morning.on && modOn('journal')) {
      const [mh, mm] = (cfg.morning.at || '07:30').split(':').map(Number);
      const doneToday = cfg.opts.stop && morningComplete(jEntry(ymd(now)));
      for (let k = 0; k < 14; k++) {
        const at = new Date(now.getFullYear(), now.getMonth(), now.getDate() + k, mh || 0, mm || 0);
        if (at <= now || (k === 0 && doneToday)) continue;
        out.push({ id: 2200 + k, title: '☀️ Bonjour !', body: "À quelle heure t'es-tu réveillé ? Mauvais rêve ou panique cette nuit ?", schedule: { at, allowWhileIdle: true }, extra: { tab: 'journal', morning: true, kind: 'morning' }, actionTypeId: 'yn-morning', channelId: 'yn-journal', ongoing: cfg.opts.persist, autoCancel: true });
      }
    }

    if (cfg.journal.on && modOn('journal')) {
      const [jh, jm] = (cfg.journal.at || '21:00').split(':').map(Number);
      const todayDone = cfg.opts.stop && eveningComplete(jEntry(ymd(now)));
      for (let k = 0; k < 14; k++) {
        const at = new Date(now.getFullYear(), now.getMonth(), now.getDate() + k, jh || 0, jm || 0);
        if (at <= now || (k === 0 && todayDone)) continue;
        out.push({ id: 2100 + k, title: '🌙 Ta journée', body: "Comment s'est passée ta journée ? 😄 🙂 😐 😕 😣", schedule: { at, allowWhileIdle: true }, extra: { tab: 'journal', kind: 'journal' }, actionTypeId: 'yn-journal', channelId: 'yn-journal', ongoing: cfg.opts.persist, autoCancel: true });
      }
    }

    if (cfg.tasks.on) {
      activeTasks(state.items).filter(x => x.dt > now).slice(0, 50).forEach((x, k) => {
        const p = taskNotifParts(x.it, x.dt);
        out.push({
          id: 1000 + k, title: p.title, body: p.body, largeBody: p.big,
          schedule: { at: x.dt, allowWhileIdle: true }, extra: { tab: 'jour' },
        });
      });
    }
    if (out.length) await ln.schedule({ notifications: out });
  } catch (e) { console.warn('notifications', e); }
}

function initNotifUi() {
  const native = !!LN();
  const cfg = notifCfg();
  ['#nt-review', '#nt-days', '#nt-next', '#nt-clean', '#nt-morning', '#nt-journal', '#nt-weekly', '#nt-weekly-day', '#nt-weekly-at', '#nt-persist', '#nt-stop', '#nt-snooze', '#nt-text', '#nt-tasks', '#btn-nt-test'].forEach(s => { $(s).disabled = !native; });
  $('#nt-info').textContent = native
    ? 'Notifications locales : elles marchent même sans connexion, app fermée.'
    : "Les notifications sont disponibles dans l'app Android (APK). L'heure du ménage règle quand la bulle apparaît sur l'onglet.";
  $('#nt-review').checked = cfg.review.on;
  $('#nt-days').value = String(cfg.review.days);
  $('#nt-tasks').checked = cfg.tasks.on;
  $('#nt-clean').checked = cfg.clean.on;
  $('#nt-clean-at').value = cfg.clean.at || '20:00';
  $('#nt-persist').checked = cfg.opts.persist;
  $('#nt-stop').checked = cfg.opts.stop;
  $('#nt-snooze').value = String(cfg.opts.snooze);
  $('#nt-text').value = cfg.opts.text;
  $('#nt-weekly').checked = cfg.weekly.on;
  $('#nt-weekly-day').value = String(cfg.weekly.day);
  $('#nt-weekly-at').value = cfg.weekly.at || '18:00';
  $('#nt-morning').checked = cfg.morning.on;
  $('#nt-morning-at').value = cfg.morning.at || '07:30';
  $('#nt-journal').checked = cfg.journal.on;
  $('#nt-journal-at').value = cfg.journal.at || '21:00';
  let next = cfg.review.next;
  if (!next) { const d = addDays(startOfDay(new Date()), 1); d.setHours(9); next = localInput(d); }
  $('#nt-next').value = next;
}

async function saveNotifUi() {
  const cfg = {
    review: { on: $('#nt-review').checked, days: parseInt($('#nt-days').value, 10) || 7, next: $('#nt-next').value },
    tasks: { on: $('#nt-tasks').checked },
    clean: { on: $('#nt-clean').checked, at: $('#nt-clean-at').value || '20:00' },
    journal: { on: $('#nt-journal').checked, at: $('#nt-journal-at').value || '21:00' },
    morning: { on: $('#nt-morning').checked, at: $('#nt-morning-at').value || '07:30' },
    opts: { persist: $('#nt-persist').checked, stop: $('#nt-stop').checked, snooze: parseInt($('#nt-snooze').value, 10) || 30, text: $('#nt-text').value || 'texte' },
    weekly: { on: $('#nt-weekly').checked, day: parseInt($('#nt-weekly-day').value, 10) || 0, at: $('#nt-weekly-at').value || '18:00' },
  };
  if ((cfg.review.on || cfg.tasks.on || cfg.clean.on || cfg.journal.on || cfg.morning.on || cfg.weekly.on) && LN() && !(await notifPermission(true))) {
    cfg.review.on = false; cfg.tasks.on = false; cfg.clean.on = false; cfg.journal.on = false; cfg.morning.on = false; cfg.weekly.on = false;
    $('#nt-weekly').checked = false; $('#nt-morning').checked = false; $('#nt-review').checked = false; $('#nt-tasks').checked = false; $('#nt-clean').checked = false; $('#nt-journal').checked = false;
    toast("⚠️ Autorise les notifications dans les réglages Android de l'app");
  }
  store.set(KEY.notif, cfg);
  await syncNotifications();
  render();
}

async function testNotif() {
  const ln = LN();
  if (!ln) return;
  if (!(await notifPermission(true))) { toast('⚠️ Notifications refusées par Android'); return; }
  try {
    await ln.schedule({ notifications: [{
      id: 9999, title: '🔔 YouNote', body: 'Les notifications fonctionnent ✅',
      schedule: { at: new Date(Date.now() + 5000), allowWhileIdle: true }, extra: { tab: 'daynotes' },
    }] });
    toast('Notification dans 5 secondes… (quitte l\'app pour voir)');
  } catch (e) { toast('⚠️ ' + e.message); }
}

function bindNotifs() {
  ['#nt-review', '#nt-days', '#nt-next', '#nt-tasks', '#nt-clean', '#nt-clean-at', '#nt-journal', '#nt-journal-at', '#nt-morning', '#nt-morning-at', '#nt-persist', '#nt-stop', '#nt-snooze', '#nt-text', '#nt-weekly', '#nt-weekly-day', '#nt-weekly-at'].forEach(s => $(s).addEventListener('change', saveNotifUi));
  $('#btn-nt-test').addEventListener('click', testNotif);
  const ln = LN();
  if (ln) {
    // toucher une notification (ou un de ses boutons) : on ouvre ce qu'il faut
    ln.addListener('localNotificationActionPerformed', handleNotifAction);
  }
}

function openNotifTarget(extra, actionId) {
  if (extra.tab) switchTab(extra.tab);
  if (extra.kind === 'weekly') { openReview(); return; }
  if (extra.kind === 'morning') openMorning();
  else if (actionId === 'open' && extra.kind === 'journal') openJournal();
}

function handleNotifAction(ev) {
  const n = ev && ev.notification;
  if (!n || !state.cfg) return;
  if (ev.actionId === 'snooze') { snoozeNotif(n); return; }
  openNotifTarget(n.extra || {}, ev.actionId);
}

/** « Plus tard » : la notification re-sonne dans N minutes, puis l'app repart en arrière-plan. */
async function snoozeNotif(n) {
  const ln = LN();
  if (!ln) return;
  const cfg = notifCfg();
  const extra = n.extra || {};
  const mins = Math.max(1, parseInt(cfg.opts.snooze, 10) || 30);
  try {
    await ln.schedule({ notifications: [{
      id: 3000 + (Math.floor(Date.now() / 60000) % 90), title: n.title, body: n.body,
      schedule: { at: new Date(Date.now() + mins * 60000), allowWhileIdle: true },
      extra: Object.assign({}, extra), channelId: 'yn-journal', ongoing: cfg.opts.persist, autoCancel: true,
      actionTypeId: n.actionTypeId || 'yn-' + (extra.kind || 'journal'),
    }] });
    await ln.removeDeliveredNotifications({ notifications: [{ id: n.id }] });
  } catch (e) { /* tant pis */ }
  const App = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App;
  if (App && App.minimizeApp) App.minimizeApp();   // retour immédiat à ce que tu faisais
}

async function cancelSnoozed(kind) {
  const ln = LN();
  if (!ln) return;
  try {
    const p = await ln.getPending();
    const ids = (p.notifications || []).filter(n => n.id >= 3000 && n.id < 3100 && (!kind || (n.extra && n.extra.kind === kind))).map(n => ({ id: n.id }));
    if (ids.length) await ln.cancel({ notifications: ids });
  } catch (e) { /* pas grave */ }
}

// ---------- journal du soir ----------
const SCALES = {
  humeur: { emo: ['😣', '😕', '😐', '🙂', '😄'], txt: ['Très mauvaise', 'Mauvaise', 'Moyenne', 'Bonne', 'Excellente'], label: 'Humeur' },
  fatigue: { emo: ['😵', '🥱', '😐', '🙂', '⚡'], txt: ['Épuisé', 'Très fatigué', 'Moyen', 'Reposé', 'En pleine forme'], label: 'Énergie' },
  lever: { emo: ['😫', '😩', '😐', '🙂', '🌞'], txt: ['Très dur', 'Dur', 'Moyen', 'Facile', 'Très facile'], label: 'Lever' },
  // ici « plus haut = plus intense » : les couleurs sont inversées (vert = calme)
  stress: { emo: ['😌', '🙂', '😐', '😟', '🤯'], txt: ['Aucun', 'Léger', 'Moyen', 'Fort', 'Très fort'], label: 'Stress', inv: true },
  precipitation: { emo: ['🐢', '🚶', '🏃', '💨', '🌪️'], txt: ['Très tranquille', 'Posé', 'Soutenu', 'Course', 'Course folle'], label: 'Rythme', inv: true },
  travail: { emo: ['🛋️', '📄', '💼', '📚', '🏔️'], txt: ['Aucune', 'Légère', 'Normale', 'Chargée', 'Énorme'], label: 'Travail', inv: true },
};
const SKEYS = Object.keys(SCALES);
const heatColor = (k, v) => (SCALES[k].inv ? HEAT[5 - v] : HEAT[v - 1]);
const HEAT = ['#d9534f', '#e8963c', '#e6c84a', '#9cc55a', '#4caf6f'];
const JTIMES = ['coucher_prevu', 'coucher_reel', 'reveil', 'sortie_lit', 'eveil'];
/** Journée du soir terminée : les 6 critères sont renseignés. */
const eveningComplete = e => !!e && SKEYS.every(k => e[k]);
/** Check-up du matin terminé : heure de réveil, réveil (ou « pas de réveil »), mauvais rêve, panique. */
const morningComplete = e => !!e && !!e.eveil && (!!e.reveil || e.sans_reveil === '1') && !!e.cauchemar && !!e.panique;
const mDone = e => !!(e && (e.eveil || e.cauchemar || e.panique));
function setRadio(f, name, v) { $$(`input[name=${name}]`, f).forEach(r => { r.checked = r.value === String(v); }); }
const nowHM = () => { const d = new Date(); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const jv = {};
SKEYS.forEach(k => { jv[k] = 0; });
const jEntry = date => state.journal.find(x => x.date === date);
const emo = (k, v) => (+v >= 1 && +v <= 5 ? SCALES[k].emo[v - 1] : '·');

function minOf(hm) { const m = String(hm || '').match(/^(\d{2}):(\d{2})$/); return m ? +m[1] * 60 + +m[2] : null; }
/** Écart en minutes entre deux heures (gère le passage de minuit). */
function gap(from, to) {
  const x = minOf(from), y = minOf(to);
  if (x === null || y === null) return null;
  let d = y - x;
  if (d < -720) d += 1440;
  if (d > 720) d -= 1440;
  return d;
}
const fmtGap = d => (d === null ? '' : d === 0 ? 'pile à l\'heure' : (d > 0 ? '+' : '−') + (Math.abs(d) >= 60 ? `${Math.floor(Math.abs(d) / 60)}h${pad(Math.abs(d) % 60)}` : `${Math.abs(d)} min`));
const fmtDur = d => (d === null || d < 0 ? '' : `${Math.floor(d / 60)}h${pad(d % 60)}`);
const vacFilter = () => uiCfg().vacFilter || 'all';
const matchVac = e => vacFilter() === 'all' || (vacFilter() === 'vac' ? e.vacances === '1' : e.vacances !== '1');
const VAC_LABEL = { all: 'tous les jours', work: 'hors vacances', vac: 'vacances seulement' };
function setVacFilter(v) {
  store.set(KEY.ui, Object.assign({}, store.get(KEY.ui, {}), { vacFilter: v }));
  render();
}

const jDone = e => e && (SKEYS.some(k => e[k]) || e.commentaire);

function journalDue() {
  if (eveningComplete(jEntry(ymd(new Date())))) return false;
  const [hh, mm] = (notifCfg().journal.at || '21:00').split(':').map(Number);
  const now = new Date();
  return now >= new Date(now.getFullYear(), now.getMonth(), now.getDate(), hh || 0, mm || 0);
}

function morningDue() {
  if (morningComplete(jEntry(ymd(new Date())))) return false;
  const [hh, mm] = (notifCfg().morning.at || '07:30').split(':').map(Number);
  const now = new Date();
  return now >= new Date(now.getFullYear(), now.getMonth(), now.getDate(), hh || 0, mm || 0) && now.getHours() < 14;
}

function renderHome(overdue, todays) {
  const dn = dayNotes(state.items);
  const lt = longItems(state.items);
  const tile = (go, n, label, alert) => `<button class="tile ${alert ? 'alert' : ''}" data-go="${go}"><b>${n}</b><span>${label}</span></button>`;
  const te = jEntry(ymd(new Date()));
  let html = `<div class="banner">🏠 <b>${dayLabel(new Date())}</b></div><div class="tiles">`;
  html += tile('jour', overdue.length, 'en retard', overdue.length > 0);
  html += tile('jour', todays.length, "à faire aujourd'hui", false);
  if (modOn('daynotes')) html += tile('daynotes', dn.length, 'notes à trier', cleanupDue(dn));
  if (modOn('long')) html += tile('long', lt.length, 'long terme', false);
  if (modOn('weekly')) html += `<button class="tile" data-review="1"><b>🧭</b><span>revue de la semaine<br>${lastReviewText()}</span></button>`;
  if (modOn('journal')) {
    html += tile('journal', morningComplete(te) ? '✅' : '☀️', morningComplete(te) ? 'check-up fait' : mDone(te) ? 'check-up à finir' : 'check-up du matin', morningDue());
    html += tile('journal', eveningComplete(te) ? '✅' : '🌙', eveningComplete(te) ? 'journal rempli' : jDone(te) ? 'journal à finir' : 'journal du soir', journalDue());
  }
  html += '</div>';
  if (overdue.length) html += `<h2 class="section-title danger">En retard · ${overdue.length}</h2>` + cards(overdue, { overdue: true });
  if (todays.length) html += `<h2 class="section-title">Aujourd'hui · ${todays.length}</h2>` + cards(todays);
  if (!overdue.length && !todays.length) html += empty('🎉', "Rien de prévu aujourd'hui.");
  return html;
}

// ---------- tendances du journal ----------
const mean = arr => (arr.length ? arr.reduce((x, y) => x + y, 0) / arr.length : null);
function insightsHtml() {
  const E = state.journal.filter(e => e.date && matchVac(e));
  if (E.length < 7) return `<div class="jstats"><b>🔎 Tendances</b><span class="muted small">Il faut au moins 7 jours dans le journal (tu en as ${E.length}).</span></div>`;
  const out = [];
  const vals = (A, k) => A.map(e => +e[k]).filter(Boolean);
  const cmp = (icon, A, B, key, nA, nB) => {
    const a1 = mean(vals(A, key)), b1 = mean(vals(B, key));
    if (A.length < 3 || B.length < 3 || a1 === null || b1 === null || Math.abs(a1 - b1) < 0.4) return;
    out.push(`${icon} ${SCALES[key].label} : <b>${a1.toFixed(1)}</b> ${nA} (${A.length} j) contre <b>${b1.toFixed(1)}</b> ${nB} (${B.length} j)`);
  };
  if (vacFilter() === 'all') {
    const V = E.filter(e => e.vacances === '1'), W = E.filter(e => e.vacances !== '1');
    SKEYS.forEach(k => cmp('🏖️', V, W, k, 'en vacances', 'hors vacances'));
  }
  const noAl = E.filter(e => e.sans_reveil === '1'), withAl = E.filter(e => e.sans_reveil !== '1' && e.reveil);
  ['lever', 'fatigue', 'humeur'].forEach(k => cmp('⏰', noAl, withAl, k, 'sans réveil', 'avec réveil'));
  const sleep = e => gap(e.coucher_reel, e.eveil || e.reveil);
  const long7 = E.filter(e => sleep(e) !== null && sleep(e) >= 420), short7 = E.filter(e => sleep(e) !== null && sleep(e) < 420);
  ['fatigue', 'humeur'].forEach(k => cmp('😴', long7, short7, k, 'après ≥ 7h de nuit', 'après une nuit plus courte'));
  const late = E.filter(e => (gap(e.coucher_prevu, e.coucher_reel) ?? -1) >= 30), ontime = E.filter(e => gap(e.coucher_prevu, e.coucher_reel) !== null && gap(e.coucher_prevu, e.coucher_reel) < 30);
  cmp('🕛', ontime, late, 'lever', "quand tu t'endors à l'heure", "quand tu t'endors 30 min+ trop tard");
  const bad = E.filter(e => e.cauchemar === '1'), calm = E.filter(e => e.cauchemar === '0');
  cmp('😱', calm, bad, 'humeur', 'sans mauvais rêve', 'après un mauvais rêve');
  const pan = E.filter(e => e.panique === '1'), nopan = E.filter(e => e.panique === '0');
  cmp('😨', nopan, pan, 'stress', 'sans panique au réveil', 'avec panique au réveil');
  const both = E.filter(e => +e.stress && +e.travail);
  if (both.length >= 7) {
    const xs = both.map(e => +e.travail), ys = both.map(e => +e.stress), mx = mean(xs), my = mean(ys);
    const num = xs.reduce((s, x, i) => s + (x - mx) * (ys[i] - my), 0);
    const den = Math.sqrt(xs.reduce((s, x) => s + (x - mx) ** 2, 0) * ys.reduce((s, y) => s + (y - my) ** 2, 0));
    const r = den ? num / den : 0;
    if (Math.abs(r) >= 0.4) out.push(`💼 ${r > 0 ? 'Plus ta charge de travail monte, plus ton stress monte' : 'Ta charge de travail et ton stress évoluent en sens inverse'} (corrélation ${r.toFixed(2)})`);
  }
  const byDay = {};
  E.forEach(e => { const d = parseDt(e.date).getDay(); if (+e.humeur) (byDay[d] = byDay[d] || []).push(+e.humeur); });
  const ranked = Object.keys(byDay).filter(d => byDay[d].length >= 2).map(d => ({ d: +d, m: mean(byDay[d]) })).sort((x, y) => y.m - x.m);
  const DN = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
  if (ranked.length >= 3) out.push(`📆 Humeur : meilleur jour <b>${DN[ranked[0].d]}</b> (${ranked[0].m.toFixed(1)}), plus dur <b>${DN[ranked[ranked.length - 1].d]}</b> (${ranked[ranked.length - 1].m.toFixed(1)})`);
  return `<div class="jstats"><b>🔎 Tendances</b>${out.length ? out.map(t => `<div class="insight">${t}</div>`).join('') : '<span class="muted small">Rien de marquant pour l\'instant : continue à remplir ton journal.</span>'}</div>`;
}

function renderJournal() {
  const today = ymd(new Date());
  const te = jEntry(today);
  let html = morningDue() ? '<div class="banner alert">☀️ <b>Check-up du matin</b> : heure de réveil, mauvais rêve, panique ? <button class="btn primary sm" data-mopen="1">Répondre</button></div>' : '';
  if (eveningComplete(te)) {
    html += `<div class="banner">🌙 Aujourd'hui : <b>${emo('humeur', te.humeur)} ${emo('fatigue', te.fatigue)} ${emo('lever', te.lever)}</b> · <button class="link" data-jopen="${today}">Modifier</button></div>`;
  } else {
    html += `<div class="banner ${journalDue() ? 'alert' : ''}">🌙 <b>${jDone(te) ? 'Journée commencée' : journalDue() ? 'C\'est l\'heure du bilan' : 'Bilan de la journée'}</b> : ${jDone(te) ? 'il reste des critères à renseigner.' : 'comment s\'est passé ta journée ?'} <button class="btn primary sm" data-jopen="${today}">${jDone(te) ? 'Compléter' : 'Remplir'}</button></div>`;
  }
  // 30 derniers jours : une pastille par jour
  const days = [];
  for (let k = 29; k >= 0; k--) days.push(ymd(addDays(startOfDay(new Date()), -k)));
  const strip = key => `<div class="heat">${days.map(d => {
    const v = +((jEntry(d) || {})[key]) || 0;
    const isVac = (jEntry(d) || {}).vacances === '1';
    return `<i class="${isVac ? 'vac' : ''}" style="${v ? 'background:' + heatColor(key, v) : ''}" title="${d}${isVac ? ' 🏖️' : ''}${v ? ' : ' + SCALES[key].txt[v - 1] : ''}"></i>`;
  }).join('')}</div>`;
  const last7 = state.journal.filter(e => e.date && matchVac(e)).slice(0, 7);
  const avg = key => { const v = last7.map(e => +e[key]).filter(Boolean); return v.length ? v.reduce((x, y) => x + y, 0) / v.length : 0; };
  const avgGap = (k1, k2) => { const v = last7.map(e => gap(e[k1], e[k2])).filter(x => x !== null); return v.length ? Math.round(v.reduce((x, y) => x + y, 0) / v.length) : null; };
  const stat = (key, label) => `<div class="jstat"><span>${label}</span>${strip(key)}<b>${avg(key) ? emo(key, Math.round(avg(key))) + ' ' + avg(key).toFixed(1) : '–'}</b></div>`;
  const out = avgGap('reveil', 'sortie_lit');
  const late = avgGap('coucher_prevu', 'coucher_reel');
  const l30 = days.map(jEntry).filter(Boolean);
  const nm = l30.filter(e => e.cauchemar === '1').length, nmKnown = l30.filter(e => e.cauchemar).length;
  const np = l30.filter(e => e.panique === '1').length, npKnown = l30.filter(e => e.panique).length;
  const vf = vacFilter();
  html += `<div class="vacbar"><button class="btn sm" data-vac="1">🏖️ Vacances…</button><span class="seg-mini" title="Jours pris en compte dans les moyennes et tendances">${Object.keys(VAC_LABEL).map(k => `<button class="${vf === k ? 'on' : ''}" data-vfilter="${k}">${k === 'all' ? 'Tous' : k === 'work' ? 'Hors vacances' : 'Vacances'}</button>`).join('')}</span></div>`;
  html += `<div class="jstats">
    ${SKEYS.map(k => stat(k, SCALES[k].label)).join('')}
    <div class="muted small">30 derniers jours · moyennes sur les 7 dernières journées (${VAC_LABEL[vf]})${out !== null ? ` · sortie du lit : ${fmtGap(out)} après le réveil` : ''}${late !== null ? ` · endormissement : ${fmtGap(late)} vs prévu` : ''}${nmKnown ? ` · 😱 mauvais rêves : ${nm}/${nmKnown}` : ''}${npKnown ? ` · 😨 paniques : ${np}/${npKnown}` : ''}</div>
  </div>`;
  if (modOn('insights')) html += insightsHtml();
  const rows = state.journal.filter(e => e.date).slice(0, 60);
  if (!rows.length) return html + empty('🌙', 'Ton journal est vide. Remplis ta première journée !');
  return html + '<h2 class="section-title">Historique</h2>' + rows.map(e => {
    const d = parseDt(e.date);
    const asleep = e.coucher_reel ? `😴 endormi ${e.coucher_reel}${e.coucher_prevu ? ` (prévu ${e.coucher_prevu}${gap(e.coucher_prevu, e.coucher_reel) ? ', ' + fmtGap(gap(e.coucher_prevu, e.coucher_reel)) : ''})` : ''}` : (e.coucher_prevu ? `🛏️ prévu ${e.coucher_prevu}` : '');
    const sleep = fmtDur(gap(e.coucher_reel, e.eveil || e.reveil));
    const noAlarm = e.sans_reveil === '1';
    const wakeGap = noAlarm ? gap(e.eveil, e.sortie_lit) : gap(e.reveil, e.sortie_lit);
    const wake = noAlarm || e.reveil || e.sortie_lit ? `⏰ ${noAlarm ? 'pas de réveil' : (e.reveil || '?')} → 🚶 ${e.sortie_lit || '?'}${wakeGap !== null ? ' (' + fmtGap(wakeGap) + ')' : ''}` : '';
    const flags = [e.cauchemar === '1' && '😱 mauvais rêve', e.panique === '1' && '😨 panique'].filter(Boolean).join(' · ');
    const meta = [asleep, sleep && `⏱️ ${sleep}`, e.eveil && `👀 réveillé ${e.eveil}`, wake, flags].filter(Boolean).join(' · ');
    return `<article class="card jrow" data-jopen="${esc(e.date)}">
      <div class="jhead"><b>${esc(dayLabel(d))}${e.vacances === '1' ? ' 🏖️' : ''}</b><span class="jemo" title="Humeur · énergie · lever">${emo('humeur', e.humeur)} ${emo('fatigue', e.fatigue)} ${emo('lever', e.lever)}</span></div>
      <div class="small muted" title="Stress · rythme · travail">😰 ${emo('stress', e.stress)} · 🏃 ${emo('precipitation', e.precipitation)} · 💼 ${emo('travail', e.travail)}</div>
      ${meta ? `<div class="muted small">${esc(meta)}</div>` : ''}
      ${e.commentaire ? `<p>${esc(e.commentaire)}</p>` : ''}
    </article>`;
  }).join('');
}

function paintScales() {
  $$('#journal-form .scale').forEach(box => {
    const key = box.dataset.key;
    $$('button', box).forEach((b, i) => b.classList.toggle('on', jv[key] === i + 1));
    $('.scale-label', box).textContent = jv[key] ? SCALES[key].txt[jv[key] - 1] : '';
  });
}

function loadJournalForm(date) {
  const f = $('#journal-form');
  const e = jEntry(date);
  f.date.value = date;
  const prev = state.journal.find(x => x.date !== date && (x.coucher_prevu || x.reveil)) || {};
  JTIMES.forEach(k => { f[k].value = e ? (e[k] || '') : (k === 'coucher_prevu' || k === 'reveil' ? prev[k] || '' : ''); });
  f.commentaire.value = e ? e.commentaire || '' : '';
  f.vacances.checked = !!e && e.vacances === '1';
  f.sans_reveil.checked = !!e && e.sans_reveil === '1';
  f.reveil.disabled = f.sans_reveil.checked;
  setRadio(f, 'cauchemar', e ? e.cauchemar || '' : '');
  setRadio(f, 'panique', e ? e.panique || '' : '');
  SKEYS.forEach(k => { jv[k] = e ? +e[k] || 0 : 0; });
  $('#journal-delete').hidden = !e;
  paintScales();
}

function openJournal(date) {
  loadJournalForm(date || ymd(new Date()));
  $('#journal-dialog').showModal();
}

/** Enregistre (ou complète) la journée : un envoi partiel ne touche que les champs envoyés. */
async function clearDelivered(from, to, kind) {
  const ln = LN();
  if (!ln) return;
  try {
    const r = await ln.getDeliveredNotifications();
    const ids = (r.notifications || [])
      .filter(n => (n.id >= from && n.id <= to) || (kind && n.id >= 3000 && n.id < 3100 && n.extra && n.extra.kind === kind))
      .map(n => ({ id: n.id }));
    if (ids.length) await ln.removeDeliveredNotifications({ notifications: ids });
  } catch (e) { /* pas grave */ }
}

function saveJournalEntry(entry, msg) {
  const i = state.journal.findIndex(x => x.date === entry.date);
  const e = Object.assign({}, i === -1 ? {} : state.journal[i], entry, { maj: nowLocal() });
  if (i === -1) state.journal.push(e); else state.journal[i] = e;
  state.journal.sort((x, y) => y.date.localeCompare(x.date));
  queueWrite('journal_save', { entry });
  saveCache();
  render();
  if (msg) toast(savedMsg(msg));
  if (entry.date === ymd(new Date())) {
    const today = jEntry(entry.date);
    if (eveningComplete(today)) { clearDelivered(2100, 2199, 'journal'); cancelSnoozed('journal'); }
    if (morningComplete(today)) { clearDelivered(2200, 2299, 'morning'); cancelSnoozed('morning'); }
  }
}

function setVacation(from, to, on) {
  const dates = [];
  for (let d = parseDt(from), n = 0; d && parseDt(to) && d <= parseDt(to) && n < 90; d = addDays(d, 1), n++) dates.push(ymd(d));
  let count = 0;
  dates.forEach(date => {
    const i = state.journal.findIndex(x => x.date === date);
    if (!on && i === -1) return;                       // rien à retirer
    const e = Object.assign({}, i === -1 ? { date } : state.journal[i], { vacances: on ? '1' : '', maj: nowLocal() });
    if (i === -1) state.journal.push(e); else state.journal[i] = e;
    queueWrite('journal_save', { entry: { date, vacances: on ? '1' : '' } });
    count++;
  });
  state.journal.sort((x, y) => y.date.localeCompare(x.date));
  saveCache();
  render();
  toast(savedMsg(on ? `🏖️ ${count} jour${count > 1 ? 's' : ''} marqué${count > 1 ? 's' : ''} en vacances` : `Vacances retirées sur ${count} jour${count > 1 ? 's' : ''}`));
}

function openVac() {
  const f = $('#vac-form');
  f.from.value = f.to.value = ymd(new Date());
  $('#vac-dialog').showModal();
}

function submitJournal(ev) {
  ev.preventDefault();
  const f = $('#journal-form');
  const entry = { date: f.date.value, commentaire: f.commentaire.value.trim(), cauchemar: f.cauchemar.value || '', panique: f.panique.value || '', vacances: f.vacances.checked ? '1' : '', sans_reveil: f.sans_reveil.checked ? '1' : '' };
  SKEYS.forEach(k => { entry[k] = jv[k] || ''; });
  JTIMES.forEach(k => { entry[k] = f[k].value || ''; });
  if (entry.sans_reveil) entry.reveil = '';
  if (!entry.date) return;
  if (!jDone(entry) && !JTIMES.some(k => entry[k]) && !entry.cauchemar && !entry.panique && !entry.vacances && !entry.sans_reveil) { toast('⚠️ Rien à enregistrer'); return; }
  $('#journal-dialog').close();
  saveJournalEntry(entry, '🌙 Journée enregistrée');
}

function openMorning() {
  const f = $('#morning-form');
  const date = ymd(new Date());
  const e = jEntry(date) || {};
  const prev = state.journal.find(x => x.date !== date && (x.coucher_prevu || x.reveil)) || {};
  f.coucher_prevu.value = e.coucher_prevu || prev.coucher_prevu || '';
  f.coucher_reel.value = e.coucher_reel || '';
  f.sans_reveil.checked = e.sans_reveil === '1';
  f.reveil.value = f.sans_reveil.checked ? '' : (e.reveil || prev.reveil || '');
  f.reveil.disabled = f.sans_reveil.checked;
  f.eveil.value = e.eveil || (new Date().getHours() < 11 ? nowHM() : '');
  f.sortie_lit.value = e.sortie_lit || '';
  setRadio(f, 'cauchemar', e.cauchemar || '');
  setRadio(f, 'panique', e.panique || '');
  if (!$('#morning-dialog').open) $('#morning-dialog').showModal();
}

function submitMorning(ev) {
  ev.preventDefault();
  const f = $('#morning-form');
  const none = f.sans_reveil.checked;
  $('#morning-dialog').close();
  saveJournalEntry({
    date: ymd(new Date()),
    coucher_prevu: f.coucher_prevu.value || '', coucher_reel: f.coucher_reel.value || '',
    reveil: none ? '' : f.reveil.value || '', sans_reveil: none ? '1' : '',
    eveil: f.eveil.value || '', sortie_lit: f.sortie_lit.value || '',
    cauchemar: f.cauchemar.value || '', panique: f.panique.value || '',
  }, '☀️ Check-up enregistré');
}

function deleteJournal() {
  const date = $('#journal-form').date.value;
  if (!jEntry(date) || !confirm('Supprimer cette journée du journal ?')) return;
  state.journal = state.journal.filter(x => x.date !== date);
  queueWrite('journal_delete', { date });
  saveCache();
  $('#journal-dialog').close();
  render();
}

// ---------- e-mails préenregistrés ----------
const MAIL_EXAMPLES = [
  { nom: '🔥 À traiter vite', to: 'moi', sujet: '🔥 À traiter vite : {titre}', corps: '{titre}\n\n{contenu}\n\n📁 {dossier}\nÀ traiter rapidement.' },
  { nom: '📌 À garder', to: 'moi', sujet: '📌 À garder : {titre}', corps: '{titre}\n\n{contenu}\n\n📁 {dossier}' },
  { nom: '💡 Idée', to: 'moi', sujet: '💡 Idée : {titre}', corps: '{titre}\n\n{contenu}' },
];
let mailItem = null;
/** Libellé court d'une note : pour une note du jour au titre générique, le début du contenu. */
function noteLabel(it, max = 40) {
  const c = String(it.contenu || '').trim();
  return it.liste === 'jour' && c && it.titre === dailyTitle() ? plainChecklist(c.split('\n')[0]).slice(0, max) : it.titre;
}

const fillVars = (tpl, it) => String(tpl).replace(/\{(titre|contenu|dossier|date)\}/g, (_, k) => ({
  titre: noteLabel(it, 80), contenu: plainChecklist(it.contenu), dossier: it.gros_titre,
  date: it.echeance ? fmtDt(parseDt(it.echeance), false) : '',
}[k] || ''));

function openMail(it) {
  mailItem = it;
  $('#mail-target').textContent = `Note : « ${it.titre} »`;
  const list = $('#mail-list');
  list.innerHTML = state.mails.length
    ? state.mails.map(m => `<button class="btn mail-pick" data-mid="${esc(m.id)}"><span>${esc(m.nom)}${m.photo !== '0' && it.has_image ? ' 📎' : ''}</span><small class="muted">→ ${esc(m.to || 'moi')}</small></button>`).join('')
    : '<p class="muted">Aucun modèle pour l\'instant. Ouvre « Mes modèles » pour en créer, ou ajoute les exemples.</p>';
  $('#mail-dialog').showModal();
}

function sendMail(m, it) {
  const data = {
    to: m.to || 'moi',
    subject: fillVars(m.sujet || '[À traiter] {titre}', it),
    body: fillVars(m.corps || '{titre}\n\n{contenu}\n\nDossier : {dossier}', it),
  };
  if (m.photo !== '0' && it.has_image) {
    if (state.images[it.id]) data.image_b64 = state.images[it.id];
    else if (!String(it.id).startsWith('tmp-')) data.itemId = it.id;
  }
  queueWrite('mail_send', data);
  $('#mail-dialog').close();
  toast(navigator.onLine === false ? savedMsg('') : '✉️ Envoi en cours…');
}

function renderTplList() {
  $('#tpl-list').innerHTML = state.mails.length ? state.mails.map(m => `<div class="tpl-row">
      <div class="grow"><b>${esc(m.nom)}</b><small>→ ${esc(m.to || 'moi')} · ${esc(m.sujet)}</small></div>
      <button type="button" class="btn sm" data-tedit="${esc(m.id)}">✏️</button>
      <button type="button" class="btn sm" data-tdel="${esc(m.id)}">🗑️</button></div>`).join('')
    : '<p class="muted">Aucun modèle.</p>';
}

function resetTplForm(m) {
  const f = $('#mailtpl-form');
  f.tid.value = m ? m.id : '';
  f.nom.value = m ? m.nom : '';
  f.to.value = m ? m.to || 'moi' : 'moi';
  f.sujet.value = m ? m.sujet : '';
  f.corps.value = m ? m.corps : '';
  f.photo.checked = m ? m.photo !== '0' : true;
  $('#tpl-title').textContent = m ? 'Modifier le modèle' : 'Nouveau modèle';
}

function saveTpl(m) {
  const mail = Object.assign({}, m);
  if (!mail.id) mail.id = 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
  const i = state.mails.findIndex(x => x.id === mail.id);
  if (i === -1) state.mails.push(mail); else state.mails[i] = mail;
  queueWrite('mail_save', { mail });
  saveCache();
}

function openTpl() {
  resetTplForm(null);
  renderTplList();
  if (!$('#mailtpl-dialog').open) $('#mailtpl-dialog').showModal();
}

function fillHours(sel, from, to, cur) {
  sel.innerHTML = Array.from({ length: to - from + 1 }, (_, i) => from + i).map(h => `<option value="${h}">${pad(h)}h</option>`).join('');
  sel.value = String(cur);
}

function initServerMods() {
  const m = state.serverMods;
  $('#srv-info').textContent = m ? 'Réglages enregistrés dans Apps Script (déclencheurs automatiques).' : 'Mets à jour Apps Script (version 7) pour activer ces options.';
  ['#srv-dm', '#srv-dm-h', '#srv-de', '#srv-de-h', '#srv-bk', '#srv-bk-f', '#srv-bk-fmt', '#btn-backup', '#btn-recap'].forEach(s => { $(s).disabled = !m; });
  const c = m || { digestMorning: { on: false, hour: 7 }, digestEvening: { on: false, hour: 20 }, backup: { on: false, freq: 'weekly', format: 'sheet' } };
  fillHours($('#srv-dm-h'), 5, 11, c.digestMorning.hour);
  fillHours($('#srv-de-h'), 17, 23, c.digestEvening.hour);
  $('#srv-dm').checked = c.digestMorning.on;
  $('#srv-de').checked = c.digestEvening.on;
  $('#srv-bk').checked = c.backup.on;
  $('#srv-bk-f').value = c.backup.freq || 'weekly';
  $('#srv-bk-fmt').value = c.backup.format || 'sheet';
}

async function saveServerMods() {
  const config = {
    digestMorning: { on: $('#srv-dm').checked, hour: +$('#srv-dm-h').value },
    digestEvening: { on: $('#srv-de').checked, hour: +$('#srv-de-h').value },
    backup: { on: $('#srv-bk').checked, freq: $('#srv-bk-f').value, format: $('#srv-bk-fmt').value },
  };
  try {
    const res = await api('modules_save', { config });
    state.serverMods = res.modules;
    saveCache();
    toast('✅ Réglages Apps Script enregistrés');
  } catch (e) {
    toast('⚠️ ' + (e.network ? 'Il faut une connexion pour changer ces réglages' : e.message + ' (si on te demande une autorisation, exécute installerRappels dans l\'éditeur Apps Script)'));
    initServerMods();
  }
}

function initUi() {
  const u = uiCfg();
  $$('[data-mod]').forEach(c => { c.checked = modOn(c.dataset.mod); });
  $('#app-ver').textContent = `Version de l'app : ${APP_BUILD} · Apps Script : ${state.serverVersion === null ? '?' : state.serverVersion} (attendue : ${SERVER_VERSION})`;
  initServerMods();
  $('#ui-start').value = u.start;
  $('#ui-hours').value = u.hours;
  $('#ui-eve').value = u.eve;
  $('#ui-am').value = u.am;
  $('#ui-noon').value = u.noon;
  $('#ui-img').checked = u.autoImg;
  $('#ui-dfolder').value = u.dailyFolder;
  $('#ui-dtitle').value = u.dailyTitle;
  $$('[data-pp]').forEach(c => { c.checked = u.pp.includes(c.dataset.pp); });
}

function saveUi() {
  store.set(KEY.ui, Object.assign({}, store.get(KEY.ui, {}), {
    ppv: 2,
    am: $('#ui-am').value || '08:00',
    noon: $('#ui-noon').value || '13:00',
    start: $('#ui-start').value,
    hours: Math.min(72, Math.max(1, parseInt($('#ui-hours').value, 10) || 4)),
    eve: $('#ui-eve').value || '20:00',
    autoImg: $('#ui-img').checked,
    dailyFolder: $('#ui-dfolder').value.trim(),
    dailyTitle: $('#ui-dtitle').value.trim(),
    pp: $$('[data-pp]').filter(c => c.checked).map(c => c.dataset.pp),
    mods: Object.fromEntries($$('[data-mod]').map(c => [c.dataset.mod, c.checked])),
  }));
  scheduleNotifSync();
  render();
}

function bindJournalMail() {
  ['#ui-start', '#ui-hours', '#ui-eve', '#ui-am', '#ui-noon', '#ui-img', '#ui-dfolder', '#ui-dtitle'].forEach(s => $(s).addEventListener('change', saveUi));
  $$('[data-pp]').forEach(c => c.addEventListener('change', saveUi));
  $$('[data-mod]').forEach(c => c.addEventListener('change', saveUi));
  ['#srv-dm', '#srv-dm-h', '#srv-de', '#srv-de-h', '#srv-bk', '#srv-bk-f', '#srv-bk-fmt'].forEach(s => $(s).addEventListener('change', saveServerMods));
  $('#btn-backup').addEventListener('click', async () => {
    toast('💾 Sauvegarde en cours…');
    try {
      const r = await api('backup_now');
      toast(`💾 Fait : « ${r.name} » (${r.kept}/4 copies dans le dossier Drive « YouNote sauvegardes »)`);
    } catch (e) {
      toast('⚠️ ' + e.message + ' (première fois : exécute testerSauvegarde dans l\'éditeur Apps Script pour autoriser Drive)');
    }
  });
  $('#btn-recap').addEventListener('click', async () => {
    try {
      const r = await api('recap_send', { kind: new Date().getHours() < 14 ? 'matin' : 'soir' });
      toast(`📬 Récap envoyé à ${r.sent}`);
    } catch (e) { toast('⚠️ ' + e.message); }
  });
  $('#main').addEventListener('click', ev => {
    const g = ev.target.closest('[data-go]');
    const b = g && $(`#tabs [data-tab="${g.dataset.go}"]`);
    if (b && !b.hidden) b.click();
  });
  // échelles d'émojis
  $$('#journal-form .scale').forEach(box => {
    const key = box.dataset.key;
    $('.scale-row', box).innerHTML = SCALES[key].emo.map((e, i) => `<button type="button" data-v="${i + 1}" aria-label="${SCALES[key].txt[i]}">${e}</button>`).join('');
    $('.scale-row', box).addEventListener('click', ev => {
      const b = ev.target.closest('button');
      if (!b) return;
      const v = +b.dataset.v;
      jv[key] = jv[key] === v ? 0 : v;
      paintScales();
    });
  });
  $('#journal-form').addEventListener('submit', submitJournal);
  $('#morning-form').addEventListener('submit', submitMorning);
  ['#journal-form', '#morning-form'].forEach(sel => {
    const f = $(sel);
    f.sans_reveil.addEventListener('change', () => {
      f.reveil.disabled = f.sans_reveil.checked;
      if (f.sans_reveil.checked) f.reveil.value = '';
    });
  });
  $('#vac-form').addEventListener('submit', ev => {
    ev.preventDefault();
    const f = $('#vac-form');
    if (f.to.value < f.from.value) { toast('⚠️ La date de fin est avant le début'); return; }
    $('#vac-dialog').close();
    setVacation(f.from.value, f.to.value, true);
  });
  $('#vac-remove').addEventListener('click', () => {
    const f = $('#vac-form');
    if (!f.from.value || !f.to.value) return;
    $('#vac-dialog').close();
    setVacation(f.from.value, f.to.value, false);
  });
  $('#vac-cancel').addEventListener('click', () => $('#vac-dialog').close());
  $('#morning-cancel').addEventListener('click', () => $('#morning-dialog').close());
  document.addEventListener('click', ev => {
    const b = ev.target.closest('[data-now]');
    if (b && b.form) b.form[b.dataset.now].value = nowHM();
  });
  $('#journal-form').date.addEventListener('change', ev => ev.target.value && loadJournalForm(ev.target.value));
  $('#journal-cancel').addEventListener('click', () => $('#journal-dialog').close());
  $('#journal-delete').addEventListener('click', deleteJournal);
  $('#main').addEventListener('click', ev => {
    const el = ev.target.closest('[data-jopen]');
    if (el) openJournal(el.dataset.jopen);
    if (ev.target.closest('[data-mopen]')) openMorning();
    if (ev.target.closest('[data-vac]')) openVac();
    const vf = ev.target.closest('[data-vfilter]');
    if (vf) setVacFilter(vf.dataset.vfilter);
  });

  // e-mails
  $('#mail-list').addEventListener('click', ev => {
    const b = ev.target.closest('[data-mid]');
    const m = b && state.mails.find(x => x.id === b.dataset.mid);
    if (m && mailItem) sendMail(m, mailItem);
  });
  $('#mail-close').addEventListener('click', () => $('#mail-dialog').close());
  $('#mail-manage').addEventListener('click', () => { $('#mail-dialog').close(); openTpl(); });
  $('#btn-mailtest').addEventListener('click', () => {
    queueWrite('mail_send', { to: 'moi', subject: '✅ Test YouNote', body: 'Si tu lis ceci, les e-mails de l\'app fonctionnent.' });
    $('#settings-dialog').close();
    toast(navigator.onLine === false ? savedMsg('') : '📨 Envoi du test…');
  });
  $('#btn-mailtpl').addEventListener('click', () => { $('#settings-dialog').close(); openTpl(); });
  $('#tpl-close').addEventListener('click', () => $('#mailtpl-dialog').close());
  $('#tpl-examples').addEventListener('click', () => {
    MAIL_EXAMPLES.filter(x => !state.mails.some(m => m.nom === x.nom)).forEach(saveTpl);
    renderTplList();
    toast('✉️ Modèles d\'exemple ajoutés');
  });
  $('#tpl-list').addEventListener('click', ev => {
    const ed = ev.target.closest('[data-tedit]');
    const de = ev.target.closest('[data-tdel]');
    if (ed) resetTplForm(state.mails.find(x => x.id === ed.dataset.tedit));
    if (de && confirm('Supprimer ce modèle ?')) {
      state.mails = state.mails.filter(x => x.id !== de.dataset.tdel);
      queueWrite('mail_delete', { id: de.dataset.tdel });
      saveCache();
      renderTplList();
    }
  });
  $('#mailtpl-form').addEventListener('submit', ev => {
    ev.preventDefault();
    const f = $('#mailtpl-form');
    saveTpl({ id: f.tid.value || undefined, nom: f.nom.value.trim(), to: f.to.value.trim() || 'moi', sujet: f.sujet.value, corps: f.corps.value, photo: f.photo.checked ? '1' : '0' });
    resetTplForm(null);
    renderTplList();
    toast(savedMsg('✅ Modèle enregistré'));
  });
}

// ---------- revue guidée de la semaine ----------
const RV = { steps: [], si: 0, ii: 0, stats: {} };
const RV_ACTIONS = {
  overdue: [['done', '✓ Fait'], ['d1', '⏩ Demain'], ['mon', 'Lundi'], ['long', '📋 Long terme'], ['del', '🗑️']],
  daynotes: [['d1', '📅 Demain'], ['mon', 'Lundi'], ['long', '📋 Long terme'], ['keep', '📝 Garder'], ['done', '✓ Fait'], ['del', '🗑️']],
  long: [['d1', '📅 Demain'], ['mon', 'Lundi'], ['d7', '+7 jours'], ['done', '✓ Fait'], ['del', '🗑️']],
};

function rvBuild() {
  const today = startOfDay(new Date());
  const steps = [];
  const overdue = activeTasks(state.items).filter(x => x.dt < today).map(x => x.it.id);
  const dn = modOn('daynotes') ? dayNotes(state.items).map(it => it.id) : [];
  const lt = modOn('long') ? longItems(state.items).map(it => it.id) : [];
  if (overdue.length) steps.push({ key: 'overdue', title: '⚠️ En retard', ids: overdue });
  if (dn.length) steps.push({ key: 'daynotes', title: '🗒️ Notes du jour à trier', ids: dn });
  if (lt.length) steps.push({ key: 'long', title: '📋 Liste long terme', ids: lt });
  return steps;
}

function openReview() {
  RV.steps = rvBuild();
  RV.si = 0; RV.ii = 0; RV.stats = {};
  if (!$('#review-dialog').open) $('#review-dialog').showModal();
  rvRender();
}

function rvCurrent() {
  while (RV.si < RV.steps.length) {
    const st = RV.steps[RV.si];
    while (RV.ii < st.ids.length && !state.items.some(x => String(x.id) === String(st.ids[RV.ii]) && x.status === 'En cours')) RV.ii++;
    if (RV.ii < st.ids.length) return state.items.find(x => String(x.id) === String(st.ids[RV.ii]));
    RV.si++; RV.ii = 0;
  }
  return null;
}

function rvRender() {
  const it = rvCurrent();
  if (!it) return rvFinish();
  const st = RV.steps[RV.si];
  const dt = it.echeance ? parseDt(it.echeance) : null;
  $('#rv-step').textContent = `${st.title}`;
  $('#rv-prog').textContent = `étape ${RV.si + 1}/${RV.steps.length} · ${RV.ii + 1}/${st.ids.length}`;
  const rel = relances(it);
  $('#rv-body').innerHTML = `<div class="rv-card">
    <div class="muted small">📁 ${esc(it.gros_titre)}${dt ? ` · 📅 ${esc(fmtDt(dt, it.google_type === DAY_TYPE))}` : ''}${rel ? ` · ⚠️ ${rel} report${rel > 1 ? 's' : ''}` : ''}</div>
    <h3>${esc(it.titre)}${chkBadge(it)}</h3>
    ${it.contenu ? `<p class="card-body">${esc(plainChecklist(it.contenu))}</p>` : ''}
  </div>`;
  $('#rv-actions').innerHTML = RV_ACTIONS[st.key].map(([k, label]) => `<button type="button" class="btn" data-rv="${k}">${label}</button>`).join('');
  $('#rv-actions').hidden = false;
  $('#rv-skip').hidden = false;
  $('#rv-close').textContent = 'Quitter';
}

function rvPlan(id, kind) {
  const u = uiCfg();
  const today = startOfDay(new Date());
  const day = kind === 'd1' ? addDays(today, 1) : kind === 'd7' ? addDays(today, 7) : addDays(today, ((1 - today.getDay() + 7) % 7) || 7);
  const d = atTime(day, u.am);
  patchItem(id, { echeance: `${ymd(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}:00`, liste: '' }, '', false);
}

function rvAct(act) {
  const it = rvCurrent();
  if (!it) return;
  const dated = it.type === 'Task' && it.echeance;
  let key;
  switch (act) {
    case 'done': complete(it.id); key = 'faites'; break;
    case 'd1': case 'mon': case 'd7':
      if (dated && act !== 'd7') postpone(it.id, act); else rvPlan(it.id, act);
      key = 'planifiées';
      break;
    case 'long': if (dated) toList(it.id); else moveTo(it.id, 'long', ''); key = 'en long terme'; break;
    case 'keep': moveTo(it.id, '', ''); key = 'gardées en notes'; break;
    case 'del':
      if (!confirm(`Supprimer définitivement « ${it.titre} » ?`)) return;
      removeItem(it, false);
      key = 'supprimées';
      break;
    default: return;
  }
  RV.stats[key] = (RV.stats[key] || 0) + 1;
  RV.ii++;
  rvRender();
}

function rvFinish() {
  const s = RV.stats;
  const total = Object.keys(s).reduce((n, k) => n + s[k], 0);
  $('#rv-step').textContent = '🎉 Revue terminée';
  $('#rv-prog').textContent = '';
  $('#rv-body').innerHTML = total
    ? `<div class="rv-card"><p style="margin:0">${Object.keys(s).map(k => `<b>${s[k]}</b> ${k}`).join(' · ')}</p></div>`
    : '<div class="rv-card"><p style="margin:0">Rien à revoir : tout est à jour. 👌</p></div>';
  $('#rv-actions').hidden = true;
  $('#rv-skip').hidden = true;
  $('#rv-close').textContent = 'Terminer';
  store.set(KEY.ui, Object.assign({}, store.get(KEY.ui, {}), { reviewDone: ymd(new Date()) }));
  render();
}

function lastReviewText() {
  const d = uiCfg().reviewDone;
  if (!d) return "pas encore de revue faite";
  const n = Math.round((startOfDay(new Date()) - startOfDay(parseDt(d))) / 86400000);
  return n <= 0 ? "dernière revue : aujourd'hui" : `dernière revue : il y a ${n} jour${n > 1 ? 's' : ''}`;
}

const reviewBar = () => modOn('weekly')
  ? `<div class="rv-bar"><button class="btn sm" data-review="1">🧭 Revue guidée de la semaine</button><span class="muted small">${lastReviewText()}</span></div>` : '';

function bindReview() {
  $('#rv-actions').addEventListener('click', ev => {
    const b = ev.target.closest('[data-rv]');
    if (b) rvAct(b.dataset.rv);
  });
  $('#rv-skip').addEventListener('click', () => { RV.ii++; rvRender(); });
  $('#rv-close').addEventListener('click', () => $('#review-dialog').close());
  $('#main').addEventListener('click', ev => { if (ev.target.closest('[data-review]')) openReview(); });
  $('#btn-review-now').addEventListener('click', () => { $('#settings-dialog').close(); openReview(); });
}

// ---------- recevoir un partage (menu « Partager » d'Android) ----------
let pendingShared = null;

async function sharedImageB64(uri) {
  const C = window.Capacitor;
  const res = await fetch(C && C.convertFileSrc ? C.convertFileSrc(uri) : uri);
  if (!res.ok) throw new Error('image introuvable');
  return compressImage(await res.blob());
}

function addSharedNote(contenu, imageB64) {
  const first = String(contenu).split('\n')[0].slice(0, 120);
  const payload = { gros_titre: dailyFolder(), titre: dailyTitle() || first || 'Partagé', contenu, echeance: '', google_type: HOUR_TYPE, liste: 'jour' };
  if (imageB64) payload.image_b64 = imageB64;
  const local = Object.assign({ id: 'tmp-' + Date.now() + Math.random().toString(36).slice(2, 6), status: 'En cours', compteur_relance: '0', date_archive: '', cal_event_id: '', has_image: !!imageB64, type: 'Note', cree_le: nowLocal() }, payload);
  delete local.image_b64;
  upsertLocal(local);
  if (imageB64) state.images[local.id] = imageB64;
  queueWrite('save', { item: payload }, local.id);
  saveCache();
  if (modOn('daynotes')) switchTab('daynotes'); else render();
  toast(savedMsg('📥 Ajouté aux notes du jour'));
}

async function handleShared(item) {
  if (!item) return;
  if (!state.cfg) { pendingShared = item; return; }     // pas connecté : on garde, puis on importe après la connexion
  if (!modOn('share')) return;
  const parts = [item.subject, item.text].map(s => String(s || '').trim()).filter(Boolean);
  const text = parts.filter((s, i) => parts.indexOf(s) === i).join('\n');
  let img = '';
  if (item.uri && /^image\//.test(item.type || '')) {
    try { img = await sharedImageB64(item.uri); } catch (e) { toast('⚠️ Photo non importée : ' + e.message); }
  }
  if (!text && !img) return;
  addSharedNote(text || '(photo partagée)', img);
}

function bindShare() {
  const C = window.Capacitor;
  const SR = C && C.isNativePlatform && C.isNativePlatform() && C.Plugins && C.Plugins.ShareReceiver;
  if (SR) {
    SR.addListener('shared', item => handleShared(item));
    SR.getShared().then(r => { if (r && r.shared) handleShared(r.item); }).catch(() => {});
  }
  // PWA installée (Chrome) : le partage arrive dans l'adresse (?share_text=…)
  const q = new URLSearchParams(location.search);
  if (q.has('share_title') || q.has('share_text') || q.has('share_url')) {
    const url = q.get('share_url') || '';
    const text = q.get('share_text') || '';
    const item = { type: 'text/plain', subject: q.get('share_title') || '', text: [text, text.includes(url) ? '' : url].filter(Boolean).join('\n') };
    try { history.replaceState(null, '', location.pathname); } catch (e) { /* pas grave */ }
    setTimeout(() => handleShared(item), 400);
  }
}

// ---------- raccourcis clavier (PC) et liens profonds (widget / raccourcis Android) ----------
function switchTab(t) {
  state.tab = t;
  store.set(KEY.tab, t);
  render();
}

function quickNoteFocus() {
  if (modOn('daynotes')) {
    switchTab('daynotes');
    setTimeout(() => $('#quick-text').focus(), 150);
  } else {
    openForm(null, { liste: 'jour', gros_titre: dailyFolder() });
  }
}

function bindKeys() {
  document.addEventListener('keydown', ev => {
    if (!state.cfg || !modOn('keys') || ev.ctrlKey || ev.metaKey || ev.altKey) return;
    if (ev.target.closest && ev.target.closest('input, textarea, select, [contenteditable]')) return;
    if (document.querySelector('dialog[open]')) return;
    const k = ev.key.toLowerCase();
    if (k === 'n') { ev.preventDefault(); $('#fab').click(); }
    else if (k === 'q') { ev.preventDefault(); quickNoteFocus(); }
    else if (k === '/') { ev.preventDefault(); $('#search').focus(); }
    else if (k === 'j' && modOn('journal')) { ev.preventDefault(); switchTab('journal'); openJournal(); }
    else if (k === 'r') { ev.preventDefault(); refresh(); }
    else if (k === 'v' && modOn('weekly')) { ev.preventDefault(); openReview(); }
    else if (k === '?') toast('⌨️ N nouvelle · Q note rapide · / chercher · J journal · V revue · R actualiser · 1-9 onglets', undefined);
    else if (/^[1-9]$/.test(k)) {
      const b = $$('#tabs button').filter(x => !x.hidden)[+k - 1];
      if (b) b.click();
    }
  });
}

function handleDeepLink(url) {
  if (!url || !state.cfg) return;
  const what = String(url).replace(/^[a-z]+:\/\//i, '').split(/[?#/]/)[0];
  if (what === 'note') quickNoteFocus();
  else if (what === 'journal' && modOn('journal')) { switchTab('journal'); openJournal(); }
  else if (what === 'morning' && modOn('journal')) { switchTab('journal'); openMorning(); }
  else if (what === 'review' && modOn('weekly')) openReview();
}

function bindDeepLinks() {
  const C = window.Capacitor;
  const App = C && C.isNativePlatform && C.isNativePlatform() && C.Plugins && C.Plugins.App;
  if (!App) return;
  App.addListener('appUrlOpen', ev => handleDeepLink(ev && ev.url));
  App.getLaunchUrl().then(r => { if (r && r.url) setTimeout(() => handleDeepLink(r.url), 500); }).catch(() => {});
}

// ---------- événements ----------
function bind() {
  $('#login-form').addEventListener('submit', onLogin);

  $('#tabs').addEventListener('click', e => {
    const b = e.target.closest('button[data-tab]');
    if (!b) return;
    state.tab = b.dataset.tab;
    store.set(KEY.tab, state.tab);
    render();
    window.scrollTo(0, 0);
  });

  let searchTimer;
  $('#search').addEventListener('input', e => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => { state.search = e.target.value; render(); }, 120);
  });

  $('#main').addEventListener('click', e => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const card = b.closest('.card');
    const id = card.dataset.id;
    const it = state.items.find(x => String(x.id) === id);
    if (!it) return;
    if (String(b.dataset.act).indexOf('pp:') === 0) { postpone(id, b.dataset.act.slice(3)); return; }
    switch (b.dataset.act) {
      case 'done': complete(id); break;
      case 'restore': restore(id); break;
      case 'r1': reschedule(id, 1); break;
      case 'r7': reschedule(id, 7); break;
      case 'r30': reschedule(id, 30); break;
      case 'rh': postpone(id, 'h'); break;
      case 'reve': postpone(id, 'eve'); break;
      case 'rj1': postpone(id, 'j1'); break;
      case 'tolist': case 'long': toList(id); break;
      case 'keep': moveTo(id, '', it.liste === 'long' ? '📝 Remis dans les notes' : '📝 Gardé dans les notes'); break;
      case 'del': removeItem(it, true); break;
      case 'mail': openMail(it); break;
      case 'pin': {
        const on = it.epingle ? '' : '1';
        optimistic(id, x => { x.epingle = on; }, 'pin', { pinned: !!on }, { text: on ? '⭐ Épinglé' : 'Désépinglé', undo: () => optimistic(id, x => { x.epingle = on ? '' : '1'; }, 'pin', { pinned: !on }) });
        break;
      }
      case 'p1': planIn(id, 1); break;
      case 'p7': planIn(id, 7); break;
      case 'img': loadImage(id); break;
      case 'edit': openForm(it); break;
    }
  });

  $('#main').addEventListener('toggle', e => {
    const d = e.target;
    if (!(d instanceof HTMLDetailsElement) || !d.dataset.key || state.search.trim()) return;
    if (d.open) state.open[d.dataset.key] = 1; else delete state.open[d.dataset.key];
    store.set(KEY.open, state.open);
  }, true);

  $('#fab').addEventListener('click', () => {
    if (state.tab === 'journal') { openJournal(); return; }
    const preset = state.tab === 'long' ? { liste: 'long' } : state.tab === 'daynotes' ? { liste: 'jour', gros_titre: dailyFolder() } : {};
    openForm(null, preset);
  });
  $('#quick-form').addEventListener('submit', ev => {
    ev.preventDefault();
    const inp = $('#quick-text');
    addQuickNote(inp.value);
    inp.value = '';
    inp.focus();
  });
  $('#btn-refresh').addEventListener('click', () => refresh());

  const f = $('#item-form');
  f.addEventListener('submit', submitForm);
  f.addEventListener('input', saveDraft);
  f.liste.addEventListener('change', () => {          // « Note du jour » choisie à la main : mêmes automatismes
    if (state.editing || f.liste.value !== 'jour') return;
    if (!f.gros_titre.value) f.gros_titre.value = dailyFolder();
    if (!f.titre.value) f.titre.value = dailyTitle();
    fillDatalists(f.gros_titre.value);
    f.contenu.focus();
  });
  f.date.addEventListener('input', updateDateClear);
  $('#date-clear').addEventListener('click', () => { f.date.value = ''; updateDateClear(); saveDraft(); });
  f.gros_titre.addEventListener('change', () => fillDatalists(f.gros_titre.value.trim()));
  $('#btn-cancel').addEventListener('click', () => $('#form-dialog').close());
  $('#btn-delete').addEventListener('click', deleteItem);
  f.photo.addEventListener('change', async () => {
    const file = f.photo.files[0];
    if (!file) return;
    $('#photo-state').textContent = 'Compression…';
    try { state.newImage = await compressImage(file); } catch (e) { toast('⚠️ ' + e.message); }
    f.photo.value = '';
    updatePhotoState();
  });
  $('#photo-remove').addEventListener('click', () => { state.newImage = ''; updatePhotoState(); });

  $('#btn-settings').addEventListener('click', () => {
    $('#set-api').textContent = state.cfg ? state.cfg.api : '';
    initNotifUi();
    initUi();
    $('#settings-dialog').showModal();
  });
  $('#btn-close-settings').addEventListener('click', () => $('#settings-dialog').close());
  $('#btn-logout').addEventListener('click', () => {
    const n = OUTBOX.get().length;
    if (n && !confirm(`${n} modification${n > 1 ? 's' : ''} pas encore envoyée${n > 1 ? 's' : ''} seront perdues. Se déconnecter quand même ?`)) return;
    logout();
  });
  $('#btn-copylink').addEventListener('click', async () => {
    const link = location.origin + location.pathname + '#api=' + encodeURIComponent(state.cfg.api);
    try { await navigator.clipboard.writeText(link); toast('🔗 Lien copié : ouvre-le sur ton autre appareil'); }
    catch (e) { prompt('Copie ce lien :', link); }
  });
  $('#btn-update').addEventListener('click', async () => {
    try {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map(r => r.unregister()));
      const keys = await caches.keys();
      await Promise.all(keys.map(k => caches.delete(k)));
    } catch (e) { /* rien */ }
    location.reload();
  });

  // Rafraîchit quand on revient sur l'app (si la dernière mise à jour date de plus de 20 s)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && state.cfg) {
      flushOutbox();
      if (Date.now() - state.lastRefresh > 20000) refresh(true);
    }
  });
  window.addEventListener('online', () => state.cfg && refresh(true));
  // Le passage à minuit change les onglets Jour / Semaine
  setInterval(() => state.cfg && render(), 60000);
  setInterval(() => state.cfg && OUTBOX.get().length && flushOutbox(), 20000);
  $('#sync').addEventListener('click', () => { if (OUTBOX.get().length) refresh(); });
}

// ---------- démarrage ----------
bind();
bindJournalMail();
bindNotifs();
bindKeys();
bindDeepLinks();
bindReorder();
bindShare();
bindChecklist();
bindReview();
// Sur grand écran (bureau), l'app s'ouvre sur « Notes du jour ». Une notification (APK) choisit elle-même son onglet.
{
  const u = uiCfg();
  const start = u.start === 'auto' ? (matchMedia('(min-width: 900px)').matches ? 'daynotes' : 'last') : u.start;
  if (start !== 'last') { state.tab = start; store.set(KEY.tab, start); }
}
if (state.cfg) showApp(); else showLogin();

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
