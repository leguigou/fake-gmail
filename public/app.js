/* Cinemail — logique cliente */

const $ = (sel) => document.querySelector(sel);
const app = $('#app');
const listEl = $('#list');
const toastEl = $('#toast');

const AVATAR_COLORS = ['#1a73e8', '#c5221f', '#188038', '#e37400', '#8430ce', '#00838f', '#b3261e', '#5f6368'];

const state = {
  view: 'inbox',
  title: null,
  emails: [],
  counts: { inbox: 0, total: 0, scheduled: 0, starred: 0, trash: 0 },
  current: null,
  query: '',
  me: 'camille@atelier-lumiere.fr',
  profile: { name: 'Camille Aubert', email: 'camille@atelier-lumiere.fr', initials: 'CA', color: '#3f4757', photo: '' },
  contacts: [],
};

const TEMPLATES = [
  {
    name: 'Confirmation d’accréditation',
    subject: 'Votre accréditation est confirmée',
    sender: 'Festival de Cannes',
    label: 'Boîte de réception',
    body: `Bonjour,

Nous avons le plaisir de vous confirmer votre accréditation.

Votre badge vous attend à l'accueil, dès l'ouverture, sur présentation d'une pièce d'identité.

Bien cordialement,
Le service des accréditations`,
  },
  {
    name: 'Convocation au tournage',
    subject: 'Convocation plateau — lundi 7h00',
    sender: 'Studio Lumière',
    label: 'Tournage',
    body: `Bonjour,

Rendez-vous lundi à 7h00, plateau 2, pour la séquence 48.

Prévoir : costume de scène, filtres ND, batterie de secours.

La feuille de service est en pièce jointe au planning.

Bonne journée,
La régie`,
  },
  {
    name: 'Invitation avant-première',
    subject: 'Invitation — avant-première le 18 à 20h30',
    sender: 'Les Films du Nord',
    label: 'Bande annonce',
    body: `Bonjour,

Nous serions ravis de vous compter parmi nous pour l'avant-première, le 18 à 20h30, au cinéma Le Studio.

La projection sera suivie d'un échange avec l'équipe du film.

Merci de confirmer votre présence avant le 14.

Les Films du Nord`,
  },
  {
    name: 'Rappel de séance',
    subject: 'Rappel : votre séance de 21h15',
    sender: 'Cinéma Le Studio',
    label: 'Boîte de réception',
    body: `Bonjour,

Petit rappel : votre séance « Les Lumières de la ville » débute à 21h15, salle 3.

Vos places sont à retirer au guichet 15 minutes avant le début.

À très vite,
Le Studio`,
  },
];

/* ------------------------------------------------------------- utilitaires */

function initials(name) {
  const parts = (name || '?')
    .replace(/[.'’]/g, ' ')
    .trim()
    .split(/[\s-]+/)
    .filter((w) => w && !/^(de|du|des|la|le|les|et|and|the|of|&)$/i.test(w));
  return (parts.length ? parts : [name || '?'])
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase();
}

function colorFor(name) {
  let h = 0;
  for (const ch of name || '') h = (h * 31 + ch.charCodeAt(0)) % 9973;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}

function shortDate(iso, withTime = false) {
  const d = new Date(iso);
  const now = new Date();
  const startOfDay = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diffDays = Math.round((startOfDay(now) - startOfDay(d)) / 86_400_000);
  const time = d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

  if (withTime) {
    if (diffDays === 0) return time;
    if (diffDays === 1) return `Hier ${time}`;
    return `${d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })} ${time}`;
  }
  if (diffDays === 0) return time;
  if (diffDays === 1) return 'Hier';
  if (d.getFullYear() === now.getFullYear()) {
    return d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
  }
  return d.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: '2-digit' });
}

function longDate(iso) {
  const d = new Date(iso);
  const opts = {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit',
  };
  const txt = d.toLocaleString('fr-FR', opts);
  return txt.charAt(0).toUpperCase() + txt.slice(1);
}

function previewOf(email) {
  const flat = (email.body || '').replace(/\s+/g, ' ').trim();
  return flat.length > 160 ? flat.slice(0, 160) + '…' : flat;
}

function toast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.add('is-visible');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => toastEl.classList.remove('is-visible'), 2600);
}

async function api(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'content-type': 'application/json' },
    ...options,
  });
  if (!res.ok) {
    let msg = `Erreur ${res.status}`;
    try {
      const body = await res.json();
      if (body.error) msg = body.error;
    } catch {}
    throw new Error(msg);
  }
  return res.json();
}

/* ---------------------------------------------------------------- rendu */

const STAR_OUTLINE = `<svg viewBox="0 0 24 24"><path d="M22 9.24l-7.19-.62L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21 12 17.27 18.18 21l-1.63-7.03L22 9.24ZM12 15.4l-3.76 2.27 1-4.28-3.32-2.88 4.38-.38L12 6.1l1.71 4.04 4.38.38-3.32 2.88 1 4.28L12 15.4Z"/></svg>`;
const STAR_FILLED = `<svg viewBox="0 0 24 24"><path d="M12 17.27 18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21 12 17.27Z"/></svg>`;

const CHEV = `<svg class="chev" viewBox="0 0 24 24"><path d="M2 3.5H16L22 12L16 20.5H2L8 12Z"/></svg>`;
const PERSON_SVG = `<svg viewBox="0 0 24 24"><path d="M12 12a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9Zm0 2c-4.42 0-8 2.02-8 4.5V20h16v-1.5c0-2.48-3.58-4.5-8-4.5Z"/></svg>`;

function avatarInner(avatar) {
  const a = avatar || { kind: 'none' };
  if (a.kind === 'photo') return { cls: 'avatar--photo', html: `<img src="${a.photo}" alt="">`, style: '' };
  if (a.kind === 'letter') {
    return { cls: '', html: escapeHTML(a.letter || '?'), style: `background:${a.color || '#5f6368'}` };
  }
  return { cls: 'avatar--person', html: PERSON_SVG, style: '' };
}

function avatarHTML(avatar, cls = '') {
  const v = avatarInner(avatar);
  return `<div class="${cls} ${v.cls}" style="${v.style}">${v.html}</div>`;
}

