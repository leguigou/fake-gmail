/* Cinemail — logique cliente */

const $ = (sel) => document.querySelector(sel);
const app = $('#app');
const listEl = $('#list');
const listScroll = $('#listScroll');
const toastEl = $('#toast');

const AVATAR_COLORS = ['#1a73e8', '#c5221f', '#188038', '#e37400', '#8430ce', '#00838f', '#b3261e', '#5f6368'];

const state = {
  view: 'inbox',
  title: null,
  emails: [],
  counts: { inbox: 0, total: 0, scheduled: 0, starred: 0, trash: 0 },
  labelCounts: [],
  current: null,
  thread: [],
  search: null,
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

function dateInputValue(iso) {
  const date = new Date(iso);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

function updateReadDate(iso) {
  const date = $('#readDate');
  date.textContent = shortDate(iso, Date.parse(iso) > Date.now());
  date.title = longDate(iso);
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
  if (res.status === 401) {
    window.location.replace('/acces');
    throw new Error('Connexion expirée.');
  }
  if (!res.ok) {
    let msg = `Erreur ${res.status}`;
    try {
      const body = await res.json();
      if (body.blocked) window.location.replace('/acces');
      if (body.error) msg = body.error;
    } catch {}
    throw new Error(msg);
  }
  return res.json();
}

/* ---------------------------------------------------------------- rendu */

const STAR_OUTLINE = `<svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-star"/></svg>`;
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
  const conversation = selMode ? null : email.conversation;
  const count = conversation?.count || 1;
  const unread = conversation ? conversation.unread : !email.is_read;
  const dateIso = email.scheduled_at;
  const search = state.search;
  const pending = search ? Boolean(email.is_pending) : state.view === 'scheduled' || state.view === 'snoozed';
  const query = search?.query || '';
  const snippet = previewOf(email) || (conversation?.attachmentCount ? '(aucun message)' : '');
  const preview = `<span class="row__preview">${highlightSearch(snippet, query)}</span>`;
  const folder = pending ? (email.is_snoozed ? 'En attente' : 'Planifié')
    : ({ inbox: 'Boîte de réception', archive: 'Archives', trash: 'Corbeille' })[email.folder];
  const labels = [...new Set([...messageLabels(email), ...(conversation?.labels || [])])]
    .filter((label) => label !== 'Boîte de réception');
  if (!labels.length && search && folder) labels.push(folder);
  const labelChips = labels.slice(0, 2).map((label) =>
    `<span class="row__folder" title="${escapeHTML(label)}">${escapeHTML(label)}</span>`).join('');
  const sender = count > 1 ? conversationSenders(conversation.senders) : email.sender_name;
  return `
    <div class="row ${unread ? 'is-unread' : ''} ${sel.has(String(email.id)) ? 'is-selected' : ''}" data-id="${email.id}">
      ${avatarHTML(email.avatar, 'row__avatar')}
      <div class="row__check"><span><svg viewBox="0 0 24 24"><path d="M9.5 16.2 5.3 12l1.4-1.4 2.8 2.8 6-6L16.9 8.8l-7.4 7.4Z"/></svg></span></div>
      <div class="row__body">
        <div class="row__nameline">
          ${search ? '' : CHEV}
          <span class="row__name">${highlightSearch(sender, query)}</span>
          ${count > 1 ? `<span class="row__thread-count" aria-label="${count} messages">${count}</span>` : ''}
        </div>
        <span class="row__subject">${highlightSearch(count > 1 ? threadSubject(email.subject) : email.subject || '(sans objet)', query)}</span>
        ${labels.length
          ? `<div class="row__previewline">${preview}<span class="row__labels">${labelChips}${labels.length > 2
            ? `<span class="row__more-labels" aria-label="${labels.length - 2} autres libellés">+${labels.length - 2}</span>` : ''}</span></div>`
          : preview}
      </div>
      <div class="row__meta">
        <div class="row__dateline">
          <span class="row__date">${shortDate(dateIso, pending)}</span>
          ${
            pending
              ? '<svg class="row__clock" viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-clock"/></svg>'
              : `<span class="row__dot ${unread ? '' : 'row__dot--off'}"></span>`
          }
        </div>
        <button class="row__star ${email.is_starred ? 'is-on' : ''}" data-star="${email.id}" aria-label="Suivre">
          ${email.is_starred ? STAR_FILLED : STAR_OUTLINE}
        </button>
      </div>
      ${rowAttachmentChips(conversation)}
    </div>`;
}

function messageLabels(email) {
  return (email.labels || [email.label]).filter((label) => label && label !== 'Boîte de réception');
}

function renderReadLabels(email) {
  const labels = messageLabels(email);
  if (!labels.length) labels.push('Boîte de réception');
  $('#readLabels').innerHTML = labels.map((label) => `<span class="chip">${escapeHTML(label)}</span>`).join('');
}

function threadSubject(subject) {
  return subject.trim().replace(/^(re\s*:\s*)+/i, '') || '(sans objet)';
}

function conversationSenders(senders) {
  const me = state.me.trim().toLowerCase();
  const names = senders.map(({ name, email }) => email && email.trim().toLowerCase() === me
    ? 'moi' : name.trim().split(/\s+/)[0]);
  return names.length > 3 ? [names[0], '…', names.at(-1)].join(', ') : names.join(', ');
}

function rowAttachmentIcon(name) {
  if (/\.pdf$/i.test(name)) return '<span class="row__file-icon row__file-icon--pdf" aria-hidden="true">PDF</span>';
  if (/\.(?:docx?|docm|dotx?|dotm)$/i.test(name)) {
    return '<span class="row__file-icon row__file-icon--word" aria-hidden="true">W</span>';
  }
  return '<svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-paperclip"/></svg>';
}

function rowAttachmentChips(conversation) {
  if (!conversation?.attachments.length) return '';
  const { attachments, attachmentCount } = conversation;
  const remaining = attachmentCount - attachments.length;
  return `<div class="row__attachments">${attachments.map((file) => `<a class="row__attachment"
    href="/api/emails/${file.emailId}/attachments/${file.id}" download title="${escapeHTML(file.name)}">
      ${rowAttachmentIcon(file.name)}
      <span class="row__filename">${escapeHTML(file.name)}</span>
    </a>`).join('')}${remaining > 0
    ? `<button type="button" class="row__more-files" aria-label="Ouvrir le message pour voir ${remaining} fichier${remaining === 1 ? '' : 's'} de plus">+ ${remaining}</button>`
    : ''}</div>`;
}

function mailboxRows(emails) {
  if (selMode) return emails;
  const seen = new Set();
  return emails.filter((email) => {
    const id = email.conversation?.id;
    if (!id) return true;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

function escapeHTML(str) {
  return String(str ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function highlightSearch(text, query) {
  if (!query) return escapeHTML(text);
  const literal = query.replace(/[.*+?^$\x7b\x7d()|[\]\\]/g, '\\$&');
  return String(text ?? '').split(new RegExp(`(${literal})`, 'giu')).map((part, index) =>
    index % 2 ? `<mark>${escapeHTML(part)}</mark>` : escapeHTML(part)
  ).join('');
}

const EMPTY = {
  inbox: ['Boîte de réception vide', 'Créez votre premier message avec « Nouveau message ».'],
  scheduled: ['Aucun message planifié', 'Choisissez une date future dans le formulaire pour le voir ici.'],
  snoozed: ['Aucun message en attente', 'Les messages mis en attente réapparaissent à la date choisie.'],
  starred: ['Aucun message suivi', 'Touchez l’étoile d’un message pour le garder sous la main.'],
  trash: ['La corbeille est vide', 'Les messages supprimés apparaîtront ici.'],
  archive: ['Aucun message archivé', 'Les messages archivés sortent de la boîte de réception.'],
};

const CATEGORIES = {
  Promotions: {
    pill: '#81ca95',
    color: '#1e8e3e',
    svg: '<use href="#icon-promotions"/>',
  },
  'Réseaux sociaux': {
    pill: '#a8c7fa',
    color: '#1a73e8',
    svg: '<use href="#icon-contacts"/>',
  },
  Notifications: {
    pill: '#fdd663',
    color: '#e37400',
    svg: '<use href="#icon-info"/>',
  },
  Achats: {
    pill: '#d7bde9',
    color: '#8430ce',
    svg: '<use href="#icon-shopping"/>',
  },
};

function bundleHTML(label, items) {
  const cat = CATEGORIES[label];
  const unread = items.filter((m) => !m.is_read).length;
  const last = items[0];
  const badge = unread ? `${unread} nouveau${unread > 1 ? 'x' : ''}` : `${items.length} message${items.length > 1 ? 's' : ''}`;
  return `
    <button class="bundle" data-bundle="${escapeHTML(label)}">
      <svg class="bundle__icon" viewBox="0 0 24 24" aria-hidden="true" style="color:${cat.color}">${cat.svg}</svg>
      <span class="bundle__body">
        <span class="bundle__title">${escapeHTML(label)}</span>
        <span class="bundle__preview">${escapeHTML(last.sender_name)} - ${escapeHTML(last.subject)}</span>
      </span>
      <span class="bundle__pill" style="background:${cat.pill}">${badge}</span>
    </button>`;
}

const VIEW_TITLES = {
  inbox: 'Principale',
  scheduled: 'Planifiés',
  snoozed: 'En attente',
  starred: 'Messages suivis',
  trash: 'Corbeille',
  archive: 'Archives',
  all: 'Tous les messages',
  mail: 'Toutes les boîtes',
};

function formatCount(count) {
  return count > 99 ? '99+' : count ? String(count) : '';
}

function renderDrawer() {
  const container = $('#customLabels');
  const custom = state.labelCounts.filter((entry) => entry.custom).map((entry) => entry.label)
    .sort((a, b) => a.localeCompare(b, 'fr'));
  if (custom.length !== container.children.length
      || custom.some((label, index) => container.children[index].dataset.drawer !== `label:${label}`)) {
    container.innerHTML = custom.map((label) => {
      const name = escapeHTML(label);
      return `<button class="navitem" type="button" data-drawer="label:${name}" title="${name}">
        <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-label"/></svg>
        <span class="navitem__label">${name}</span><span class="navitem__count" data-label-count="${name}"></span>
      </button>`;
    }).join('');
  }
  const labels = new Map(state.labelCounts.map((entry) => [entry.label, entry]));
  const current = state.title ? `label:${state.title}` : state.view;
  document.querySelectorAll('#drawer [data-drawer]').forEach((item) => {
    const active = item.dataset.drawer === current;
    item.classList.toggle('is-active', active);
    if (active) item.setAttribute('aria-current', 'true');
    else item.removeAttribute('aria-current');

    const count = item.querySelector('.navitem__count');
    if (!count) return;
    const { category, labelCount, count: view } = count.dataset;
    const value = category ? labels.get(category)?.inbox_unread
      : labelCount ? labels.get(labelCount)?.total
        : state.counts[view];
    count.textContent = category && value ? `${formatCount(value)} nouv.` : formatCount(value);
    count.hidden = !value;
  });
}

function availableLabels(current = '') {
  const names = new Set(state.labelCounts.map((entry) => entry.label));
  names.delete('Boîte de réception');
  if (current && current !== 'Boîte de réception') names.add(current);
  return ['Boîte de réception', ...[...names].sort((a, b) => a.localeCompare(b, 'fr'))];
}

function emailsForSearch() {
  const { query, filters, emails } = state.search;
  const { label, from, to, attachment, date, unread, calendar } = filters;
  const [start, end] = searchDateBounds(date);
  const q = query.toLowerCase();
  return emails.filter((email) => {
    if (label ? !label.some((key) => matchesSearchLabel(email, key)) : email.is_pending) return false;
    if (from && !matchesSearchPerson(email.sender_email, email.sender_name, from)) return false;
    if (to && !matchesSearchPerson(email.recipient, '', to)) return false;
    if (unread && email.is_read) return false;
    const time = Date.parse(email.scheduled_at);
    if (time < start || time >= end) return false;
    if (attachment || calendar) {
      const extensions = (email.attachment_names || []).map((name) => /\.([^.]+)$/.exec(name)?.[1].toLowerCase() || '');
      if (calendar && extensions.some((ext) => ['ics', 'ical', 'ifb', 'vcs'].includes(ext))) return false;
      if (attachment && !attachment.some((kind) =>
        kind === 'any' ? email.has_attachments : extensions.some((ext) => ATTACHMENT_FILTERS[kind].extensions.includes(ext))
      )) return false;
    }
    return !q || [email.sender_name, email.sender_email, email.recipient, email.subject, email.body]
      .join(' ').toLowerCase().includes(q);
  });
}

function matchesSearchLabel(email, key) {
  if (key === 'scheduled' || key === 'snoozed') {
    return Boolean(email.is_pending) && Boolean(email.is_snoozed) === (key === 'snoozed');
  }
  if (email.is_pending) return false;
  if (key === 'starred') return email.is_starred && email.folder !== 'trash';
  if (key === 'mail') return email.folder !== 'trash';
  if (key.startsWith('folder:')) return email.folder === key.slice(7);
  return (email.labels || [email.label]).includes(key.slice(6));
}

function matchesSearchPerson(addresses, name, value) {
  const query = value.toLowerCase();
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(query)) {
    return addresses.split(/[;,]/).some((address) => address.trim().toLowerCase() === query);
  }
  return foldSearchText(`${name} ${addresses}`).includes(foldSearchText(query));
}

function addressOptions(emails, query) {
  const matches = new Map();
  const q = query.toLowerCase();
  function add(value, name = '') {
    for (const address of value.split(/[;,]/).map((part) => part.trim())) {
      const key = address.toLowerCase();
      if (key.includes('@') && (key.includes(q) || name.toLowerCase().includes(q))) {
        if (!matches.has(key)) matches.set(key, address);
      }
    }
  }
  for (const email of emails) {
    if (email.is_pending) continue;
    add(email.sender_email, email.sender_name);
    add(email.recipient);
  }
  return [...matches.values()];
}

function renderSearch() {
  const { query, filters, ready, failed, submitted } = state.search;
  if (!query && !Object.values(filters).some(Boolean)) {
    listEl.replaceChildren();
    return;
  }
  if (!ready) {
    listEl.innerHTML = failed
      ? `<div class="empty"><strong>Recherche indisponible</strong>${searchRetryButton()}</div>`
      : '<div class="empty">Recherche en cours…</div>';
    return;
  }
  const matches = emailsForSearch();
  const addresses = query && !submitted ? addressOptions(matches, query).slice(0, 6) : [];
  const suggestions = addresses.length ? `<ul class="search-suggestions" aria-label="Suggestions d’adresses">${addresses.map((address) =>
    `<li><button class="search-suggestion" type="button" data-search-address="${escapeHTML(address)}">
      <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-search-person"/></svg>
      <span>${escapeHTML(address)}</span>
    </button></li>`
  ).join('')}</ul>` : '';
  listEl.innerHTML = suggestions + (matches.length
    ? `<h2 class="search-results-title">${submitted ? 'Résultats' : 'Résultats rapides'}</h2>${mailboxRows(matches).map(rowHTML).join('')}`
    : `<section class="search-empty">
        <img src="/icons/search-empty.webp" width="146" height="146" alt="">
        <h2>Aucune correspondance</h2>
        <p>Effectuez une autre recherche</p>
        ${searchRetryButton()}
      </section>`);
}

function searchRetryButton() {
  return `<button class="iconbtn search-retry" type="button" aria-label="Relancer la recherche">
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M20 11a8 8 0 1 0-2.1 6.4m2.1-10.9V11h-4.5" fill="none" stroke="currentColor"
        stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  </button>`;
}

function renderFolder() {
  const emails = state.emails;
  let bundles = '';
  const bundled = new Set();
  if (state.view === 'inbox' && !state.title) {
    const groups = new Map();
    for (const m of state.emails) {
      if (!m.label || m.label === 'Boîte de réception') continue;
      if (!Object.hasOwn(CATEGORIES, m.label)) continue;
      if (!groups.has(m.label)) groups.set(m.label, []);
      groups.get(m.label).push(m);
    }
    for (const label of groups.keys()) bundled.add(label);
    bundles = [...groups.entries()].map(([label, items]) => bundleHTML(label, items)).join('');
  }
  const visible = mailboxRows(bundled.size ? emails.filter((m) => !bundled.has(m.label)) : emails);

  if (!visible.length && !bundles) {
    const [title, sub] = state.title ? ['Aucun message', 'Les messages associés à ce libellé apparaîtront ici.']
      : EMPTY[state.view] || EMPTY.inbox;
    listEl.innerHTML = `<div class="empty"><strong>${title}</strong>${sub}</div>`;
  } else {
    listEl.innerHTML = bundles + visible.map(rowHTML).join('');
  }
}

function render() {
  if (state.search) renderSearch();
  else renderFolder();
  const badge = $('#navBadge');
  const unread = state.counts.primary ?? state.counts.inbox;
  badge.textContent = formatCount(unread);
  badge.hidden = !unread;

  document.querySelectorAll('.tab').forEach((tab) => {
    tab.classList.toggle('is-active', tab.dataset.tab === state.view);
  });
  $('#viewTitle').textContent = state.title || VIEW_TITLES[state.view] || 'Principale';
  renderDrawer();
}

/* ---------------------------------------------------------------- data */

let stateRequest = 0;
let loadedView;

async function load({ refresh = false } = {}) {
  const { view, title, search } = state;
  const request = ++stateRequest;
  const upcoming = includesUpcoming(search);
  const viewKey = JSON.stringify([view, title, Boolean(search), upcoming]);
  const apiView = search || title ? 'search' : view;
  let data;
  try {
    data = await api(`/api/state?view=${encodeURIComponent(apiView)}${upcoming ? '&upcoming=1' : ''}`);
  } catch (err) {
    if (request === stateRequest) throw err;
    return;
  }
  if (request !== stateRequest) return;

  const inboxCategory = title !== 'Achats' && Object.hasOwn(CATEGORIES, title);
  const emails = title && !search
    ? data.emails.filter((m) => (m.labels || [m.label]).includes(title) && (inboxCategory ? m.folder === 'inbox' : m.folder !== 'trash'))
    : data.emails;
  const labelCounts = data.labelCounts || [];
  const sameView = loadedView === viewKey;
  const newMail = refresh && sameView && view === 'inbox' && !title && !search
    && emails.some((email) => !state.emails.some((previous) => previous.id === email.id));
  const changed = !sameView || JSON.stringify(data.counts) !== JSON.stringify(state.counts)
    || JSON.stringify(labelCounts) !== JSON.stringify(state.labelCounts)
    || Boolean(search && !search.ready)
    || JSON.stringify(emails) !== JSON.stringify(search?.emails || state.emails);
  loadedView = viewKey;
  if (search) Object.assign(search, { emails, ready: true, failed: false });
  else state.emails = emails;
  state.counts = data.counts;
  state.labelCounts = labelCounts;
  if (data.profile && (!refresh || !sameView)) {
    state.profile = data.profile;
    state.me = data.profile.email || state.me;
    applyProfile();
  }
  if (!refresh || changed) render();
  if (newMail) toast('Nouveau message reçu');
}

function navigate(view, title = null) {
  resetSearch();
  state.view = view;
  state.title = title;
  listScroll.scrollTop = 0;
  resetMailHeader();
  return load();
}

let readRequest = 0;

function renderReadThread() {
  const current = state.current;
  const thread = state.thread.sort((a, b) => a.scheduled_at.localeCompare(b.scheduled_at) || a.id - b.id);
  const index = thread.findIndex((email) => email.id === current.id);
  const root = thread.find((email) => email.id === (current.thread_id ?? current.id)) || thread[0];
  $('#readSubject').textContent = thread.length > 1 ? threadSubject(root.subject) : current.subject || '(sans objet)';
  function summary(email) {
    return `<button class="thread-card" type="button" data-thread-email="${email.id}" aria-expanded="false">
      ${avatarHTML(email.avatar, 'avatar thread-card__avatar')}
      <span class="thread-card__content">
        <span class="thread-card__heading">
          <strong>${escapeHTML(email.sender_name)}</strong>
          ${email.has_attachments ? '<svg viewBox="0 0 24 24" aria-label="Pièce jointe"><use href="#icon-paperclip"/></svg>' : ''}
          <span class="thread-card__date" title="${escapeHTML(longDate(email.scheduled_at))}">${escapeHTML(shortDate(email.scheduled_at))}</span>
        </span>
        <span class="thread-card__preview">${escapeHTML(previewOf(email) || email.subject)}</span>
      </span>
    </button>`;
  }
  $('#readThreadEarlier').innerHTML = thread.slice(0, index).map(summary).join('');
  $('#readThreadLater').innerHTML = thread.slice(index + 1).map(summary).join('');
}

async function openEmail(id, { fromThread = false } = {}) {
  const request = ++readRequest;
  const data = await api(`/api/emails/${id}`);
  if (request !== readRequest) return;
  const email = data.email;
  state.current = email;
  state.thread = data.thread?.length ? data.thread : [email];
  state.counts = data.counts;

  applyAvatar($('#readAvatar'), email.avatar);
  $('#readAvatar').dataset.contactId = (email.avatar && email.avatar.contactId) || '';

  renderReadThread();
  $('#readSender').textContent = email.sender_name;
  $('#readSender').title = email.sender_email || '';
  $('#readTo').textContent =
    email.recipient && email.recipient.toLowerCase() !== state.me.toLowerCase()
      ? email.recipient
      : 'moi';
  updateReadDate(email.scheduled_at);
  $('#readBody').textContent = email.body || '';
  renderReadAttachments(email);
  renderReadLabels(email);
  $('#readVerified').style.display = email.verified ? '' : 'none';

  const star = $('#readStar');
  star.classList.toggle('is-on', !!email.is_starred);
  star.innerHTML = email.is_starred ? STAR_FILLED : STAR_OUTLINE;

  $('#readPanel').classList.add('is-open');
  if (fromThread) {
    $('#readMessage').focus({ preventScroll: true });
    $('#readMessage').scrollIntoView({ block: 'nearest' });
  } else {
    $('#readPanel').querySelector('.read__scroll').scrollTop = 0;
  }
  render();
}

function closeRead() {
  readRequest++;
  const options = $('#readOptions');
  if (options.matches(':popover-open')) options.hidePopover();
  $('#readPanel').classList.remove('is-open');
}

/* ------------------------------------------------------------- actions */

async function toggleStar(id) {
  const emails = state.search?.emails || state.emails;
  const email = emails.find((e) => String(e.id) === String(id)) || state.current;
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
  if (state.current?.id === id) {
    Object.assign(state.current, email);
    if ('scheduled_at' in payload) {
      state.thread = state.thread.map((message) => message.id === id ? { ...message, scheduled_at: email.scheduled_at } : message);
      updateReadDate(email.scheduled_at);
      renderReadThread();
    }
  }
  await load();
}

const readOptions = $('#readOptions');
const readAction = $('#readAction');
const readActionDate = $('#readActionDate');
const readActionChoice = $('#readActionChoice');
const readActionLabels = $('#readActionLabels');
const readLabelChoices = $('#readLabelChoices');
const readActionError = $('#readActionError');
const readActionSubmit = $('#readActionSubmit');

const READ_ACTIONS = {
  move: { title: 'Déplacer vers', field: 'Dossier', submit: 'Déplacer' },
  label: { title: 'Ajouter un libellé', field: 'Libellé', submit: 'Appliquer' },
  date: { title: 'Modifier la date et l’heure', field: 'Date et heure du message', submit: 'Enregistrer' },
  snooze: { title: 'Mettre en attente', field: 'Replacer dans la boîte de réception le', submit: 'Mettre en attente' },
};

const MAIL_FOLDERS = [
  ['inbox', 'Boîte de réception'],
  ['archive', 'Archives'],
  ['trash', 'Corbeille'],
];

function openReadAction(action) {
  const { title, field, submit } = READ_ACTIONS[action];
  const usesDate = action === 'date' || action === 'snooze';
  const usesLabels = action === 'label';
  readAction.dataset.action = action;
  $('#readActionTitle').textContent = title;
  readActionSubmit.textContent = submit;
  $('#readActionChoiceLabel').textContent = usesDate ? '' : field;
  $('#readActionDateLabel').textContent = usesDate ? field : '';
  $('#readActionChoiceField').hidden = readActionChoice.disabled = usesDate || usesLabels;
  $('#readActionDateField').hidden = readActionDate.disabled = !usesDate;
  readActionLabels.hidden = readActionLabels.disabled = !usesLabels;
  readActionDate.value = action === 'date' ? dateInputValue(state.current.scheduled_at) : '';
  readActionDate.setCustomValidity('');
  readActionError.hidden = true;
  if (action === 'move') {
    readActionChoice.replaceChildren(...MAIL_FOLDERS.map(([value, name]) => new Option(name, value)));
    readActionChoice.value = state.current.folder;
  }
  if (usesLabels) {
    const assigned = messageLabels(state.current);
    const choices = [...new Set([...assigned, ...availableLabels().slice(1)])];
    readLabelChoices.innerHTML = choices.map((name) =>
      `<label><input type="checkbox" name="label" value="${escapeHTML(name)}"${assigned.includes(name) ? ' checked' : ''}>
        <span>${escapeHTML(name)}</span></label>`).join('');
  }
  readAction.showModal();
  (usesDate ? readActionDate : usesLabels ? readLabelChoices.querySelector('input') : readActionChoice)?.focus();
}

readOptions.addEventListener('click', (e) => {
  const button = e.target.closest('button');
  if (!button) return;
  readOptions.hidePopover();
  if (!state.current || !button.value) return;
  if (button.value === 'print') return window.print();
  if (button.value === 'edit') {
    const email = state.current;
    return openCompose({ edit: email, subject: email.subject, body: email.body, attachments: email.attachments });
  }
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
  if (action === 'label') payload = { labels: new FormData(e.currentTarget).getAll('label') };
  if (action === 'date' || action === 'snooze') {
    const date = new Date(readActionDate.value);
    const now = Date.now();
    const future = date.getTime() > now;
    if (Number.isNaN(date.getTime()) || (action === 'snooze' && !future)) {
      readActionDate.setCustomValidity(action === 'snooze'
        ? 'Choisissez une date et une heure futures.'
        : 'Choisissez une date et une heure valides.');
      readActionDate.reportValidity();
      return;
    }
    if (action === 'date' && readActionDate.value === dateInputValue(state.current.scheduled_at)) {
      readAction.close();
      return;
    }
    const staysSnoozed = future && state.current.is_snoozed && Date.parse(state.current.scheduled_at) > now;
    payload = action === 'snooze'
      ? { folder: 'inbox', scheduled_at: date.toISOString(), is_snoozed: true }
      : { scheduled_at: date.toISOString(), is_snoozed: Boolean(staysSnoozed) };
  }
  readActionSubmit.disabled = $('#readActionCancel').disabled = true;
  readActionError.hidden = true;
  try {
    await patchCurrent(payload);
    readAction.close();
    if (action === 'label') {
      renderReadLabels(state.current);
      toast('Libellés mis à jour');
    } else if (action === 'date') {
      toast('Date et heure mises à jour');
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
  setDrawer(false);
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
let draftReplyTo = null;
let draftEdit = null;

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
  $('#draftAttachments').hidden = !draftAttachments.length;
  $('#btnAttach').classList.toggle('has-files', Boolean(draftAttachments.length));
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

const compose = $('#compose');
const composeOptions = $('#composeOptions');
const recipientField = $('#fRecipient');
const composeRecipients = $('#composeRecipients');
let composeContacts = [];

function draftSenderAddress(name) {
  const localPart = foldSearchText(name).replace(/[^a-z0-9]+/g, '.').replace(/^\.|\.$/g, '');
  return localPart ? `${localPart}@cinema.fr` : '';
}

function updateComposeSender() {
  $('#composeSenderValue').textContent = $('#fSenderEmail').value.trim() || draftSenderAddress($('#fSender').value);
}

function showComposeSender(open) {
  $('#composeSenderFields').hidden = !open;
  $('#btnComposeSender').setAttribute('aria-expanded', String(open));
}

function showComposeSetting(field) {
  const settings = $('#composeSettings');
  const inputs = { template: $('#fTemplate'), label: $('#fLabel'), date: $('#fDate') };
  settings.hidden = !field;
  $('#btnComposeTemplate').setAttribute('aria-expanded', String(field === 'template'));
  for (const row of settings.querySelectorAll('[data-compose-field]')) row.hidden = row.dataset.composeField !== field;
  if (field) {
    settings.scrollIntoView({ block: 'nearest' });
    inputs[field].focus();
  }
}

function renderComposeContacts() {
  const suggestions = $('#composeSuggestions');
  const list = $('#composeContactList');
  const editing = compose.classList.contains('is-open') && composeRecipients.contains(document.activeElement);
  const query = recipientField.value.trim();
  const directory = mailContacts(state.emails, composeContacts, 'compose');
  const unique = new Set([...directory.recent, ...directory.contacts]);
  const contacts = query
    ? [...unique].filter((contact) => foldSearchText(`${contact.name} ${contact.email}`).includes(foldSearchText(query))).slice(0, 8)
    : [...unique].slice(0, 10);
  suggestions.hidden = !editing || !contacts.length;
  $('#btnComposeRecipients').setAttribute('aria-expanded', String(!suggestions.hidden));
  if (suggestions.hidden) return;
  list.className = query ? 'compose__contact-list--rows' : 'compose__contact-list--cards';
  list.innerHTML = query ? contacts.map((contact) => contactChoice(contact, 'data-compose-address', query)).join('')
    : contacts.map((contact) => `<button class="compose__contact-card" type="button" data-compose-address="${escapeHTML(contact.email)}" aria-label="${escapeHTML(contact.name)}">
      ${avatarHTML(contact.avatar, 'avatar')}
      <span>${escapeHTML(contact.name)}</span>
    </button>`).join('');
}

$('#btnComposeSender').addEventListener('click', () => {
  const open = $('#composeSenderFields').hidden;
  showComposeSender(open);
  if (open) $('#fSender').focus();
});
$('#fSender').addEventListener('input', updateComposeSender);
$('#fSenderEmail').addEventListener('input', updateComposeSender);
$('#btnComposeTemplate').addEventListener('click', () => showComposeSetting('template'));
$('#btnComposeRecipients').addEventListener('click', () => recipientField.focus());
composeOptions.addEventListener('click', (event) => {
  const option = event.target.closest('[data-compose-setting]');
  if (!option) return;
  composeOptions.hidePopover();
  showComposeSetting(option.dataset.composeSetting);
});
recipientField.addEventListener('focus', renderComposeContacts);
recipientField.addEventListener('input', renderComposeContacts);
recipientField.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' || event.isComposing) return;
  event.preventDefault();
  $('#fSubject').focus();
});
composeRecipients.addEventListener('focusout', (event) => {
  if (composeRecipients.contains(event.relatedTarget)) return;
  $('#composeSuggestions').hidden = true;
  $('#btnComposeRecipients').setAttribute('aria-expanded', 'false');
});
$('#composeContactList').addEventListener('pointerdown', (event) => {
  if (event.target.closest('[data-compose-address]')) event.preventDefault();
});
$('#composeContactList').addEventListener('click', (event) => {
  const choice = event.target.closest('[data-compose-address]');
  if (!choice) return;
  recipientField.value = choice.dataset.composeAddress;
  $('#fSubject').focus();
});

function openCompose(prefill = {}) {
  draftEdit = prefill.edit ?? null;
  const editing = Boolean(draftEdit);
  compose.classList.toggle('is-editing', editing);
  compose.setAttribute('aria-label', editing ? 'Modifier le message' : 'Nouveau message');
  $('#composeEditTitle').hidden = !editing;
  $('.compose__save-label').hidden = !editing;
  $('#fSender').value = prefill.sender ?? state.profile.name;
  $('#fSenderEmail').value = prefill.senderEmail ?? (prefill.sender ? draftSenderAddress(prefill.sender) : state.profile.email);
  recipientField.value = prefill.recipient ?? '';
  $('#fSubject').value = prefill.subject ?? '';
  $('#fBody').value = prefill.body ?? '';
  const label = prefill.label ?? 'Boîte de réception';
  const labels = $('#fLabel');
  labels.replaceChildren(...availableLabels(label).map((name) => new Option(name)));
  labels.value = label;
  $('#fTemplate').value = '';
  $('#fDate').value = '';
  draftAttachments = [...(prefill.attachments || [])];
  draftReplyTo = prefill.replyTo ?? null;
  showComposeSender(false);
  showComposeSetting(null);
  updateComposeSender();
  renderDraftAttachments();
  updateSendLabel();
  compose.classList.add('is-open');
  compose.querySelector('.compose__scroll').scrollTop = 0;
  if (editing) {
    $('#composeEditTitle').focus({ preventScroll: true });
    return;
  }
  (prefill.subject && prefill.recipient ? $('#fBody') : recipientField).focus({ preventScroll: true });
  api('/api/contacts').then(({ contacts }) => {
    composeContacts = contacts;
    if (document.activeElement === recipientField) renderComposeContacts();
  }).catch(() => {}); // Les adresses des messages restent disponibles.
}

function closeCompose() {
  if ($('#btnSend').disabled) return;
  if (composeOptions.matches(':popover-open')) composeOptions.hidePopover();
  if (compose.contains(document.activeElement)) document.activeElement.blur();
  compose.classList.remove('is-open');
  $('#composeSuggestions').hidden = true;
  draftAttachments = [];
  draftReplyTo = null;
  if (draftEdit && $('#readPanel').classList.contains('is-open')) {
    $('#readPanel [popovertarget="readOptions"]').focus({ preventScroll: true });
  }
  draftEdit = null;
}

function updateSendLabel() {
  const send = $('#btnSend');
  if (send.disabled) return;
  const value = $('#fDate').value;
  const future = value && new Date(value).getTime() > Date.now();
  send.title = draftEdit ? 'Enregistrer' : future ? 'Planifier' : 'Envoyer';
  send.setAttribute('aria-label', send.title);
  $('#composeSendIcon').setAttribute('href', future ? '#icon-scheduled' : '#icon-send');
}

async function submitCompose() {
  const send = $('#btnSend');
  if (send.disabled) return;
  const sender = $('#fSender').value.trim();
  const senderField = $('#fSenderEmail');
  const senderEmail = senderField.value.trim() || draftSenderAddress(sender);
  const recipient = recipientField.value.trim();
  const subject = $('#fSubject').value.trim();
  const body = $('#fBody').value;
  const label = $('#fLabel').value;
  const when = $('#fDate').value;
  const replyTo = draftReplyTo;
  const edit = draftEdit;

  if (!subject || (!edit && !sender)) {
    toast(edit ? 'L’objet du message est requis.' : 'Il manque l’expéditeur ou l’objet');
    $('#fSubject').focus();
    return;
  }
  if (!edit && !senderField.validity.valid) {
    showComposeSender(true);
    senderField.reportValidity();
    return;
  }
  if (!edit && !recipientField.reportValidity()) return;

  const changes = {};
  const originalFiles = edit?.attachments || [];
  const filesChanged = Boolean(edit) && (draftAttachments.length !== originalFiles.length
    || draftAttachments.some((file, index) => file.id !== originalFiles[index].id));
  if (edit) {
    if (subject !== edit.subject) changes.subject = subject;
    if (body !== (edit.body || '')) changes.body = body;
    if (!filesChanged && !Object.keys(changes).length) return closeCompose();
  }

  let iso = when ? new Date(when) : new Date();
  if (Number.isNaN(iso.getTime()) || iso.getTime() < Date.now() - 60_000) iso = new Date();

  send.disabled = true;
  $('#btnAttach').disabled = true;
  $('#draftAttachments').inert = true;
  send.setAttribute('aria-label', 'Enregistrement…');
  let editedEmail;
  try {
    if (edit) {
      if (filesChanged) changes.attachments = await Promise.all(draftAttachments.map(encodeAttachment));
      ({ email: editedEmail } = await api(`/api/emails/${edit.id}`, {
        method: 'PATCH',
        body: JSON.stringify(changes),
      }));
    } else {
      const attachments = await Promise.all(draftAttachments.map(encodeAttachment));
      await api('/api/emails', {
        method: 'POST',
        body: JSON.stringify({
          sender_name: sender,
          sender_email: senderEmail,
          recipient,
          subject,
          body,
          label,
          scheduled_at: iso.toISOString(),
          reply_to: replyTo ?? undefined,
          attachments,
        }),
      });
    }
  } catch (err) {
    toast(err.message);
    return;
  } finally {
    send.disabled = false;
    $('#btnAttach').disabled = false;
    $('#draftAttachments').inert = false;
    updateSendLabel();
  }
  closeCompose();
  if (editedEmail) {
    if (state.current?.id === editedEmail.id) {
      state.current = editedEmail;
      state.thread = state.thread.map((message) => message.id === editedEmail.id
        ? { ...message, ...editedEmail, has_attachments: editedEmail.attachments.length > 0 } : message);
      $('#readBody').textContent = editedEmail.body || '';
      renderReadThread();
      renderReadAttachments(editedEmail);
    }
    toast('Message modifié');
    await load().catch((err) => toast(err.message));
    return;
  }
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
  resetMailHeader();
  render();
  updateSelBar();
  if (navigator.vibrate) navigator.vibrate(12);
}

function exitSelection() {
  selMode = false;
  sel.clear();
  app.classList.remove('is-selecting');
  resetMailHeader();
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
  const total = (state.search ? emailsForSearch() : state.emails).length;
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

const drawer = $('#drawer');
const createLabelDialog = $('#createLabelDialog');
const labelName = $('#labelName');
const createLabelError = $('#createLabelError');
const saveLabel = $('#saveLabel');
const cancelCreateLabel = $('#cancelCreateLabel');
let drawerSwipe = null;

function resetDrawerSwipe() {
  drawerSwipe = null;
  app.classList.remove('is-drawer-dragging');
  app.style.removeProperty('--drawer-offset');
  app.style.removeProperty('--drawer-opacity');
}

function setDrawer(open) {
  const menu = $('#btnMenu');
  const restoreFocus = drawer.contains(document.activeElement);
  resetDrawerSwipe();
  app.classList.toggle('is-drawer-open', open);
  menu.setAttribute('aria-expanded', String(open));
  drawer.inert = !open;
  if (open) (drawer.querySelector('[aria-current="true"]') || drawer.querySelector('button')).focus();
  else if (restoreFocus) menu.focus({ preventScroll: true });
}

$('#btnMenu').addEventListener('click', () => setDrawer(!app.classList.contains('is-drawer-open')));
$('#btnCreateLabel').addEventListener('click', () => {
  setDrawer(false);
  $('#createLabelForm').reset();
  createLabelError.hidden = true;
  saveLabel.disabled = true;
  createLabelDialog.showModal();
});
labelName.addEventListener('input', () => {
  createLabelError.hidden = true;
  saveLabel.disabled = !labelName.value.trim();
});
cancelCreateLabel.addEventListener('click', () => createLabelDialog.close());
createLabelDialog.addEventListener('cancel', (event) => {
  if (cancelCreateLabel.disabled) event.preventDefault();
});
$('#createLabelForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (saveLabel.disabled) return;
  saveLabel.disabled = cancelCreateLabel.disabled = true;
  labelName.readOnly = true;
  createLabelError.hidden = true;
  try {
    const data = await api('/api/labels', { method: 'POST', body: JSON.stringify({ name: labelName.value }) });
    state.labelCounts = data.labelCounts;
    renderDrawer();
    createLabelDialog.close();
    toast('Libellé créé');
    refreshMail();
  } catch (error) {
    createLabelError.textContent = error.message;
    createLabelError.hidden = false;
    labelName.focus();
  } finally {
    labelName.readOnly = cancelCreateLabel.disabled = false;
    saveLabel.disabled = !labelName.value.trim();
  }
});
$('#scrim').addEventListener('click', () => {
  setDrawer(false);
  closeCompose();
});

drawer.addEventListener('pointerdown', (event) => {
  if (event.pointerType !== 'touch' || !event.isPrimary || drawer.inert) return;
  drawerSwipe = { id: event.pointerId, x: event.clientX, y: event.clientY, distance: 0, dragging: false };
});

drawer.addEventListener('pointermove', (event) => {
  if (drawerSwipe?.id !== event.pointerId) return;
  const left = drawerSwipe.x - event.clientX;
  const vertical = Math.abs(drawerSwipe.y - event.clientY);
  if (!drawerSwipe.dragging) {
    if (Math.max(Math.abs(left), vertical) < 10) return;
    if (left <= vertical) {
      drawerSwipe = null;
      return;
    }
    drawer.setPointerCapture(event.pointerId);
    app.classList.add('is-drawer-dragging');
    drawerSwipe.dragging = true;
    drawerSwipe.width = drawer.offsetWidth;
  }
  drawerSwipe.distance = Math.max(0, Math.min(left, drawerSwipe.width));
  app.style.setProperty('--drawer-offset', `${-drawerSwipe.distance}px`);
  app.style.setProperty('--drawer-opacity', 1 - drawerSwipe.distance / drawerSwipe.width);
});

function finishDrawerSwipe(event) {
  if (drawerSwipe?.id !== event.pointerId) return;
  const close = event.type === 'pointerup' && drawerSwipe.distance >= 64;
  if (close) setDrawer(false);
  else resetDrawerSwipe();
}

drawer.addEventListener('pointerup', finishDrawerSwipe);
drawer.addEventListener('pointercancel', finishDrawerSwipe);

$('#tabs').addEventListener('click', () => {
  if (state.view !== 'inbox' || state.title || $('#search').value) {
    navigate('inbox').catch((err) => toast(err.message));
  }
});

drawer.addEventListener('click', (e) => {
  const item = e.target.closest('[data-drawer]');
  if (!item) return;
  setDrawer(false);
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
listScroll.addEventListener('scroll', cancelPress);
listEl.addEventListener('contextmenu', (e) => {
  if (e.target.closest('.row')) e.preventDefault();
});

listEl.addEventListener('click', async (e) => {
  if (e.target.closest('.row__attachment')) return;
  if (state.search && e.target.closest('.search-retry')) {
    const search = state.search;
    search.ready = false;
    search.failed = false;
    renderSearch();
    try {
      await load();
    } catch {
      if (state.search !== search) return;
      search.failed = true;
      renderSearch();
    }
    if (state.search === search && document.activeElement === document.body) {
      listEl.querySelector('.search-retry')?.focus({ preventScroll: true });
    }
    return;
  }
  const suggestion = e.target.closest('[data-search-address]');
  if (suggestion && state.search && !selMode) {
    $('#search').value = suggestion.dataset.searchAddress;
    submitSearch();
    return;
  }
  const bundle = e.target.closest('[data-bundle]');
  if (bundle && !selMode) {
    try {
      await navigate('inbox', bundle.dataset.bundle);
      listScroll.scrollTop = 0;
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

$('#readPanel').addEventListener('click', (event) => {
  const message = event.target.closest('[data-thread-email]');
  if (message) openEmail(message.dataset.threadEmail, { fromThread: true }).catch((err) => toast(err.message));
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

function replyCurrent() {
  const m = state.current;
  if (!m) return;
  openCompose({
    recipient: m.sender_email || state.me,
    subject: /^re\s*:/i.test(m.subject) ? m.subject : `Re: ${m.subject}`,
    label: m.label,
    replyTo: m.id,
  });
}

$('#btnReply').addEventListener('click', replyCurrent);
$('#btnReplyFromMessage').addEventListener('click', replyCurrent);

$('#btnForward').addEventListener('click', () => {
  const m = state.current;
  if (!m) return;
  openCompose({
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
  const emails = state.search ? emailsForSearch() : state.emails;
  if (sel.size >= emails.length) {
    sel.clear();
    render();
    exitSelection();
    return;
  }
  emails.forEach((m) => sel.add(String(m.id)));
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
  setDrawer(false);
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
  $('#fSenderEmail').value = draftSenderAddress(tpl.sender);
  updateComposeSender();
  $('#fSubject').value = tpl.subject;
  $('#fBody').value = tpl.body;
  $('#fLabel').value = tpl.label;
  showComposeSetting(null);
  $('#fBody').focus({ preventScroll: true });
});

TEMPLATES.forEach((template) => $('#fTemplate').add(new Option(template.name, template.name)));

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (readAction.open || createLabelDialog.open || readOptions.matches(':popover-open') || composeOptions.matches(':popover-open') || $('#searchFilterDialog').open) return;
  if (selMode) return exitSelection();
  if ($('#contactSheet').classList.contains('is-open')) return closeContactSheet();
  if ($('#contactsPanel').classList.contains('is-open')) return closeContacts();
  if ($('#profileSheet').classList.contains('is-open')) return closeProfile();
  if ($('#compose').classList.contains('is-open')) return closeCompose();
  if ($('#readPanel').classList.contains('is-open')) return closeRead();
  if (state.search) return closeSearch();
  setDrawer(false);
});

/* --------------------------------------------------------------- search */

const searchInput = $('#search');
const searchFilters = $('#searchFilters');
const filterDialog = $('#searchFilterDialog');
const pickerInput = $('#searchFilterInput');
const pickerItems = $('#searchFilterItems');
const pickerDates = $('#searchFilterDates');
const SEARCH_FILTERS = {
  label: { title: 'Libellés' },
  from: { title: 'De' },
  to: { title: 'À' },
  attachment: { title: 'Pièce jointe' },
  date: { title: 'Date' },
  unread: { title: 'Non lu' },
  calendar: { title: 'Exclure notifications d’agenda' },
};
const SYSTEM_SEARCH_LABELS = [
  ['starred', 'Messages suivis', 'star'],
  ['snoozed', 'En attente', 'clock'],
  ['label:Important', 'Important', 'important'],
  ['label:Envoyés', 'Envoyés', 'send'],
  ['scheduled', 'Planifié', 'scheduled'],
  ['label:Brouillons', 'Brouillons', 'file'],
  ['mail', 'Tous les messages', 'mailboxes'],
  ['label:Déplacement', 'Déplacement', 'travel'],
  ['label:Achats', 'Achats', 'shopping'],
  ['folder:inbox', 'Boîte de réception', 'inbox'],
  ['folder:archive', 'Archives', 'archive'],
  ['folder:trash', 'Corbeille', 'trash'],
];
const ATTACHMENT_FILTERS = {
  any: { title: 'Tous types de pièces jointes', icon: 'paperclip' },
  document: { title: 'Documents', icon: 'file', extensions: ['doc', 'docx', 'odt', 'rtf', 'txt', 'pages', 'md'] },
  slides: { title: 'Diapositives', icon: 'file-slides', extensions: ['ppt', 'pptx', 'odp', 'key', 'pps', 'ppsx'] },
  sheet: { title: 'Feuilles', icon: 'file-sheet', extensions: ['xls', 'xlsx', 'ods', 'csv', 'tsv', 'numbers'] },
  image: { title: 'Images', icon: 'file-image', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'heic', 'heif', 'bmp', 'tif', 'tiff', 'avif', 'ico'] },
  pdf: { title: 'PDF', icon: 'file', extensions: ['pdf'] },
  video: { title: 'Vidéos', icon: 'file-video', extensions: ['mp4', 'mov', 'm4v', 'webm', 'mkv', 'avi', 'mpeg', 'mpg', '3gp', 'ogv', 'wmv'] },
};
const DATE_FILTERS = [
  ['', 'Indifférente'],
  ['week', "Plus d’une semaine"],
  ['month', "Plus d’un mois"],
  ['sixMonths', 'Plus de six mois'],
  ['year', "Plus d’un an"],
];

function foldSearchText(value) {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

function includesUpcoming(search) {
  return Boolean(search?.filters.label?.some((key) => key === 'scheduled' || key === 'snoozed'));
}

function searchDateBounds(date) {
  if (!date) return [-Infinity, Infinity];
  if (typeof date === 'object') {
    const end = new Date(`${date.to}T00:00:00`);
    end.setDate(end.getDate() + 1);
    return [Date.parse(`${date.from}T00:00:00`), end.getTime()];
  }
  const end = new Date();
  if (date === 'week') {
    end.setDate(end.getDate() - 7);
  } else {
    const day = end.getDate();
    end.setDate(1);
    end.setMonth(end.getMonth() - ({ month: 1, sixMonths: 6, year: 12 })[date]);
    const daysInMonth = new Date(end.getFullYear(), end.getMonth() + 1, 0).getDate();
    end.setDate(Math.min(day, daysInMonth));
  }
  return [-Infinity, end.getTime()];
}

function searchLabelOptions() {
  const labels = new Set(availableLabels());
  for (const [, title] of SYSTEM_SEARCH_LABELS) labels.delete(title);
  const known = SYSTEM_SEARCH_LABELS.filter(([id]) => !id.startsWith('folder:'));
  const folders = SYSTEM_SEARCH_LABELS.filter(([id]) => id.startsWith('folder:'));
  const custom = [...labels].sort((a, b) => a.localeCompare(b, 'fr')).map((label) => [`label:${label}`, label, 'label']);
  return [...known, ...custom, ...folders];
}

function searchFilterDetail(key, value) {
  const title = SEARCH_FILTERS[key].title;
  if (!value || key === 'unread' || key === 'calendar') return title;
  if (key === 'date') return typeof value === 'string' ? DATE_FILTERS.find(([id]) => id === value)[1] : 'Plage personnalisée';
  if (key === 'from' || key === 'to') return `${title} · ${value}`;
  if (value.length > 1) return `${title} · ${value.length}`;
  return (key === 'attachment' ? ATTACHMENT_FILTERS[value[0]]?.title : searchLabelOptions().find(([id]) => id === value[0])?.[1]) || title;
}

function updateSearchControls() {
  const search = state.search;
  app.classList.toggle('is-searching', Boolean(search));
  $('#btnSearchBack').hidden = !search;
  $('#btnSearchClear').hidden = !search || !searchInput.value;
  $('#searchMic').hidden = !search || Boolean(searchInput.value);
  searchFilters.hidden = !search;
  if (!search) return;
  for (const button of searchFilters.querySelectorAll('[data-search-filter]')) {
    const key = button.dataset.searchFilter;
    const value = search.filters[key];
    button.querySelector('span').textContent = searchFilterDetail(key, value);
    button.classList.toggle('is-active', Boolean(value));
    if (button.hasAttribute('aria-pressed')) button.setAttribute('aria-pressed', String(Boolean(value)));
  }
}

function resetSearch() {
  state.search = null;
  searchInput.value = '';
  updateSearchControls();
}

function openSearch() {
  if (state.search) return;
  const search = {
    emails: [], filters: {}, query: '', ready: false, failed: false, submitted: false,
    previousScroll: listScroll.scrollTop,
  };
  state.search = search;
  resetMailHeader();
  updateSearchControls();
  render();
  listScroll.scrollTop = 0;
  load().catch(() => {
    if (state.search !== search) return;
    search.failed = true;
    render();
  });
}

function closeSearch() {
  const previousScroll = state.search?.previousScroll || 0;
  resetSearch();
  $('#btnMenu').focus({ preventScroll: true });
  render();
  listScroll.scrollTop = previousScroll;
  resetMailHeader();
  load().catch((err) => toast(err.message));
}

function updateSearchQuery(submitted = false) {
  if (!state.search) openSearch();
  state.search.query = searchInput.value.trim();
  state.search.submitted = submitted;
  updateSearchControls();
  renderSearch();
  listScroll.scrollTop = 0;
}

function submitSearch() {
  updateSearchQuery(true);
  searchInput.blur();
}

searchInput.addEventListener('focus', openSearch);
searchInput.addEventListener('input', () => updateSearchQuery());
searchInput.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' || event.isComposing) return;
  event.preventDefault();
  submitSearch();
});
$('#btnSearchBack').addEventListener('click', closeSearch);
$('#btnSearchClear').addEventListener('click', () => {
  searchInput.value = '';
  updateSearchQuery();
  searchInput.focus();
});

function setSearchFilter(key, value, close = false) {
  const search = state.search;
  const hadUpcoming = includesUpcoming(search);
  if (Array.isArray(value) ? value.length : value) search.filters[key] = value;
  else delete search.filters[key];
  if (close) filterDialog.close();
  updateSearchControls();
  if (hadUpcoming !== includesUpcoming(search)) {
    search.ready = false;
    search.failed = false;
    load().catch(() => {
      if (state.search !== search) return;
      search.failed = true;
      renderSearch();
    });
  }
  renderSearch();
  listScroll.scrollTop = 0;
}

function pickerCheckbox(value, label, icon, selected, attachment) {
  return `<label class="search-picker__row"${attachment ? ` data-file-kind="${value}"` : ''}>
    <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-${icon}"/></svg>
    <span>${escapeHTML(label)}</span>
    <input type="checkbox" value="${escapeHTML(value)}"${selected.includes(value) ? ' checked' : ''}>
  </label>`;
}

function contactChoice(contact, addressAttribute, query = '') {
  return `<button class="search-picker__contact" type="button" ${addressAttribute}="${escapeHTML(contact.email)}">
    ${avatarHTML(contact.avatar, 'avatar search-picker__avatar')}
    <span class="search-picker__person">${highlightSearch(contact.name, query)}<small>${highlightSearch(contact.email, query)}</small></span>
    ${contact.you ? '<span class="search-picker__you">Vous</span>' : ''}
  </button>`;
}

function mailContacts(emails, contacts, direction) {
  const saved = new Map();
  function add(contact) {
    const email = contact.email.trim();
    const id = email.toLowerCase();
    if (!id.includes('@') || saved.has(id)) return;
    const name = contact.name || email;
    const avatar = contact.avatar || { kind: 'letter', letter: initials(name).slice(0, 1), color: colorFor(name) };
    saved.set(id, { ...contact, name, email, avatar });
  }
  const profile = state.profile;
  add({
    name: profile.name, email: profile.email, you: true,
    avatar: profile.photo ? { kind: 'photo', photo: profile.photo }
      : { kind: 'letter', letter: profile.initials, color: profile.color },
  });
  contacts.forEach(add);
  const recent = new Set([profile.email.toLowerCase()]);
  for (const mail of emails) {
    if (mail.is_pending ?? (Date.parse(mail.scheduled_at) > Date.now())) continue;
    const recipients = mail.recipient.split(/[;,]/).map((email) => email.trim()).filter(Boolean);
    add({ name: mail.sender_name, email: mail.sender_email, avatar: mail.avatar });
    for (const email of recipients) add({ email });
    if (direction !== 'to') recent.add(mail.sender_email.trim().toLowerCase());
    if (direction !== 'from') recipients.forEach((email) => recent.add(email.toLowerCase()));
  }
  return { contacts: [...saved.values()], recent: [...recent].map((id) => saved.get(id)).filter(Boolean) };
}

function renderPickerContacts(key) {
  const search = state.search;
  const directory = mailContacts(search.emails, search.contacts || [], key);
  const q = foldSearchText(pickerInput.value.trim());
  const suggestions = q ? [] : directory.recent.slice(0, 8);
  const contacts = directory.contacts.filter((item) => foldSearchText(`${item.name} ${item.email}`).includes(q))
    .sort((a, b) => a.name.localeCompare(b.name, 'fr', { sensitivity: 'base' }));
  const groups = new Map();
  for (const contact of contacts) {
    const first = foldSearchText(contact.name)[0]?.toUpperCase();
    const letter = /^[A-Z]$/.test(first) ? first : '#';
    if (!groups.has(letter)) groups.set(letter, []);
    groups.get(letter).push(contact);
  }
  const row = (contact) => contactChoice(contact, 'data-picker-address', pickerInput.value.trim());
  pickerItems.innerHTML = (search.filters[key] ? '<button class="search-picker__action" type="button" data-picker-clear>Retirer le filtre</button>' : '')
    + (suggestions.length ? `<h3 class="search-picker__group">Suggestions</h3>${suggestions.map(row).join('')}` : '')
    + (groups.size ? `<h3 class="search-picker__group">Tous les contacts</h3>${[...groups].map(([letter, entries]) =>
      `<div role="group" aria-label="${letter}"><p class="search-picker__group">${letter}</p>${entries.map(row).join('')}</div>`
    ).join('')}` : '<div class="empty">Aucun contact trouvé.</div>');
}

function renderSearchPicker() {
  const key = filterDialog.dataset.filter;
  const value = state.search.filters[key];
  if (key === 'from' || key === 'to') return renderPickerContacts(key);
  if (key === 'date') {
    pickerItems.innerHTML = DATE_FILTERS.map(([id, title]) =>
      `<label class="search-picker__row search-picker__row--date">
        <input type="radio" name="searchDatePreset" value="${id}"${(value || '') === id ? ' checked' : ''}>
        <span>${title}</span>
      </label>`
    ).join('') + '<button class="search-picker__action" type="button" data-picker-custom-date>Plage personnalisée</button>';
    return;
  }
  const options = key === 'label'
    ? searchLabelOptions().filter(([, label]) => foldSearchText(label).includes(foldSearchText(pickerInput.value.trim())))
    : Object.entries(ATTACHMENT_FILTERS).map(([id, { title, icon }]) => [id, title, icon]);
  pickerItems.innerHTML = options.map(([id, label, icon]) => pickerCheckbox(id, label, icon, value || [], key === 'attachment')).join('')
    || '<div class="empty">Aucun libellé trouvé.</div>';
}

searchFilters.addEventListener('click', (event) => {
  const chip = event.target.closest('[data-search-filter]');
  const search = state.search;
  if (!chip || !search) return;
  const key = chip.dataset.searchFilter;
  if (key === 'unread' || key === 'calendar') {
    setSearchFilter(key, !search.filters[key]);
    return;
  }
  const person = key === 'from' || key === 'to';
  filterDialog.dataset.filter = key;
  $('#searchFilterTitle').textContent = SEARCH_FILTERS[key].title;
  $('#searchFilterForm').hidden = !person && key !== 'label';
  pickerDates.hidden = true;
  pickerInput.value = '';
  pickerInput.placeholder = person ? 'Saisissez un nom ou une adresse e-mail' : 'Rechercher des libellés';
  pickerInput.setAttribute('aria-label', pickerInput.placeholder);
  renderSearchPicker();
  filterDialog.showModal();
  pickerItems.scrollTop = 0;
  if (!person || search.contacts) return;
  api('/api/contacts').then(({ contacts }) => {
    search.contacts = contacts;
    if (state.search === search && filterDialog.open && ['from', 'to'].includes(filterDialog.dataset.filter)) {
      renderSearchPicker();
    }
  }).catch(() => {}); // Les adresses des messages restent disponibles.
});

pickerInput.addEventListener('input', () => {
  renderSearchPicker();
  pickerItems.scrollTop = 0;
});

$('#searchFilterForm').addEventListener('submit', (event) => {
  event.preventDefault();
  const key = filterDialog.dataset.filter;
  if (key !== 'label') setSearchFilter(key, pickerInput.value.trim(), true);
});

pickerItems.addEventListener('change', (event) => {
  const field = event.target;
  const key = filterDialog.dataset.filter;
  if (field.name === 'searchDatePreset') return setSearchFilter('date', field.value, true);
  if (field.type !== 'checkbox') return;
  const values = new Set(state.search.filters[key] || []);
  if (field.checked) values.add(field.value);
  else values.delete(field.value);
  if (key === 'attachment' && field.checked) {
    if (field.value === 'any') {
      values.clear();
      values.add('any');
    } else {
      values.delete('any');
    }
    pickerItems.querySelectorAll('input[type="checkbox"]').forEach((input) => { input.checked = values.has(input.value); });
  }
  setSearchFilter(key, [...values]);
});

pickerItems.addEventListener('click', (event) => {
  const contact = event.target.closest('[data-picker-address]');
  const key = filterDialog.dataset.filter;
  if (contact) return setSearchFilter(key, contact.dataset.pickerAddress, true);
  if (event.target.closest('[data-picker-clear]')) return setSearchFilter(key, '', true);
  if (!event.target.closest('[data-picker-custom-date]')) return;
  const { from = '', to = '' } = state.search.filters.date || {};
  $('#searchDateFrom').value = from;
  $('#searchDateTo').value = to;
  $('#searchDateTo').min = from;
  pickerDates.hidden = false;
  $('#searchDateFrom').focus();
});

$('#searchDateFrom').addEventListener('input', (event) => {
  $('#searchDateTo').min = event.target.value;
});
pickerDates.addEventListener('submit', (event) => {
  event.preventDefault();
  setSearchFilter('date', { from: $('#searchDateFrom').value, to: $('#searchDateTo').value }, true);
});
$('#searchFilterCancel').addEventListener('click', () => filterDialog.close());

/* ---------------------------------------------- rafraîchissement doux */

const mailHeader = $('.topbar');
let lastMailScroll = 0;
let hiddenHeader = 0;

function setMailHeader(hidden) {
  if (hidden === hiddenHeader) return;
  hiddenHeader = hidden;
  mailHeader.style.setProperty('--mail-header-offset', `${-hidden}px`);
}

function resetMailHeader() {
  setMailHeader(0);
  lastMailScroll = Math.max(0, listScroll.scrollTop);
}

listScroll.addEventListener('scroll', () => {
  if (state.search || selMode) return;
  const top = Math.max(0, listScroll.scrollTop);
  const delta = top - lastMailScroll;
  setMailHeader(Math.max(0, Math.min(hiddenHeader + delta, mailHeader.offsetHeight, top)));
  lastMailScroll = Math.max(0, listScroll.scrollTop);
}, { passive: true });

mailHeader.addEventListener('focusin', resetMailHeader);

function refreshMail() {
  return load({ refresh: true }).catch(() => {});
}

/* --------------------------------------------------- geste d’actualisation */

const pullRefresh = $('#pullRefresh');
const PULL_THRESHOLD = 72;
let pull = null;
let refreshing = false;

function showPull(distance, state = 'idle') {
  const progress = Math.min(distance / PULL_THRESHOLD, 1);
  const released = state === 'loading' || state === 'done';
  const offset = released ? 32 : Math.min(distance * .72, 88) - 40;
  pullRefresh.style.setProperty('--pull-offset', `${offset}px`);
  pullRefresh.style.setProperty('--pull-angle', `${Math.min(distance * 3.6, 480)}deg`);
  pullRefresh.style.setProperty('--pull-opacity', state === 'done' ? 0 : Math.min(1, progress * 3));
  pullRefresh.style.setProperty('--pull-arrow-opacity', progress);
  pullRefresh.dataset.state = state;
}

function cancelPull() {
  if (pull?.dragging) showPull(0);
  releasePull();
}

function releasePull() {
  const gesture = pull;
  pull = null;
  gesture?.listeners.abort();
  return gesture;
}

async function refreshFromPull() {
  refreshing = true;
  listEl.setAttribute('aria-busy', 'true');
  showPull(PULL_THRESHOLD, 'loading');
  const feedback = new Promise((resolve) => setTimeout(resolve, 500));
  try {
    await load({ refresh: true });
  } catch {
    toast('Actualisation impossible. Vérifie la connexion.');
  } finally {
    await feedback;
    listEl.removeAttribute('aria-busy');
    showPull(PULL_THRESHOLD, 'done');
    refreshing = false;
  }
}

listScroll.addEventListener('touchstart', (event) => {
  if (event.touches.length !== 1) return cancelPull();
  if (refreshing || state.search || selMode || listScroll.scrollTop > 0) return;
  const [finger] = event.touches;
  const listeners = new AbortController();
  const { target } = event;
  pull = { id: finger.identifier, x: finger.clientX, y: finger.clientY, distance: 0, dragging: false, listeners };
  // Une arrivée planifiée peut remplacer le message touché pendant le geste.
  target.addEventListener('touchmove', (move) => {
    if (!target.isConnected) movePull(move);
  }, { passive: false, signal: listeners.signal });
  target.addEventListener('touchend', finishPull, { passive: false, signal: listeners.signal });
  target.addEventListener('touchcancel', cancelPull, { passive: true, signal: listeners.signal });
}, { passive: true });

function movePull(event) {
  if (!pull) return;
  const [finger] = event.touches;
  if (event.touches.length !== 1 || finger.identifier !== pull.id || state.search || selMode || !event.cancelable) {
    return cancelPull();
  }
  const dx = Math.abs(finger.clientX - pull.x);
  const dy = finger.clientY - pull.y;
  if (!pull.dragging) {
    if (Math.max(dx, Math.abs(dy)) < 6) return;
    if (dy <= dx || listScroll.scrollTop > 0) return cancelPull();
    cancelPress();
    pull.dragging = true;
  }
  event.preventDefault();
  pull.distance = Math.max(0, dy);
  showPull(pull.distance, pull.distance >= PULL_THRESHOLD ? 'ready' : 'pulling');
}

function finishPull(event) {
  const gesture = releasePull();
  if (!gesture?.dragging) return;
  if (event.cancelable) event.preventDefault();
  if (gesture.distance >= PULL_THRESHOLD) refreshFromPull();
  else showPull(0);
}

listScroll.addEventListener('touchmove', movePull, { passive: false });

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
