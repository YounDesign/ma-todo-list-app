/* YounDesign PKM — application (PWA)
 * Données : ton Google Sheet, via l'API Apps Script.
 * Affichage instantané depuis le cache local, puis mise à jour en arrière-plan.
 */
'use strict';

const DAY_TYPE = 'Tâche (Journée)';
const HOUR_TYPE = 'Événement (Heure)';
const KEY = { cfg: 'yd_cfg', cache: 'yd_cache', tab: 'yd_tab', open: 'yd_open', draft: 'yd_draft' };
const MAX_IMG = 45000;

// ---------- stockage local (protégé : peut échouer en navigation privée) ----------
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* plein ou bloqué */ } },
  del(k) { try { localStorage.removeItem(k); } catch (e) { /* rien */ } },
};

const state = {
  cfg: store.get(KEY.cfg, null),
  items: [],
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
  try {
    res = await fetch(state.cfg.api, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' }, // évite la requête CORS préalable
      body: JSON.stringify(Object.assign({ action, password: state.cfg.pwd }, data)),
      redirect: 'follow',
    });
  } catch (e) {
    throw new Error('Pas de connexion');
  }
  let json;
  try { json = await res.json(); } catch (e) { throw new Error("Réponse inattendue de l'API (vérifie l'adresse et le déploiement)"); }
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
function filtered() {
  const q = state.search.trim().toLowerCase();
  if (!q) return state.items;
  return state.items.filter(it => [it.titre, it.contenu, it.gros_titre].some(v => String(v || '').toLowerCase().includes(q)));
}
function activeTasks(list) {
  return list
    .filter(it => it.status === 'En cours' && it.type === 'Task' && parseDt(it.echeance))
    .map(it => ({ it, dt: parseDt(it.echeance) }))
    .sort((a, b) => a.dt - b.dt);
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
  <article class="${cls}" style="--cat:${color}" data-id="${esc(it.id)}">
    <div class="card-head">
      <span class="card-cat">${emoji} ${esc(it.gros_titre)}</span>
      ${n > 0 ? `<span class="card-relances">⚠️ ${n} report${n > 1 ? 's' : ''}</span>` : ''}
    </div>
    <h3>${dt ? (dayOnly ? '📌' : '⏰') : '📝'} ${esc(it.titre)}</h3>
    ${it.contenu ? `<p class="card-body">${esc(it.contenu)}</p>` : ''}
    ${procra && active ? '<div class="card-procra">🚨 STOP PROCRASTINATION ! 🚨</div>' : ''}
    ${dt ? `<div class="card-date">📅 ${fmtDt(dt, dayOnly)}</div>` : ''}
    ${it.status === 'Terminé' && it.date_archive ? `<div class="card-date">✔ Terminé le ${esc(it.date_archive.split('-').reverse().join('/'))}</div>` : ''}
    ${img ? `<div class="card-img"><img src="data:image/jpeg;base64,${img}" alt="Photo"></div>` : ''}
    <div class="card-actions">
      ${active
        ? `<button class="check" data-act="done">Fait</button>
           ${dt ? `<button class="btn sm" data-act="r1">⏩ Demain 08h</button>
                   <button class="btn sm" data-act="r7">+7j</button>
                   <button class="btn sm" data-act="r30">+30j</button>` : ''}`
        : '<button class="btn sm" data-act="restore">🔄 Restaurer</button>'}
      <span class="spacer"></span>
      ${it.has_image && !img ? '<button class="btn sm" data-act="img" title="Voir la photo">📷</button>' : ''}
      <button class="btn sm" data-act="edit" title="Modifier">✏️</button>
    </div>
  </article>`;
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
  $$('#tabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === state.tab));
  const list = filtered();
  const now = new Date();
  const today = startOfDay(now);
  const tomorrow = addDays(today, 1);
  const tasks = activeTasks(list);

  const overdue = tasks.filter(x => x.dt < today).map(x => x.it);
  const todays = tasks.filter(x => x.dt >= today && x.dt < tomorrow).map(x => x.it);
  $('#tabs [data-tab=jour] .count').textContent = (overdue.length + todays.length) || '';

  let html = '';
  switch (state.tab) {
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
      const notes = list.filter(it => it.status === 'En cours' && it.type === 'Note');
      html = notes.length ? cards(notes) : empty('📝', 'Aucune note.');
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
  renderSync();
}

function renderThemes(list) {
  const active = list.filter(it => it.status === 'En cours');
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
  store.set(KEY.cache, { items: state.items, syncedAt: state.syncedAt });
}

async function refresh(silent) {
  if (state.loading) return;
  state.loading = true;
  renderSync();
  if (!state.items.length) render();
  try {
    const res = await api('list');
    state.items = res.items;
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

/** Applique un changement tout de suite à l'écran, puis l'envoie au serveur. */
async function optimistic(id, change, action, data, undoMsg) {
  const i = state.items.findIndex(x => String(x.id) === String(id));
  if (i === -1) return;
  const before = Object.assign({}, state.items[i]);
  change(state.items[i]);
  render();
  if (undoMsg) toast(undoMsg.text, undoMsg.undo);
  try {
    const res = await api(action, Object.assign({ id }, data));
    if (res.item) upsertLocal(res.item);
    saveCache();
  } catch (e) {
    const j = state.items.findIndex(x => String(x.id) === String(id));
    if (j !== -1) state.items[j] = before;
    toast('⚠️ Non enregistré : ' + e.message);
  }
  render();
}

function complete(id) {
  optimistic(id, it => { it.status = 'Terminé'; it.date_archive = ymd(new Date()); }, 'complete', {},
    { text: '✅ Terminé', undo: () => restore(id) });
}
function restore(id) {
  optimistic(id, it => { it.status = 'En cours'; it.date_archive = ''; }, 'restore', {});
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

async function loadImage(id) {
  try {
    const res = await api('image', { id });
    if (res.image_b64) state.images[id] = res.image_b64; else toast('Pas de photo');
    render();
  } catch (e) { toast('⚠️ ' + e.message); }
}

// ---------- formulaire ----------
function fillDatalists(folder) {
  const uniq = arr => Array.from(new Set(arr.filter(Boolean))).sort((a, b) => a.localeCompare(b, 'fr'));
  const folders = uniq(state.items.map(it => it.gros_titre));
  const titles = uniq(state.items.filter(it => !folder || it.gros_titre === folder).map(it => it.titre));
  $('#dl-dossiers').innerHTML = folders.map(v => `<option value="${esc(v)}">`).join('');
  $('#dl-titres').innerHTML = (titles.length ? titles : uniq(state.items.map(it => it.titre))).map(v => `<option value="${esc(v)}">`).join('');
}

function openForm(item) {
  const f = $('#item-form');
  state.editing = item || null;
  state.newImage = undefined;
  f.reset();
  $('#form-title').textContent = item ? '✏️ Modification' : '🖊️ Saisie';
  $('#btn-delete').hidden = !item;
  const src = item || store.get(KEY.draft, {});
  f.gros_titre.value = src.gros_titre || '';
  f.titre.value = src.titre || '';
  f.contenu.value = src.contenu || '';
  const dt = parseDt(src.echeance);
  f.date.value = dt ? ymd(dt) : (src.date || '');
  f.heure.value = dt ? `${pad(dt.getHours())}:${pad(dt.getMinutes())}` : (src.heure || '08:00');
  const gtype = src.google_type === DAY_TYPE ? DAY_TYPE : HOUR_TYPE;
  $$('input[name=google_type]', f).forEach(r => { r.checked = r.value === gtype; });
  updatePhotoState();
  fillDatalists(f.gros_titre.value);
  $('#form-dialog').showModal();
  if (!item && !f.gros_titre.value) setTimeout(() => f.gros_titre.focus(), 50);
}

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
    date: f.date.value, heure: f.heure.value,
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
    gros_titre: gt, titre: ti, contenu: f.contenu.value, echeance,
    google_type: ($('input[name=google_type]:checked', f) || {}).value || HOUR_TYPE,
  };
  if (state.newImage !== undefined) payload.image_b64 = state.newImage;
  const editing = state.editing;
  const newImage = state.newImage;
  $('#form-dialog').close();

  const local = Object.assign({}, editing || {
    id: 'tmp-' + Date.now(), status: 'En cours', compteur_relance: '0', date_archive: '', cal_event_id: '', has_image: false,
  }, payload, { type: echeance ? 'Task' : 'Note' });
  delete local.image_b64;
  if (newImage !== undefined) local.has_image = !!newImage;
  const before = editing ? Object.assign({}, editing) : null;
  if (editing) payload.id = editing.id;
  upsertLocal(local);
  render();

  try {
    const res = await api('save', { item: payload });
    if (!editing) state.items = state.items.filter(x => x.id !== local.id);
    upsertLocal(res.item);
    if (newImage) state.images[res.item.id] = newImage;
    else if (newImage === '') delete state.images[res.item.id];
    if (!editing) store.del(KEY.draft);
    saveCache();
    toast(editing ? '✅ Modifications enregistrées' : '✅ Enregistré');
  } catch (e) {
    if (editing) upsertLocal(before); else state.items = state.items.filter(x => x.id !== local.id);
    toast('⚠️ Non enregistré : ' + e.message);
  }
  render();
}

async function deleteItem() {
  const it = state.editing;
  if (!it || !confirm(`Supprimer définitivement « ${it.titre} » ?`)) return;
  $('#form-dialog').close();
  const before = state.items.slice();
  state.items = state.items.filter(x => x.id !== it.id);
  render();
  try {
    await api('delete', { id: it.id });
    saveCache();
    toast('🗑️ Supprimé');
  } catch (e) {
    state.items = before;
    toast('⚠️ Non supprimé : ' + e.message);
    render();
  }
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
    state.syncedAt = cache.syncedAt;
  }
  render();
  refresh();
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
  store.del(KEY.cfg);
  store.del(KEY.cache);
  state.cfg = null;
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
    switch (b.dataset.act) {
      case 'done': complete(id); break;
      case 'restore': restore(id); break;
      case 'r1': reschedule(id, 1); break;
      case 'r7': reschedule(id, 7); break;
      case 'r30': reschedule(id, 30); break;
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

  $('#fab').addEventListener('click', () => openForm(null));
  $('#btn-refresh').addEventListener('click', () => refresh());

  const f = $('#item-form');
  f.addEventListener('submit', submitForm);
  f.addEventListener('input', saveDraft);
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
    $('#settings-dialog').showModal();
  });
  $('#btn-close-settings').addEventListener('click', () => $('#settings-dialog').close());
  $('#btn-logout').addEventListener('click', () => logout());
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
    if (document.visibilityState === 'visible' && state.cfg && Date.now() - state.lastRefresh > 20000) refresh(true);
  });
  window.addEventListener('online', () => state.cfg && refresh(true));
  // Le passage à minuit change les onglets Jour / Semaine
  setInterval(() => state.cfg && render(), 60000);
}

// ---------- démarrage ----------
bind();
if (state.cfg) showApp(); else showLogin();

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