function applyAvatar(el, avatar) {
  if (!el) return;
  const v = avatarInner(avatar);
  el.className = el.className.split(' ').filter((c) => !c.startsWith('avatar--')).join(' ');
  if (v.cls) el.classList.add(v.cls);
  el.innerHTML = v.html;
  el.style.background = v.style ? v.style.replace('background:', '') : '';
  el.style.backgroundImage = '';
}

function rowHTML(email) {
  const unread = !email.is_read;
  const dateIso = email.scheduled_at;
  return `
    <div class="row ${unread ? 'is-unread' : ''} ${sel.has(String(email.id)) ? 'is-selected' : ''}" data-id="${email.id}">
      ${avatarHTML(email.avatar, 'row__avatar')}
      <div class="row__check"><span><svg viewBox="0 0 24 24"><path d="M9.5 16.2 5.3 12l1.4-1.4 2.8 2.8 6-6L16.9 8.8l-7.4 7.4Z"/></svg></span></div>
      <div class="row__body">
        <div class="row__nameline">
          ${CHEV}
          <span class="row__name">${escapeHTML(email.sender_name)}</span>
        </div>
        <span class="row__subject">${escapeHTML(email.subject || '(sans objet)')}</span>
        <span class="row__preview">${escapeHTML(previewOf(email))}</span>
      </div>
      <div class="row__meta">
        <div class="row__dateline">
          <span class="row__date">${shortDate(dateIso, state.view === 'scheduled')}</span>
          ${
            state.view === 'scheduled'
              ? '<svg class="row__clock" viewBox="0 0 24 24"><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm0 18a8 8 0 1 1 0-16 8 8 0 0 1 0 16Zm.5-13H11v6l5.25 3.15.75-1.23-4.5-2.67V7Z"/></svg>'
              : `<span class="row__dot ${unread ? '' : 'row__dot--off'}"></span>`
          }
        </div>
        <button class="row__star ${email.is_starred ? 'is-on' : ''}" data-star="${email.id}" aria-label="Suivre">
          ${email.is_starred ? STAR_FILLED : STAR_OUTLINE}
        </button>
      </div>
    </div>`;
}

function escapeHTML(str) {
  return String(str ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

const EMPTY = {
  inbox: ['Boîte de réception vide', 'Créez votre premier message avec « Nouveau message ».'],
  scheduled: ['Aucun message planifié', 'Choisissez une date future dans le formulaire pour le voir ici.'],
  starred: ['Aucun message suivi', 'Touchez l’étoile d’un message pour le garder sous la main.'],
  trash: ['La corbeille est vide', 'Les messages supprimés apparaîtront ici.'],
  archive: ['Aucun message archivé', 'Les messages archivés sortent de la boîte de réception.'],
};

const CATEGORIES = {
  Promotions: {
    pill: '#81ca95',
    color: '#1e8e3e',
    stroke: true,
    svg: '<path d="M21.41 11.58l-9-9A2 2 0 0 0 11 2H4a2 2 0 0 0-2 2v7c0 .55.22 1.05.59 1.42l9 9c.36.36.86.58 1.41.58s1.05-.22 1.41-.59l7-7c.37-.36.59-.86.59-1.41s-.23-1.06-.59-1.42Z"/><circle cx="7.2" cy="6.4" r="2.1" fill="currentColor" stroke="none"/>',
  },
  'Réseaux sociaux': {
    pill: '#a8c7fa',
    color: '#1a73e8',
    icon: 'M16 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-8 0a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm0 2c-2.67 0-8 1.34-8 4v3h16v-3c0-2.66-5.33-4-8-4Zm8 0c-.31 0-.65.02-1.01.06 1.32.96 2.01 2.2 2.01 3.94v3h7v-3c0-2.66-5.33-4-8-4Z',
  },
  Notifications: {
    pill: '#fdd663',
    color: '#e37400',
    icon: 'M18 16.08c-.76-.77-1.54-1.77-1.54-4.08V9a4.5 4.5 0 0 0-3.5-4.4V4a1 1 0 1 0-2 0v.6A4.5 4.5 0 0 0 7.5 9v3c0 2.31-.77 3.31-1.53 4.08-.68.68-.24 1.92.79 1.92h11.48c1.03 0 1.47-1.24.79-1.92ZM12 22a2 2 0 0 0 2-2h-4a2 2 0 0 0 2 2Z',
  },
  Achats: {
    pill: '#d7bde9',
    color: '#8430ce',
    icon: 'M19 6h-3a4 4 0 0 0-8 0H5a1 1 0 0 0-1 1v13a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1V7a1 1 0 0 0-1-1Zm-7-2a2 2 0 0 1 2 2h-4a2 2 0 0 1 2-2Zm5 15H7V8h2v2h2V8h6v2h2V8h4v11Z',
  },
};

function bundleHTML(label, items) {
  const cat = CATEGORIES[label];
  const unread = items.filter((m) => !m.is_read).length;
  const last = items[0];
  const badge = unread ? `${unread} nouveau${unread > 1 ? 'x' : ''}` : `${items.length} message${items.length > 1 ? 's' : ''}`;
  return `
    <button class="bundle" data-bundle="${escapeHTML(label)}">
      <svg class="bundle__icon ${cat && cat.stroke ? 'is-stroke' : ''}" viewBox="0 0 24 24" style="color:${cat ? cat.color : '#5f6368'}">${cat && cat.svg ? cat.svg : `<path d="${cat ? cat.icon : ''}"/>`}</svg>
      <span class="bundle__body">
        <span class="bundle__title">${escapeHTML(label)}</span>
        <span class="bundle__preview">${escapeHTML(last.sender_name)} - ${escapeHTML(last.subject)}</span>
      </span>
      <span class="bundle__pill" style="background:${cat ? cat.pill || '#81ca95' : '#81ca95'}">${badge}</span>
    </button>`;
}

const VIEW_TITLES = {
  inbox: 'Principale',
  scheduled: 'Planifiés',
  starred: 'Messages suivis',
  trash: 'Corbeille',
  archive: 'Archives',
  all: 'Tous les messages',
};

function render() {
  const q = state.query.trim().toLowerCase();
  const emails = q
    ? state.emails.filter((e) =>
        [e.sender_name, e.subject, e.preview || '', e.body, e.sender_email]
          .join(' ')
          .toLowerCase()
          .includes(q)
      )
    : state.emails;

  let bundles = '';
  const bundled = new Set();
  if (state.view === 'inbox' && !q && !state.title) {
    const groups = new Map();
    for (const m of state.emails) {
      if (!m.label || m.label === 'Boîte de réception') continue;
      if (!CATEGORIES[m.label]) continue;
      if (!groups.has(m.label)) groups.set(m.label, []);
      groups.get(m.label).push(m);
    }
    for (const label of groups.keys()) bundled.add(label);
    bundles = [...groups.entries()].map(([label, items]) => bundleHTML(label, items)).join('');
  }
  const visible = bundled.size ? emails.filter((m) => !bundled.has(m.label)) : emails;

  if (!visible.length && !bundles) {
    const [title, sub] = q
      ? ['Aucun résultat', `Rien ne correspond à « ${escapeHTML(state.query)} ».`]
      : EMPTY[state.view] || EMPTY.inbox;
    listEl.innerHTML = `<div class="empty"><strong>${title}</strong>${sub}</div>`;
  } else {
    listEl.innerHTML = bundles + visible.map(rowHTML).join('');
  }
  if (!visible.length && bundles) listEl.innerHTML = bundles;

  const badge = $('#navBadge');
  if (state.counts.inbox > 0) {
    badge.hidden = false;
    badge.textContent = state.counts.inbox > 99 ? '99+' : String(state.counts.inbox);
  } else {
    badge.hidden = true;
  }

  document.querySelectorAll('[data-count]').forEach((el) => {
    const n = state.counts[el.dataset.count] || 0;
    el.textContent = n ? String(n) : '';
  });

  document.querySelectorAll('.tab').forEach((tab) => {
    tab.classList.toggle('is-active', tab.dataset.tab === state.view);
  });
  $('#viewTitle').textContent = state.title || VIEW_TITLES[state.view] || 'Principale';
  document.querySelectorAll('[data-drawer]').forEach((item) => {
    item.classList.toggle('is-active', item.dataset.drawer === state.view);
  });
}

/* ---------------------------------------------------------------- data */

let stateRequest = 0;
let loadedView;
let searchTimer;

async function load({ refresh = false } = {}) {
  const { view, title, query } = state;
  const request = ++stateRequest;
  const viewKey = JSON.stringify([view, title, query]);
  const apiView = query || title ? 'search' : view;
  let data;
  try {
    data = await api(`/api/state?view=${encodeURIComponent(apiView)}`);
  } catch (err) {
    if (request === stateRequest) throw err;
    return;
  }
  if (request !== stateRequest) return;

  const emails = title && !query
    ? data.emails.filter((m) => m.label === title && m.folder !== 'trash')
    : data.emails;
  const sameView = loadedView === viewKey;
  const newMail = refresh && sameView && view === 'inbox' && !title && !query
    && emails.some((email) => !state.emails.some((previous) => previous.id === email.id));
  const changed = !sameView || JSON.stringify(data.counts) !== JSON.stringify(state.counts)
    || JSON.stringify(emails) !== JSON.stringify(state.emails);
  loadedView = viewKey;
  state.emails = emails;
  state.counts = data.counts;
  if (data.profile && (!refresh || !sameView)) {
    state.profile = data.profile;
    state.me = data.profile.email || state.me;
    applyProfile();
  }
  if (!refresh || changed) render();
  if (newMail) toast('Nouveau message reçu');
}

function navigate(view, title = null) {
  clearTimeout(searchTimer);
  $('#search').value = '';
  state.query = '';
  state.view = view;
  state.title = title;
  return load();
}

async function openEmail(id) {
  const data = await api(`/api/emails/${id}`);
  const email = data.email;
  state.current = email;
  state.counts = data.counts;

  applyAvatar($('#readAvatar'), email.avatar);
  $('#readAvatar').dataset.contactId = (email.avatar && email.avatar.contactId) || '';

  $('#readSubject').textContent = email.subject || '(sans objet)';
  $('#readSender').textContent = email.sender_name;
  $('#readSender').title = email.sender_email || '';
  $('#readTo').textContent =
    email.recipient && email.recipient.toLowerCase() !== state.me.toLowerCase()
      ? email.recipient
      : 'moi';
  $('#readDate').textContent = shortDate(email.scheduled_at);
  $('#readDate').title = longDate(email.scheduled_at);
  $('#readBody').textContent = email.body || '';
  renderReadAttachments(email);
  $('#readLabel').textContent = email.label || 'Boîte de réception';
  $('#readVerified').style.display = email.verified ? '' : 'none';

  const star = $('#readStar');
  star.classList.toggle('is-on', !!email.is_starred);
  star.innerHTML = email.is_starred ? STAR_FILLED : STAR_OUTLINE;

  $('#readPanel').classList.add('is-open');
  $('#readPanel').querySelector('.read__scroll').scrollTop = 0;
  render();
}

function closeRead() {
  const options = $('#readOptions');
  if (options.matches(':popover-open')) options.hidePopover();
  $('#readPanel').classList.remove('is-open');
}

/* ------------------------------------------------------------- actions */

async function toggleStar(id) {
  const email = state.emails.find((e) => String(e.id) === String(id)) || state.current;
  const next = !(email && email.is_starred);
  await api(`/api/emails/${id}`, { method: 'PATCH', body: JSON.stringify({ is_starred: next }) });
  if (state.current && String(state.current.id) === String(id)) {
    state.current.is_starred = next;
    const star = $('#readStar');
    star.classList.toggle('is-on', next);
    star.innerHTML = next ? STAR_FILLED : STAR_OUTLINE;
  }
  await load();
}

async function patchCurrent(payload) {
  if (!state.current) return;
  const id = state.current.id;
  const { email } = await api(`/api/emails/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
  if (state.current?.id === id) Object.assign(state.current, email);
  await load();
}

const readOptions = $('#readOptions');
const readAction = $('#readAction');
const readActionDate = $('#readActionDate');
const readActionChoice = $('#readActionChoice');
const readActionError = $('#readActionError');
const readActionSubmit = $('#readActionSubmit');

const READ_ACTIONS = {
  move: { title: 'Déplacer vers', field: 'Dossier', submit: 'Déplacer' },
  label: { title: 'Ajouter un libellé', field: 'Libellé', submit: 'Appliquer' },
  snooze: { title: 'Mettre en attente', submit: 'Mettre en attente' },
};

const MAIL_FOLDERS = [
  ['inbox', 'Boîte de réception'],
  ['archive', 'Archives'],
  ['trash', 'Corbeille'],
];

function openReadAction(action) {
  const { title, field, submit } = READ_ACTIONS[action];
  const snooze = action === 'snooze';
  readAction.dataset.action = action;
  $('#readActionTitle').textContent = title;
  readActionSubmit.textContent = submit;
  $('#readActionChoiceLabel').textContent = field || '';
  $('#readActionChoiceField').hidden = readActionChoice.disabled = snooze;
  $('#readActionDateField').hidden = readActionDate.disabled = !snooze;
  readActionDate.value = '';
  readActionDate.setCustomValidity('');
  readActionError.hidden = true;
  if (action === 'move') {
    readActionChoice.replaceChildren(...MAIL_FOLDERS.map(([value, name]) => new Option(name, value)));
    readActionChoice.value = state.current.folder;
  }
  if (action === 'label') {
    const labels = new Set([...Array.from($('#fLabel').options, (option) => option.value), state.current.label]);
    readActionChoice.replaceChildren(...Array.from(labels, (label) => new Option(label, label)));
    readActionChoice.value = state.current.label;
  }
  readAction.showModal();
  (snooze ? readActionDate : readActionChoice).focus();
}

readOptions.addEventListener('click', (e) => {
  const button = e.target.closest('button');
  if (!button) return;
  readOptions.hidePopover();
  if (!state.current || !button.value) return;
  if (button.value === 'print') return window.print();
  openReadAction(button.value);
});

$('#readActionCancel').addEventListener('click', () => readAction.close());
readAction.addEventListener('cancel', (e) => {
  if (readActionSubmit.disabled) e.preventDefault();
});
readActionDate.addEventListener('input', () => readActionDate.setCustomValidity(''));

$('#readActionForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const action = readAction.dataset.action;
  const choice = readActionChoice.value;
  let payload = { folder: choice };
  if (action === 'label') payload = { label: choice };
  if (action === 'snooze') {
    const date = new Date(readActionDate.value);
    if (!(date.getTime() > Date.now())) {
      readActionDate.setCustomValidity('Choisissez une date et une heure futures.');
      readActionDate.reportValidity();
      return;
    }
    payload = { folder: 'inbox', scheduled_at: date.toISOString() };
  }
  readActionSubmit.disabled = $('#readActionCancel').disabled = true;
  readActionError.hidden = true;
  try {
    await patchCurrent(payload);
    readAction.close();
    if (action === 'label') {
      $('#readLabel').textContent = state.current.label;
      toast('Libellé mis à jour');
    } else {
      closeRead();
      toast(action === 'snooze' ? 'Message mis en attente' : 'Message déplacé');
    }
  } catch (err) {
    readActionError.textContent = err.message;
    readActionError.hidden = false;
  } finally {
    readActionSubmit.disabled = $('#readActionCancel').disabled = false;
  }
});

/* --------------------------------------------------------------- compose */

/* -------------------------------------------------------------- contacts */

let editingContact = null;
let contactQuery = '';

async function openContacts() {
  app.classList.remove('is-drawer-open');
  $('#contactsPanel').classList.add('is-open');
  $('#contactSearch').value = '';
  contactQuery = '';
  try {
    await refreshContacts();
  } catch (err) {
    toast(err.message);
  }
}

function closeContacts() {
  $('#contactsPanel').classList.remove('is-open');
}

async function refreshContacts() {
  const { contacts } = await api('/api/contacts');
  state.contacts = contacts;
  renderContacts();
}

function renderContacts() {
  const q = contactQuery.trim().toLowerCase();
  const list = state.contacts.filter(
    (c) => !q || `${c.name} ${c.email}`.toLowerCase().includes(q)
  );
  if (!list.length) {
    $('#contactList').innerHTML = `<div class="empty"><strong>Aucun contact</strong>Ajoute un contact avec le bouton + en haut.</div>`;
    return;
  }
  $('#contactList').innerHTML = list
    .map(
      (c) => `
    <button class="contactrow" data-contact="${c.id}">
      ${avatarHTML(c.avatar, 'contactrow__avatar')}
      <span class="contactrow__body">
        <span class="contactrow__name">${escapeHTML(c.name)}</span>
        <span class="contactrow__mail">${escapeHTML(c.email || '—')}</span>
      </span>
    </button>`
    )
    .join('');
}

function contactPhotoUrl(c) {
  if (c.pendingPhoto) return c.pendingPhoto;
  if (c.photo) return `/media/${c.photo}`;
  return '';
}

function applyContactPreview() {
  const el = $('#contactPreview');
  const c = editingContact || {};
  const photo = contactPhotoUrl(c);
  el.className = 'avatar profile__avatar';
  el.style.background = '';
  if (c.style === 'photo' && photo) {
    el.innerHTML = `<img src="${photo}" alt="">`;
  } else if (c.style === 'icon') {
    el.classList.add('avatar--person');
    el.innerHTML = PERSON_SVG;
  } else {
    el.style.background = c.color || '#5f6368';
    el.textContent = (c.name || '?').trim().charAt(0).toUpperCase() || '?';
  }
  for (const tab of document.querySelectorAll('#contactStyle .styletab')) {
    tab.classList.toggle('is-active', tab.dataset.style === c.style);
  }
  $('#contactColorsRow').style.display = c.style === 'letter' ? '' : 'none';
}

function renderContactSwatches() {
  const c = editingContact || {};
  $('#contactSwatches').innerHTML = SWATCHES.map(
    (col) =>
      `<button class="swatch ${col.toLowerCase() === (c.color || '').toLowerCase() ? 'is-active' : ''}"
        data-ccolor="${col}" style="background:${col}" aria-label="Couleur ${col}"></button>`
  ).join('');
}

function openContactSheet(contact) {
  editingContact = contact
    ? { ...contact, pendingPhoto: '' }
    : { id: null, name: '', email: '', style: 'letter', color: SWATCHES[0], photo: '', pendingPhoto: '' };
  $('#contactTitle').textContent = contact ? 'Modifier le contact' : 'Nouveau contact';
  $('#cName').value = editingContact.name || '';
  $('#cEmail').value = editingContact.email || '';
  $('#btnDeleteContact').style.display = contact ? '' : 'none';
  renderContactSwatches();
  applyContactPreview();
  $('#contactSheet').classList.add('is-open');
}

function closeContactSheet() {
  $('#contactSheet').classList.remove('is-open');
  editingContact = null;
}

async function saveContact() {
  const c = editingContact;
  if (!c) return;
  const name = $('#cName').value.trim();
  if (!name) return toast('Il manque le nom');
  const body = JSON.stringify({
    name,
    email: $('#cEmail').value.trim(),
    color: c.color,
    style: c.style,
  });
  try {
    let saved;
    if (c.id) {
      saved = (await api(`/api/contacts/${c.id}`, { method: 'PATCH', body })).contact;
    } else {
      saved = (await api('/api/contacts', { method: 'POST', body })).contact;
    }
    if (c.pendingPhoto && saved) {
      saved = (
        await api(`/api/contacts/${saved.id}/photo`, {
          method: 'POST',
          body: JSON.stringify({ data: c.pendingPhoto }),
        })
      ).contact;
    }
    closeContactSheet();
    await refreshContacts();
    await load();
    toast('Contact enregistré');
  } catch (err) {
    toast(err.message);
  }
}

async function deleteContact() {
  const c = editingContact;
  if (!c || !c.id) return;
  if (!confirm(`Supprimer « ${c.name} » ? Les e-mails de ce contact perdront son avatar.`)) return;
  try {
    await api(`/api/contacts/${c.id}`, { method: 'DELETE' });
    closeContactSheet();
    await refreshContacts();
    await load();
    toast('Contact supprimé');
  } catch (err) {
    toast(err.message);
  }
}

async function openContactById(id) {
  const { contact } = await api(`/api/contacts/${id}`);
  openContactSheet(contact);
}

/* ---------------------------------------------------------------- profil */

const SWATCHES = [
  '#3f4757', '#c5221f', '#188038', '#1a73e8', '#8430ce', '#e37400',
  '#00838f', '#b3261e', '#5f6368', '#7b1fa2', '#0b57d0', '#00695c',
];
let selectedColor = '#3f4757';

function applyProfile() {
  const p = state.profile || {};
  const label = p.initials || initials(p.name || '').slice(0, 1);
  for (const el of [$('#meAvatar'), $('#drawerAvatar'), $('#profilePreview')]) {
    if (!el) continue;
    el.style.background = p.color || '#3f4757';
    if (p.photo) {
      el.innerHTML = `<img src="${p.photo}" alt="">`;
    } else {
      el.textContent = label;
    }
  }
  const me = $('#meAvatar');
  if (me) me.title = p.name || 'Mon profil';
  const rm = $('#btnRemovePhoto');
  if (rm) rm.style.display = p.photo ? '' : 'none';
}

function renderSwatches() {
  $('#swatches').innerHTML = SWATCHES.map(
    (c) =>
      `<button class="swatch ${c.toLowerCase() === selectedColor.toLowerCase() ? 'is-active' : ''}"
        data-color="${c}" style="background:${c}" aria-label="Couleur ${c}"></button>`
  ).join('');
}

function openProfile() {
  const p = state.profile || {};
  $('#pName').value = p.name || '';
  const auto = !p.initialsSet;
  $('#pInitials').value = p.initials || '';
  $('#pInitials').dataset.auto = auto ? '1' : '';
  $('#pEmail').value = p.email || '';
  selectedColor = p.color || '#3f4757';
  renderSwatches();
  applyProfile();
  $('#profileSheet').classList.add('is-open');
}

function closeProfile() {
  $('#profileSheet').classList.remove('is-open');
}

async function saveProfile() {
  try {
    const { profile } = await api('/api/profile', {
      method: 'PATCH',
      body: JSON.stringify({
        name: $('#pName').value,
        initials: $('#pInitials').dataset.auto ? '' : $('#pInitials').value,
        email: $('#pEmail').value,
        color: selectedColor,
      }),
    });
    state.profile = profile;
    state.me = profile.email || state.me;
    applyProfile();
    closeProfile();
    toast('Profil mis à jour');
  } catch (err) {
    toast(err.message);
  }
}

async function shrinkImage(file, max = 512) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  canvas.getContext('2d').drawImage(bitmap, 0, 0, w, h);
  return canvas.toDataURL('image/jpeg', 0.9);
}

async function uploadPhoto(file) {
  try {
    const data = await shrinkImage(file);
    const { profile } = await api('/api/profile/photo', {
      method: 'POST',
      body: JSON.stringify({ data }),
    });
    state.profile = profile;
    applyProfile();
    toast('Photo enregistrée');
  } catch (err) {
    toast(err.message);
  }
}

async function removePhoto() {
  try {
    const { profile } = await api('/api/profile/photo', { method: 'DELETE' });
    state.profile = profile;
    applyProfile();
    toast('Photo retirée');
  } catch (err) {
    toast(err.message);
  }
}

const MAX_FILE_BYTES = 10 * 1024 ** 2;
const MAX_ATTACHMENT_BYTES = 20 * 1024 ** 2;
const MAX_ATTACHMENTS = 10;
const ATTACHMENT_DOWNLOAD_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/></svg>';
const ATTACHMENT_REMOVE_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>';
let draftAttachments = [];

function attachmentText(file) {
  const [size, unit] = file.size < 1024
    ? [file.size, 'o']
    : file.size < 1024 ** 2 ? [file.size / 1024, 'Ko'] : [file.size / 1024 ** 2, 'Mo'];
  const formatted = size.toLocaleString('fr-FR', { maximumFractionDigits: 1 });
  return `<span class="attachment-item__text">
    <span class="attachment-item__name">${escapeHTML(file.name)}</span>
    <span class="attachment-item__size">${formatted} ${unit}</span>
  </span>`;
}

function renderReadAttachments(email) {
  const files = email.attachments || [];
  $('#readAttachments').hidden = !files.length;
  $('#readAttachmentList').innerHTML = files.map((file) => `<li>
    <a class="attachment-item" href="/api/emails/${email.id}/attachments/${file.id}" download>
      ${attachmentText(file)}${ATTACHMENT_DOWNLOAD_ICON}
    </a>
  </li>`).join('');
}

function renderDraftAttachments() {
  $('#draftAttachmentList').innerHTML = draftAttachments.map((file, index) => `
    <li class="attachment-item">
      ${attachmentText(file)}
      <button class="iconbtn" type="button" data-remove-attachment="${index}" aria-label="Retirer ${escapeHTML(file.name)}">
        ${ATTACHMENT_REMOVE_ICON}
      </button>
    </li>`).join('');
}

function encodeAttachment(file) {
  if (!file.localFile) return { id: file.id };
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve({ name: file.name, data: reader.result.slice(reader.result.lastIndexOf(',') + 1) });
    reader.onerror = () => reject(new Error(`Impossible de lire « ${file.name} ».`));
    reader.readAsDataURL(file.localFile);
  });
}

$('#btnAttach').addEventListener('click', () => $('#fAttachments').click());
$('#fAttachments').addEventListener('change', (event) => {
  const files = Array.from(event.target.files, (file) => ({ name: file.name, size: file.size, localFile: file }));
  event.target.value = '';
  const selection = [...draftAttachments, ...files];
  if (selection.length > MAX_ATTACHMENTS) return toast('Ajoutez au maximum 10 fichiers.');
  if (files.some((file) => file.size > MAX_FILE_BYTES)) return toast('Chaque fichier doit faire au maximum 10 Mo.');
  if (selection.reduce((total, file) => total + file.size, 0) > MAX_ATTACHMENT_BYTES) {
    return toast('Les fichiers dépassent 20 Mo au total.');
  }
  draftAttachments = selection;
  renderDraftAttachments();
});

$('#draftAttachmentList').addEventListener('click', (event) => {
  const button = event.target.closest('[data-remove-attachment]');
  if (!button) return;
  const index = Number(button.dataset.removeAttachment);
  draftAttachments.splice(index, 1);
  renderDraftAttachments();
  const buttons = $('#draftAttachmentList').querySelectorAll('button');
  (buttons[Math.min(index, buttons.length - 1)] || $('#btnAttach')).focus();
});

function openCompose(prefill = {}) {
  $('#fSender').value = prefill.sender ?? 'Studio Lumière';
  $('#fRecipient').value = prefill.recipient ?? state.me;
  $('#fSubject').value = prefill.subject ?? '';
  $('#fBody').value = prefill.body ?? '';
  $('#fLabel').value = prefill.label ?? 'Boîte de réception';
  $('#fTemplate').value = '';
  $('#fDate').value = '';
  draftAttachments = [...(prefill.attachments || [])];
  renderDraftAttachments();
  updateSendLabel();
  $('#compose').classList.add('is-open');
  setTimeout(() => (prefill.subject ? $('#fBody') : $('#fSender')).focus(), 260);
}

function closeCompose() {
  if ($('#btnSend').disabled) return;
  $('#compose').classList.remove('is-open');
  draftAttachments = [];
}

function updateSendLabel() {
  if ($('#btnSend').disabled) return;
  const value = $('#fDate').value;
  const future = value && new Date(value).getTime() > Date.now();
  $('#sendLabel').textContent = future ? 'Planifier' : 'Envoyer';
}

async function submitCompose() {
  const send = $('#btnSend');
  if (send.disabled) return;
  const sender = $('#fSender').value.trim();
  const recipient = $('#fRecipient').value.trim();
  const subject = $('#fSubject').value.trim();
  const body = $('#fBody').value;
  const label = $('#fLabel').value;
  const when = $('#fDate').value;

  if (!sender || !subject) {
    toast('Il manque l’expéditeur ou l’objet');
    return;
  }

  let iso = when ? new Date(when) : new Date();
  if (Number.isNaN(iso.getTime()) || iso.getTime() < Date.now() - 60_000) iso = new Date();

  send.disabled = true;
  $('#draftAttachments').inert = true;
  $('#sendLabel').textContent = draftAttachments.length ? 'Enregistrement des fichiers…' : 'Enregistrement…';
  try {
    const attachments = await Promise.all(draftAttachments.map(encodeAttachment));
    await api('/api/emails', {
      method: 'POST',
      body: JSON.stringify({
        sender_name: sender,
        sender_email: `${sender.toLowerCase().replace(/[^a-z0-9]+/gi, '.').replace(/^\.|\.$/g, '')}@cinema.fr`,
        recipient,
        subject,
        body,
        label,
        scheduled_at: iso.toISOString(),
        attachments,
      }),
    });
  } catch (err) {
    toast(err.message);
    return;
  } finally {
    send.disabled = false;
    $('#draftAttachments').inert = false;
    updateSendLabel();
  }
  closeCompose();
  closeRead();
  const future = iso.getTime() > Date.now();
  toast(future ? 'Message planifié' : 'Message reçu');
  await navigate(future ? 'scheduled' : 'inbox').catch((err) => toast(err.message));
}

/* ------------------------------------------------------------- sélection */

const sel = new Set();
let selMode = false;
let pressTimer = null;
let pressOrigin = null;
let lastLongPress = { id: null, at: 0 };

function enterSelection(id) {
  selMode = true;
  if (id) sel.add(String(id));
  app.classList.add('is-selecting');
  render();
  updateSelBar();
  if (navigator.vibrate) navigator.vibrate(12);
}

function exitSelection() {
  selMode = false;
  sel.clear();
  app.classList.remove('is-selecting');
  render();
  updateSelBar();
}

function toggleSel(id) {
  const key = String(id);
  if (sel.has(key)) sel.delete(key);
  else sel.add(key);
  if (!sel.size) return exitSelection();
  render();
  updateSelBar();
}

function updateSelBar() {
  $('#selCount').textContent = String(sel.size);
  const total = state.emails.length;
  $('#selAllRow').classList.toggle('is-on', total > 0 && sel.size >= total);
}

async function applySel(patch, label) {
  const ids = [...sel].map(Number);
  if (!ids.length) return;
  try {
    const res = await api('/api/emails/bulk', {
      method: 'POST',
      body: JSON.stringify({ ids, patch }),
    });
    const n = res.updated || ids.length;
    exitSelection();
    await load();
    toast(`${n} message(s) ${label}`);
  } catch (err) {
    toast(err.message);
  }
}

function startPress(e) {
  const row = e.target.closest('.row');
  if (!row || e.button === 2) return;
  pressOrigin = { x: e.clientX, y: e.clientY, id: row.dataset.id };
  clearTimeout(pressTimer);
  pressTimer = setTimeout(() => {
    if (!pressOrigin) return;
    lastLongPress = { id: String(pressOrigin.id), at: Date.now() };
    if (selMode) toggleSel(pressOrigin.id);
    else enterSelection(pressOrigin.id);
  }, 450);
}

function cancelPress() {
  clearTimeout(pressTimer);
  pressOrigin = null;
}

/* --------------------------------------------------------------- events */

$('#btnMenu').addEventListener('click', () => app.classList.add('is-drawer-open'));
$('#scrim').addEventListener('click', () => {
  app.classList.remove('is-drawer-open');
  closeCompose();
});

$('#tabs').addEventListener('click', () => {
  if (state.view !== 'inbox' || state.title || $('#search').value) {
    navigate('inbox').catch((err) => toast(err.message));
  }
});

$('#drawer').addEventListener('click', (e) => {
  const item = e.target.closest('[data-drawer]');
  if (!item) return;
  app.classList.remove('is-drawer-open');
  const target = item.dataset.drawer;
  if (target === 'contacts') {
    openContacts();
    return;
  }
  const destination = target.startsWith('label:') ? navigate('inbox', target.slice(6)) : navigate(target);
  destination.catch((err) => toast(err.message));
});

listEl.addEventListener('pointerdown', startPress);
listEl.addEventListener('pointermove', (e) => {
  if (!pressOrigin) return;
  if (Math.abs(e.clientX - pressOrigin.x) > 10 || Math.abs(e.clientY - pressOrigin.y) > 10) cancelPress();
});
['pointerup', 'pointercancel', 'pointerleave'].forEach((ev) =>
  listEl.addEventListener(ev, cancelPress)
);
listEl.addEventListener('scroll', cancelPress, true);
listEl.addEventListener('contextmenu', (e) => {
  if (e.target.closest('.row')) e.preventDefault();
});

listEl.addEventListener('click', async (e) => {
  const bundle = e.target.closest('[data-bundle]');
  if (bundle && !selMode) {
    try {
      await navigate('inbox', bundle.dataset.bundle);
      listEl.scrollTop = 0;
    } catch (err) {
      toast(err.message);
    }
    return;
  }
  const row = e.target.closest('.row');
  if (!row) return;
  if (row.dataset.id === lastLongPress.id && Date.now() - lastLongPress.at < 800) return;
  if (selMode) {
    toggleSel(row.dataset.id);
    return;
  }
  const starBtn = e.target.closest('[data-star]');
  if (starBtn) {
    e.stopPropagation();
    await toggleStar(starBtn.dataset.star);
    return;
  }
  await openEmail(row.dataset.id);
});

$('#btnBack').addEventListener('click', async () => {
  closeRead();
  await load();
});

$('#readStar').addEventListener('click', async () => {
  if (state.current) await toggleStar(state.current.id);
});

$('#btnArchive').addEventListener('click', async () => {
  await patchCurrent({ folder: 'archive', is_read: 1 });
  closeRead();
  toast('Message archivé');
});

$('#btnDelete').addEventListener('click', async () => {
  await patchCurrent({ folder: 'trash' });
  closeRead();
  toast('Message placé dans la corbeille');
});

$('#btnUnread').addEventListener('click', async () => {
  await patchCurrent({ is_read: 0 });
  closeRead();
  toast('Marqué comme non lu');
});

$('#btnReply').addEventListener('click', () => {
  const m = state.current;
  if (!m) return;
  openCompose({
    sender: 'Camille Aubert',
    recipient: m.sender_email || state.me,
    subject: /^re\s*:/i.test(m.subject) ? m.subject : `Re: ${m.subject}`,
    label: m.label,
  });
});

$('#btnForward').addEventListener('click', () => {
  const m = state.current;
  if (!m) return;
  openCompose({
    sender: 'Camille Aubert',
    recipient: '',
    subject: `Tr: ${m.subject}`,
    body: `\n\n---------- Message transféré ----------\nDe : ${m.sender_name} <${m.sender_email}>\n\n${m.body}`,
    label: m.label,
    attachments: m.attachments,
  });
});

$('#btnCompose').addEventListener('click', () => openCompose());
$('#btnCloseCompose').addEventListener('click', closeCompose);
$('#btnCancelCompose').addEventListener('click', closeCompose);
$('#btnSend').addEventListener('click', () => submitCompose());
$('#fDate').addEventListener('input', updateSendLabel);

/* sélection */
$('#selClose').addEventListener('click', exitSelection);
$('#selRead').addEventListener('click', () => applySel({ is_read: true }, 'marqué(s) comme lu'));
$('#selUnread').addEventListener('click', () => applySel({ is_read: false }, 'marqué(s) comme non lu'));
$('#selArchive').addEventListener('click', () => applySel({ folder: 'archive' }, 'archivé(s)'));
$('#selDelete').addEventListener('click', () => applySel({ folder: 'trash' }, 'supprimé(s)'));
$('#selAll').addEventListener('click', () => {
  if (sel.size >= state.emails.length) {
    sel.clear();
    render();
    exitSelection();
    return;
  }
  state.emails.forEach((m) => sel.add(String(m.id)));
  render();
  updateSelBar();
});

/* contacts */
$('#btnCloseContacts').addEventListener('click', closeContacts);
$('#btnNewContact').addEventListener('click', () => openContactSheet(null));
$('#contactSearch').addEventListener('input', (e) => {
  contactQuery = e.target.value;
  renderContacts();
});
$('#contactList').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-contact]');
  if (btn) openContactById(btn.dataset.contact).catch((err) => toast(err.message));
});
$('#btnCloseContact').addEventListener('click', closeContactSheet);
$('#btnDeleteContact').addEventListener('click', deleteContact);
$('#btnSaveContact').addEventListener('click', saveContact);
$('#contactPreview').addEventListener('click', () => {
  if (editingContact) $('#contactFile').click();
});
$('#contactFile').addEventListener('change', async (e) => {
  const file = e.target.files && e.target.files[0];
  e.target.value = '';
  if (!file || !editingContact) return;
  try {
    const data = await shrinkImage(file, 512);
    if (editingContact.id) {
      const { contact } = await api(`/api/contacts/${editingContact.id}/photo`, {
        method: 'POST',
        body: JSON.stringify({ data }),
      });
      editingContact = { ...contact, pendingPhoto: '' };
      await refreshContacts();
      await load();
    } else {
      editingContact.pendingPhoto = data;
      editingContact.style = 'photo';
    }
    applyContactPreview();
  } catch (err) {
    toast(err.message);
  }
});
$('#contactStyle').addEventListener('click', (e) => {
  const tab = e.target.closest('.styletab');
  if (!tab || !editingContact) return;
  if (tab.dataset.style === 'photo' && !contactPhotoUrl(editingContact)) {
    $('#contactFile').click();
    return;
  }
  editingContact.style = tab.dataset.style;
  applyContactPreview();
});
$('#contactSwatches').addEventListener('click', (e) => {
  const sw = e.target.closest('[data-ccolor]');
  if (!sw || !editingContact) return;
  editingContact.color = sw.dataset.ccolor;
  renderContactSwatches();
  applyContactPreview();
});
$('#cName').addEventListener('input', (e) => {
  if (!editingContact) return;
  editingContact.name = e.target.value;
  applyContactPreview();
});
$('#readAvatar').addEventListener('click', () => {
  const id = $('#readAvatar').dataset.contactId;
  if (id) openContactById(id).catch((err) => toast(err.message));
});

/* profil */
$('#meAvatar').addEventListener('click', openProfile);
$('#drawerAvatar').addEventListener('click', () => {
  app.classList.remove('is-drawer-open');
  openProfile();
});
$('#btnCloseProfile').addEventListener('click', closeProfile);
$('#btnSaveProfile').addEventListener('click', saveProfile);
$('#btnRemovePhoto').addEventListener('click', removePhoto);
$('#profilePreview').addEventListener('click', () => $('#avatarFile').click());
$('#avatarFile').addEventListener('change', (e) => {
  const file = e.target.files && e.target.files[0];
  if (file) uploadPhoto(file);
  e.target.value = '';
});
$('#swatches').addEventListener('click', (e) => {
  const sw = e.target.closest('[data-color]');
  if (!sw) return;
  selectedColor = sw.dataset.color;
  const preview = $('#profilePreview');
  if (!state.profile.photo) preview.style.background = selectedColor;
  renderSwatches();
});
$('#pName').addEventListener('input', (e) => {
  const computedInitials = initials(e.target.value);
  const field = $('#pInitials');
  if (field.dataset.auto) field.value = computedInitials;
  if (!state.profile.photo) $('#profilePreview').textContent = computedInitials;
});
$('#pInitials').addEventListener('input', (e) => {
  const field = $('#pInitials');
  field.dataset.auto = '';
  const value = e.target.value.toUpperCase();
  if (!state.profile.photo) $('#profilePreview').textContent = value || initials($('#pName').value);
});

$('#fTemplate').addEventListener('change', (e) => {
  const tpl = TEMPLATES.find((t) => t.name === e.target.value);
  if (!tpl) return;
  $('#fSender').value = tpl.sender;
  $('#fSubject').value = tpl.subject;
  $('#fBody').value = tpl.body;
  $('#fLabel').value = tpl.label;
});

$('#btnCompose').addEventListener('click', () => {
  const list = $('#fTemplate');
  if (list.options.length <= 1) {
    TEMPLATES.forEach((t) => list.add(new Option(t.name, t.name)));
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (readAction.open || readOptions.matches(':popover-open')) return;
  if (selMode) return exitSelection();
  if ($('#contactSheet').classList.contains('is-open')) return closeContactSheet();
  if ($('#contactsPanel').classList.contains('is-open')) return closeContacts();
  if ($('#profileSheet').classList.contains('is-open')) return closeProfile();
  if ($('#compose').classList.contains('is-open')) return closeCompose();
  if ($('#readPanel').classList.contains('is-open')) return closeRead();
  app.classList.remove('is-drawer-open');
});

/* --------------------------------------------------------------- search */

$('#search').addEventListener('input', (e) => {
  clearTimeout(searchTimer);
  const query = e.target.value.trim();
  if (query === state.query) return;
  if (!query) {
    state.query = '';
    load().catch((err) => toast(err.message));
    return;
  }
  searchTimer = setTimeout(() => {
    state.query = query;
    load().catch((err) => toast(err.message));
  }, 150);
});

/* ---------------------------------------------- rafraîchissement doux */

function refreshMail() {
  return load({ refresh: true }).catch(() => {});
}

setInterval(refreshMail, 20_000);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) refreshMail();
});

/* ----------------------------------------------------------------- boot */

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

load().catch((err) => {
  listEl.innerHTML = `<div class="empty"><strong>Connexion impossible</strong>${err.message}</div>`;
});

if ('EventSource' in window) {
  const deliveries = new EventSource('/api/deliveries');
  deliveries.addEventListener('open', refreshMail);
  deliveries.addEventListener('delivery', refreshMail);
}
