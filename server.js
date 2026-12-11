'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const crypto = require('node:crypto');
const { BlockList, isIP } = require('node:net');

try {
  process.loadEnvFile(path.join(__dirname, '.env'));
} catch (err) {
  if (err.code !== 'ENOENT') throw err;
}

const ACCESS_PIN = process.env.ACCESS_PIN || '';
if (!/^\d{4,8}$/.test(ACCESS_PIN)) {
  console.error('Configurez ACCESS_PIN dans .env ou dans l’environnement avec 4 à 8 chiffres.');
  process.exit(1);
}

const PORT = Number(process.env.PORT || 3000);
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const MAX_FILE_BYTES = 10 * 1024 ** 2;
const MAX_ATTACHMENT_BYTES = 20 * 1024 ** 2;
const MAX_ATTACHMENTS = 10;
const MAX_EMAIL_REQUEST_BYTES = Math.ceil(MAX_ATTACHMENT_BYTES * 4 / 3) + 1_000_000;
const DEFAULT_LABELS = [
  'Boîte de réception', 'Bande annonce', 'Achats', 'Promotions', 'Réseaux sociaux',
  'Notifications', 'Famille', 'Avocat', 'Important', 'Déplacement', 'Envoyés', 'Brouillons', 'Tournage',
];
const trustedProxies = new BlockList();
for (const entry of (process.env.ACCESS_TRUSTED_PROXIES || '').split(',').map((value) => value.trim()).filter(Boolean)) {
  const [address, prefix, extra] = entry.split('/');
  const family = isIP(address);
  if (!family || extra !== undefined || (prefix !== undefined && !/^\d{1,3}$/.test(prefix))) {
    throw new Error('ACCESS_TRUSTED_PROXIES doit contenir des adresses IP ou des plages CIDR.');
  }
  const type = family === 4 ? 'ipv4' : 'ipv6';
  if (prefix === undefined) trustedProxies.addAddress(address, type);
  else trustedProxies.addSubnet(address, Number(prefix), type);
}

fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new DatabaseSync(path.join(DATA_DIR, 'mail.db'));
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
db.exec(`
  CREATE TABLE IF NOT EXISTS emails (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    thread_id    INTEGER,
    sender_name  TEXT    NOT NULL,
    sender_email TEXT    NOT NULL DEFAULT '',
    recipient    TEXT    NOT NULL DEFAULT '',
    subject      TEXT    NOT NULL DEFAULT '',
    body         TEXT    NOT NULL DEFAULT '',
    label        TEXT    NOT NULL DEFAULT 'Boîte de réception',
    extra_labels TEXT    NOT NULL DEFAULT '[]',
    folder       TEXT    NOT NULL DEFAULT 'inbox',
    scheduled_at TEXT    NOT NULL,
    is_snoozed   INTEGER NOT NULL DEFAULT 0,
    is_read      INTEGER NOT NULL DEFAULT 0,
    is_starred   INTEGER NOT NULL DEFAULT 0,
    verified     INTEGER NOT NULL DEFAULT 0,
    created_at   TEXT    NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_emails_sched ON emails (scheduled_at);
  CREATE TABLE IF NOT EXISTS attachments (
    id       INTEGER PRIMARY KEY AUTOINCREMENT,
    email_id INTEGER NOT NULL REFERENCES emails (id) ON DELETE CASCADE,
    name     TEXT    NOT NULL,
    content  BLOB    NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_attachments_email ON attachments (email_id);
  CREATE TABLE IF NOT EXISTS settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS access_attempts (
    ip TEXT PRIMARY KEY,
    failures INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS labels (
    name_key TEXT PRIMARY KEY,
    name TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS contacts (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    name       TEXT    NOT NULL,
    email      TEXT    NOT NULL DEFAULT '',
    color      TEXT    NOT NULL DEFAULT '',
    photo      TEXT    NOT NULL DEFAULT '',
    style      TEXT    NOT NULL DEFAULT 'letter',
    created_at TEXT    NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_contacts_email ON contacts (lower(email)) WHERE email <> '';
`);
if (!db.prepare('PRAGMA table_info(emails)').all().some((column) => column.name === 'is_snoozed')) {
  db.exec('ALTER TABLE emails ADD COLUMN is_snoozed INTEGER NOT NULL DEFAULT 0');
}
if (!db.prepare('PRAGMA table_info(emails)').all().some((column) => column.name === 'extra_labels')) {
  db.exec("ALTER TABLE emails ADD COLUMN extra_labels TEXT NOT NULL DEFAULT '[]'");
}
if (!db.prepare('PRAGMA table_info(emails)').all().some((column) => column.name === 'thread_id')) {
  db.exec('BEGIN');
  try {
    db.exec('ALTER TABLE emails ADD COLUMN thread_id INTEGER');
    linkLegacyReplies();
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
db.exec('CREATE INDEX IF NOT EXISTS idx_emails_thread ON emails (thread_id)');

const ACCESS_COOKIE = 'cinemail_session';
const ACCESS_SECONDS = 10 * 24 * 60 * 60;
const PIN_ATTEMPTS = 3;
const pinFailures = db.prepare('SELECT failures FROM access_attempts WHERE ip = ?');
const addPinFailure = db.prepare(`
  INSERT INTO access_attempts (ip, failures) VALUES (?, 1)
  ON CONFLICT(ip) DO UPDATE SET failures = MIN(access_attempts.failures + 1, ?)
  RETURNING failures
`);
const clearPinFailures = db.prepare('DELETE FROM access_attempts WHERE ip = ? AND failures < ?');
const pinDigest = crypto.createHash('sha256').update(ACCESS_PIN).digest();
db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('access.secret', ?)")
  .run(crypto.randomBytes(32).toString('hex'));
const accessSecret = Buffer.from(
  db.prepare("SELECT value FROM settings WHERE key = 'access.secret'").get().value, 'hex'
);
if (accessSecret.length !== 32) throw new Error('Clé de session invalide.');

function linkLegacyReplies() {
  const rows = db.prepare('SELECT id, subject, sender_email, recipient FROM emails ORDER BY scheduled_at, id').all();
  const known = new Map();
  const update = db.prepare('UPDATE emails SET thread_id = ? WHERE id = ?');
  for (const mail of rows) {
    const sender = mail.sender_email.trim().toLowerCase();
    const recipient = mail.recipient.trim().toLowerCase();
    const subject = mail.subject.trim().toLowerCase().replace(/^(re\s*:\s*)+/, '').trim();
    if (!subject || !/^[^\s@,;]+@[^\s@,;]+$/.test(sender) || !/^[^\s@,;]+@[^\s@,;]+$/.test(recipient)) continue;
    const reversed = known.get(JSON.stringify([subject, recipient, sender]));
    const isReply = /^re\s*:/i.test(mail.subject.trim());
    const id = isReply && reversed?.size === 1 ? reversed.values().next().value : mail.id;
    if (id !== mail.id) update.run(id, mail.id);
    const key = JSON.stringify([subject, sender, recipient]);
    if (!known.has(key)) known.set(key, new Set());
    known.get(key).add(id);
  }
}

/* -------------------------------------------------------------- contacts */

const AVATAR_COLORS = ['#1a73e8', '#c5221f', '#188038', '#e37400', '#8430ce', '#00838f', '#b3261e', '#5f6368'];

function colorFor(name) {
  let h = 0;
  for (const ch of String(name || '')) h = (h * 31 + ch.charCodeAt(0)) % 9973;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}

function firstLetter(name) {
  const m = String(name || '').match(/[a-zà-ÿ]/i);
  return m ? m[0].toUpperCase() : '?';
}

function findContact(email, name) {
  const mail = String(email || '').trim().toLowerCase();
  const nom = String(name || '').trim().toLowerCase();
  if (mail) {
    const byMail = db.prepare('SELECT * FROM contacts WHERE lower(email) = ?').get(mail);
    if (byMail) return byMail;
  }
  if (nom) return db.prepare('SELECT * FROM contacts WHERE lower(name) = ?').get(nom);
  return null;
}

function ensureContact(name, email) {
  const existing = findContact(email, name);
  if (existing) {
    if (!existing.email && email) db.prepare('UPDATE contacts SET email = ? WHERE id = ?').run(email, existing.id);
    return existing;
  }
  const info = db
    .prepare(`INSERT INTO contacts (name, email, color, photo, style, created_at) VALUES (?, ?, ?, '', 'letter', ?)`)
    .run(String(name || 'Contact').trim(), String(email || '').trim(), colorFor(name), nowISO());
  return db.prepare('SELECT * FROM contacts WHERE id = ?').get(Number(info.lastInsertRowid));
}

function contactAvatar(c) {
  if (!c) return { kind: 'none' };
  const id = c.id;
  if (c.style === 'icon') return { kind: 'icon', contactId: id };
  if (c.photo && /^contact-[a-z0-9-]+\.(png|jpg|webp)$/i.test(c.photo)) {
    return { kind: 'photo', photo: `/media/${c.photo}`, contactId: id };
  }
  return { kind: 'letter', letter: firstLetter(c.name), color: c.color || colorFor(c.name), contactId: id };
}

function withLabels({ extra_labels, ...email }) {
  return { ...email, labels: [email.label, ...JSON.parse(extra_labels ?? '[]')].filter(Boolean) };
}

function withAvatars(rows) {
  return rows.map((r) => ({
    ...withLabels(r),
    avatar: contactAvatar(findContact(r.sender_email, r.sender_name)),
  }));
}

function seedContactsFromEmails() {
  const rows = db.prepare('SELECT DISTINCT sender_name, sender_email FROM emails').all();
  let created = 0;
  for (const r of rows) {
    if (!r.sender_name) continue;
    if (!findContact(r.sender_email, r.sender_name)) {
      ensureContact(r.sender_name, r.sender_email);
      created += 1;
    }
  }
  if (created) console.log('[contacts] %d contacts créés', created);
}


/* --------------------------------------------------------------- profile */

const PROFILE_DEFAULTS = {
  name: 'Camille Aubert',
  email: 'camille@atelier-lumiere.fr',
  initials: '',
  color: '#3f4757',
  photo: '',
};

const AVATAR_RE = /^avatar-[a-z0-9]+\.(png|jpg|webp)$/i;

function getSetting(key, fallback = '') {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(`profile.${key}`);
  return row ? row.value : fallback;
}

function setSetting(key, value) {
  db.prepare(
    `INSERT INTO settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`
  ).run(`profile.${key}`, String(value ?? ''));
}

function initialsFrom(name) {
  const parts = String(name || '')
    .replace(/[.'’]/g, ' ')
    .trim()
    .split(/[\s-]+/)
    .filter((w) => w && !/^(de|du|des|la|le|les|et|and|the|of|&)$/i.test(w));
  return (parts.length ? parts[0] : '?').charAt(0).toUpperCase();
}

function readProfile() {
  const name = getSetting('name', PROFILE_DEFAULTS.name);
  const photo = getSetting('photo', '');
  return {
    name,
    email: getSetting('email', PROFILE_DEFAULTS.email),
    initials: (getSetting('initials', '') || initialsFrom(name)).toUpperCase().slice(0, 3),
    initialsSet: getSetting('initials', ''),
    color: getSetting('color', PROFILE_DEFAULTS.color),
    photo: photo && AVATAR_RE.test(photo) ? `/media/${photo}` : '',
  };
}

function avatarDir() {
  return DATA_DIR;
}

function deleteAvatars(keep = '') {
  for (const f of fs.readdirSync(avatarDir())) {
    if (AVATAR_RE.test(f) && f !== keep) {
      try {
        fs.unlinkSync(path.join(avatarDir(), f));
      } catch {}
    }
  }
}

function deleteContactPhotos(id) {
  const prefix = `contact-${id}-`;
  for (const f of fs.readdirSync(DATA_DIR)) {
    if (f.startsWith(prefix) && /\.(png|jpg|webp)$/i.test(f)) {
      try {
        fs.unlinkSync(path.join(DATA_DIR, f));
      } catch {}
    }
  }
}

/* ---------------------------------------------------------------- helpers */

const json = (res, code, payload) => {
  const body = JSON.stringify(payload);
  res.writeHead(code, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(body);
};

const httpError = (status, message) => Object.assign(new Error(message), { status });

const readBody = (req, limit = 1_000_000) =>
  new Promise((resolve, reject) => {
    const chunks = [];
    let bytes = 0;
    req.on('data', (c) => {
      if (bytes > limit) return;
      bytes += c.length;
      if (bytes > limit) {
        chunks.length = 0;
        reject(httpError(413, 'La requête est trop volumineuse.'));
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (bytes > limit) return;
      if (!bytes) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(httpError(400, 'Le contenu de la requête est invalide.'));
      }
    });
    req.on('error', reject);
  });

const nowISO = () => new Date().toISOString();

/* ---------------------------------------------------------------- access */

function canonicalIp(address) {
  const family = isIP(address);
  if (family !== 6) return family === 4 ? address : null;
  const ip = new URL(`http://[${address.split('%', 1)[0]}]/`).hostname.slice(1, -1);
  const mapped = /^::ffff:([a-f0-9]+):([a-f0-9]+)$/.exec(ip);
  if (!mapped) return ip;
  return mapped.slice(1).flatMap((part) => {
    const value = Number.parseInt(part, 16);
    return [value >> 8, value & 255];
  }).join('.');
}

function requestIp(req) {
  let ip = canonicalIp(req.socket.remoteAddress || '');
  const forwarded = (req.headers['x-forwarded-for'] || '').split(',');
  // Walk from the socket towards the client, stopping at the first untrusted hop.
  while (ip && trustedProxies.check(ip, isIP(ip) === 4 ? 'ipv4' : 'ipv6')) {
    ip = canonicalIp((forwarded.pop() || '').trim());
  }
  return ip;
}

function isIpBlocked(ip) {
  return (pinFailures.get(ip)?.failures ?? 0) >= PIN_ATTEMPTS;
}

function blockedResponse(res) {
  return json(res, 403, {
    blocked: true,
    error: 'Cette adresse IP est définitivement bloquée après trois codes PIN incorrects.',
  });
}

function signSession(value) {
  return crypto.createHmac('sha256', accessSecret).update(pinDigest).update(value).digest('base64url');
}

function sessionExpiry(req) {
  const cookie = (req.headers.cookie || '').split(';').map((part) => part.trim())
    .find((part) => part.startsWith(`${ACCESS_COOKIE}=`));
  const match = cookie?.slice(ACCESS_COOKIE.length + 1).match(/^(\d{1,15})\.([\w-]{24})\.([\w-]{43})$/);
  if (!match) return 0;
  const expiry = Number(match[1]);
  if (expiry <= Date.now()) return 0;
  const expected = signSession(`${match[1]}.${match[2]}`);
  return crypto.timingSafeEqual(Buffer.from(match[3]), Buffer.from(expected)) ? expiry : 0;
}

function login(req, res, ip, body) {
  if (isIpBlocked(ip)) return blockedResponse(res);
  if (typeof body?.pin !== 'string' || !/^\d{4,8}$/.test(body.pin)) {
    return json(res, 400, { error: 'Le code PIN doit contenir de 4 à 8 chiffres.' });
  }
  const provided = crypto.createHash('sha256').update(body.pin).digest();
  if (!crypto.timingSafeEqual(provided, pinDigest)) {
    const { failures } = addPinFailure.get(ip, PIN_ATTEMPTS);
    if (failures >= PIN_ATTEMPTS) {
      for (const [client, clientIp] of deliveryClients) {
        if (clientIp === ip) client.end();
      }
      return blockedResponse(res);
    }
    const remaining = PIN_ATTEMPTS - failures;
    return json(res, 401, {
      error: `Code PIN incorrect. ${remaining === 1 ? 'Dernière tentative avant blocage définitif.' : 'Il reste deux tentatives.'}`,
    });
  }
  clearPinFailures.run(ip, PIN_ATTEMPTS);
  if (isIpBlocked(ip)) return blockedResponse(res);
  const expires = Date.now() + ACCESS_SECONDS * 1000;
  const session = `${expires}.${crypto.randomBytes(18).toString('base64url')}`;
  const secure = process.env.NODE_ENV === 'production' || req.socket.encrypted
    || req.headers['x-forwarded-proto'] === 'https';
  res.setHeader('set-cookie', [
    `${ACCESS_COOKIE}=${session}.${signSession(session)}`,
    'Path=/', `Max-Age=${ACCESS_SECONDS}`, 'HttpOnly', 'SameSite=Lax',
    ...(secure ? ['Secure'] : []),
  ].join('; '));
  return json(res, 200, { ok: true });
}

const clean = (v, max = 500) => String(v ?? '').slice(0, max);

function normaliseDate(value) {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return nowISO();
  return d.toISOString();
}

function badgeCounts(now = nowISO()) {
  const row = db
    .prepare(
      `SELECT
         SUM(CASE WHEN folder='inbox' AND scheduled_at <= :now AND is_read = 0 THEN 1 ELSE 0 END) AS inbox,
         SUM(CASE WHEN folder='inbox' AND scheduled_at <= :now AND is_read = 0
                  AND label NOT IN ('Promotions', 'Réseaux sociaux', 'Notifications', 'Achats') THEN 1 ELSE 0 END) AS primary_unread,
         SUM(CASE WHEN folder='inbox' AND scheduled_at <= :now THEN 1 ELSE 0 END) AS total,
         SUM(CASE WHEN folder != 'trash' AND scheduled_at > :now AND is_snoozed = 0 THEN 1 ELSE 0 END) AS scheduled,
         SUM(CASE WHEN folder != 'trash' AND scheduled_at > :now AND is_snoozed = 1 THEN 1 ELSE 0 END) AS snoozed,
         SUM(CASE WHEN is_starred = 1 AND folder != 'trash' THEN 1 ELSE 0 END)    AS starred,
         SUM(CASE WHEN folder='trash' THEN 1 ELSE 0 END)                          AS trash,
         SUM(CASE WHEN folder='archive' THEN 1 ELSE 0 END)                        AS archive
       FROM emails`
    )
    .get({ ':now': now });
  return {
    inbox: row.inbox || 0,
    primary: row.primary_unread || 0,
    total: row.total || 0,
    scheduled: row.scheduled || 0,
    snoozed: row.snoozed || 0,
    starred: row.starred || 0,
    trash: row.trash || 0,
    archive: row.archive || 0,
  };
}

function labelCounts(now) {
  return db.prepare(`
    WITH defaults(name) AS (SELECT value FROM json_each(:defaults)),
         assigned AS (
           SELECT value AS label, folder, scheduled_at, is_read
           FROM emails, json_each(json_insert(extra_labels, '$[#]', label))
         ),
         names(name) AS (
           SELECT name FROM defaults
           UNION SELECT name FROM labels
           UNION SELECT label FROM assigned WHERE label <> ''
         ),
         counts AS (
           SELECT label, COUNT(*) AS total,
                  SUM(CASE WHEN folder = 'inbox' AND is_read = 0 THEN 1 ELSE 0 END) AS inbox_unread
           FROM assigned
           WHERE folder != 'trash' AND scheduled_at <= :now
           GROUP BY label
         )
    SELECT names.name AS label, COALESCE(counts.total, 0) AS total,
           COALESCE(counts.inbox_unread, 0) AS inbox_unread,
           defaults.name IS NULL AS custom
    FROM names
    LEFT JOIN counts ON counts.label = names.name
    LEFT JOIN defaults ON defaults.name = names.name
    ORDER BY names.name
  `).all({ ':now': now, ':defaults': JSON.stringify(DEFAULT_LABELS) });
}

function createLabel(value) {
  const name = typeof value === 'string' ? value.trim().normalize('NFC') : '';
  if (!name || name.length > 60 || /[\p{Cc}]/u.test(name)) {
    throw httpError(400, 'Saisis un nom de libellé de 1 à 60 caractères.');
  }
  const keyOf = (label) => label.trim().normalize('NFC').toLocaleLowerCase('fr');
  const key = keyOf(name);
  const existing = db.prepare(`
    SELECT DISTINCT value AS label FROM emails, json_each(json_insert(extra_labels, '$[#]', label))
  `).all();
  if (DEFAULT_LABELS.some((label) => keyOf(label) === key)
      || existing.some(({ label }) => keyOf(label) === key)
      || !db.prepare('INSERT OR IGNORE INTO labels (name_key, name) VALUES (?, ?)').run(key, name).changes) {
    throw httpError(409, 'Ce libellé existe déjà.');
  }
  return name;
}

function listEmails(view, now = nowISO(), includeUpcoming = false) {
  switch (view) {
    case 'scheduled':
    case 'snoozed':
      return db
        .prepare(
          `SELECT * FROM emails WHERE scheduled_at > ? AND folder != 'trash' AND is_snoozed = ?
           ORDER BY scheduled_at ASC, id ASC`
        )
        .all(now, view === 'snoozed' ? 1 : 0);
    case 'starred':
      return db
        .prepare(
          `SELECT * FROM emails WHERE is_starred = 1 AND folder != 'trash'
           ORDER BY scheduled_at DESC, id DESC`
        )
        .all();
    case 'trash':
      return db
        .prepare(`SELECT * FROM emails WHERE folder = 'trash' ORDER BY scheduled_at DESC, id DESC`)
        .all();
    case 'archive':
      return db
        .prepare(`SELECT * FROM emails WHERE folder = 'archive' ORDER BY scheduled_at DESC, id DESC`)
        .all();
    case 'all':
      return db.prepare(`SELECT * FROM emails ORDER BY scheduled_at DESC, id DESC`).all();
    case 'mail':
      return db.prepare(`SELECT * FROM emails WHERE scheduled_at <= ? AND folder != 'trash' ORDER BY scheduled_at DESC, id DESC`).all(now);
    case 'search':
      return db.prepare(`
        SELECT emails.*, scheduled_at > :now AS is_pending,
               (SELECT json_group_array(name) FROM attachments WHERE email_id = emails.id) AS attachment_names
        FROM emails
        WHERE scheduled_at <= :now OR (:upcoming = 1 AND folder != 'trash')
        ORDER BY scheduled_at DESC, id DESC
      `).all({ ':now': now, ':upcoming': includeUpcoming ? 1 : 0 }).map(({ attachment_names, ...email }) => {
        const names = JSON.parse(attachment_names);
        return { ...email, attachment_names: names, has_attachments: names.length ? 1 : 0 };
      });
    default:
      return db
        .prepare(
          `SELECT * FROM emails WHERE folder = 'inbox' AND scheduled_at <= ?
           ORDER BY scheduled_at DESC, id DESC`
        )
        .all(now);
  }
}

function threadKey(email, now) {
  return email.folder === 'trash' || email.scheduled_at > now
    ? `message-${email.id}` : `thread-${email.thread_id ?? email.id}`;
}

function withConversationSummaries(emails, now) {
  if (!emails.length) return emails;
  const groups = new Map();
  const ids = emails.map((email) => email.id);
  const anchors = [...new Set(emails
    .filter((email) => email.folder !== 'trash' && email.scheduled_at <= now)
    .map((email) => email.thread_id ?? email.id))];
  const rows = db.prepare(`
    WITH selected(id) AS (SELECT value FROM json_each(:ids)),
         threads(id) AS (SELECT value FROM json_each(:anchors))
    SELECT e.id, e.thread_id, e.sender_name, e.sender_email, e.folder, e.is_read, e.scheduled_at, e.label, e.extra_labels,
           (SELECT count(*) FROM attachments WHERE email_id = e.id) AS attachment_count,
           (SELECT json_group_array(json_object('id', id, 'name', name))
            FROM (SELECT id, name FROM attachments WHERE email_id = e.id ORDER BY id LIMIT 2)) AS files
    FROM emails e
    WHERE e.id IN selected OR ((e.id IN threads OR e.thread_id IN threads)
      AND e.folder != 'trash' AND e.scheduled_at <= :now)
    ORDER BY e.scheduled_at ASC, e.id ASC
  `).all({ ':ids': JSON.stringify(ids), ':anchors': JSON.stringify(anchors), ':now': now });
  for (const row of rows) {
    const id = threadKey(row, now);
    if (!groups.has(id)) {
      groups.set(id, { id, count: 0, unread: false, senders: new Map(), attachments: [], attachmentCount: 0, labels: new Set() });
    }
    const group = groups.get(id);
    group.count++;
    group.attachmentCount += row.attachment_count;
    for (const label of withLabels(row).labels) group.labels.add(label);
    group.unread ||= !row.is_read;
    const senderKey = (row.sender_email || row.sender_name).trim().toLowerCase();
    if (!group.senders.has(senderKey)) group.senders.set(senderKey, { name: row.sender_name, email: row.sender_email });
    if (group.attachments.length < 2) {
      for (const file of JSON.parse(row.files).slice(0, 2 - group.attachments.length)) {
        group.attachments.push({ ...file, emailId: row.id });
      }
    }
  }
  return emails.map((email) => {
    const group = groups.get(threadKey(email, now));
    return { ...email, conversation: { ...group, senders: [...group.senders.values()], labels: [...group.labels] } };
  });
}

const deliveryClients = new Map();
const nextDelivery = db.prepare(
  "SELECT scheduled_at FROM emails WHERE scheduled_at > ? AND folder != 'trash' ORDER BY scheduled_at LIMIT 1"
);
let deliveryTimer;
let deliveryAt = Infinity;

function scheduleDelivery() {
  const now = Date.now();
  // Une échéance déjà atteinte doit être annoncée avant de choisir la suivante.
  if (deliveryAt <= now) return;
  clearTimeout(deliveryTimer);
  deliveryAt = Infinity;
  if (!deliveryClients.size) return;
  const next = nextDelivery.get(new Date(now).toISOString());
  if (!next) return;

  deliveryAt = Date.parse(next.scheduled_at);
  deliveryTimer = setTimeout(() => {
    if (Date.now() >= deliveryAt) {
      for (const client of deliveryClients.keys()) client.write('event: delivery\ndata: {}\n\n');
    }
    deliveryAt = Infinity;
    scheduleDelivery();
  }, Math.min(deliveryAt - now, 2_147_483_647));
}

setInterval(() => {
  for (const client of deliveryClients.keys()) client.write(': heartbeat\n\n');
}, 15_000).unref();

function getEmail(id) {
  return db.prepare('SELECT * FROM emails WHERE id = ?').get(id);
}

function emailDetails(email) {
  const attachments = db.prepare(
    'SELECT id, name, length(content) AS size FROM attachments WHERE email_id = ? ORDER BY id'
  ).all(email.id);
  return { ...withAvatars([email])[0], attachments };
}

function threadMembers(email, now) {
  if (email.folder === 'trash') return [email];
  return db.prepare(`
    SELECT emails.*, EXISTS(SELECT 1 FROM attachments WHERE email_id = emails.id) AS has_attachments
    FROM emails
    WHERE id = :selected OR ((id = :anchor OR thread_id = :anchor)
      AND folder != 'trash' AND scheduled_at <= :now)
    ORDER BY scheduled_at ASC, id ASC
  `).all({ ':selected': email.id, ':anchor': email.thread_id ?? email.id, ':now': now });
}

function readAttachments(items = [], emailId = null) {
  if (!Array.isArray(items)) throw httpError(400, 'Liste de pièces jointes invalide.');
  if (items.length > MAX_ATTACHMENTS) throw httpError(413, 'Ajoutez au maximum 10 fichiers.');
  let total = 0;
  const kept = new Set();
  return items.map((item) => {
    let file;
    if (Number.isSafeInteger(item?.id)) {
      file = emailId === null
        ? db.prepare('SELECT name, content FROM attachments WHERE id = ?').get(item.id)
        : db.prepare('SELECT id, name, content FROM attachments WHERE id = ? AND email_id = ?').get(item.id, emailId);
      if (!file) throw httpError(400, 'Une pièce jointe est introuvable.');
      if (emailId !== null) {
        if (kept.has(file.id)) throw httpError(400, 'Une pièce jointe est indiquée plusieurs fois.');
        kept.add(file.id);
      }
    } else {
      const { name, data } = item || {};
      if (typeof name !== 'string' || typeof data !== 'string'
        || data.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(data)) {
        throw httpError(400, 'Une pièce jointe est invalide.');
      }
      const filename = name.split(/[\\/]/).pop().replace(/[\x00-\x1f\x7f]/g, '').trim();
      file = { name: clean(filename, 255).toWellFormed() || 'piece-jointe', content: Buffer.from(data, 'base64') };
    }
    if (file.content.length > MAX_FILE_BYTES) throw httpError(413, 'Chaque fichier doit faire au maximum 10 Mo.');
    total += file.content.length;
    if (total > MAX_ATTACHMENT_BYTES) throw httpError(413, 'Les fichiers dépassent 20 Mo au total.');
    return file;
  });
}

function replaceEmailAttachments(id, items) {
  const attachments = readAttachments(items, id);
  const kept = attachments.filter((file) => file.id !== undefined).map((file) => file.id);
  db.prepare('DELETE FROM attachments WHERE email_id = ? AND id NOT IN (SELECT value FROM json_each(?))')
    .run(id, JSON.stringify(kept));
  const insert = db.prepare('INSERT INTO attachments (email_id, name, content) VALUES (?, ?, ?)');
  for (const file of attachments) {
    if (file.id === undefined) insert.run(id, file.name, file.content);
  }
}

/* -------------------------------------------------------------- seed data */

function seedIfEmpty() {
  const { n } = db.prepare('SELECT COUNT(*) AS n FROM emails').get();
  if (n > 0) return;
  const at = (minutesAgo) => new Date(Date.now() - minutesAgo * 60_000).toISOString();
  const rows = [
    {
      sender_name: 'Festival de Cannes',
      sender_email: 'selection@festival-cannes.fr',
      recipient: 'camille@atelier-lumiere.fr',
      subject: 'Votre accréditation est confirmée',
      body: `Bonjour Camille,

Nous avons le plaisir de vous confirmer votre accréditation pour la 79e édition.

Votre badge vous attend au guichet C, à partir du 12 mai à 9h00, sur présentation d'une pièce d'identité.

Projections presse : 8h30 et 22h30, salle Debussy.

Bien cordialement,
Le service des accréditations`,
      label: 'Boîte de réception',
      verified: 1,
      is_read: 0,
      is_starred: 1,
      scheduled_at: at(31),
    },
    {
      sender_name: 'Studio Lumière',
      sender_email: 'production@studiolumiere.fr',
      recipient: 'camille@atelier-lumiere.fr',
      subject: "Planning de tournage — semaine 12",
      body: `Bonjour,

Le planning de la semaine 12 est disponible. Trois changements à noter :

- mardi : plateau 2 déplacé à 7h00
- mercredi : raccord lumière avec l'équipe SFX
- jeudi : séquence 48 tournée en extérieur, prévoir les filtres ND

Le régisseur vous enverra la feuille de service définitive vendredi.

À bientôt,
Studio Lumière`,
      label: 'Boîte de réception',
      verified: 0,
      is_read: 0,
      is_starred: 0,
      scheduled_at: at(120),
    },
    {
      sender_name: 'Ciné Club du Jeudi',
      sender_email: 'contact@cineclub-jeudi.fr',
      recipient: 'camille@atelier-lumiere.fr',
      subject: 'Séance du 11 : "Les Lumières de la ville"',
      body: `Bonjour à tous,

Jeudi 11 à 20h30, nous projetons "Les Lumières de la ville" (1931), version restaurée 4K.

La séance sera suivie d'une discussion avec la restauratrice.

Entrée libre dans la limite des places disponibles.

L'équipe du Ciné Club`,
      label: 'Boîte de réception',
      verified: 0,
      is_read: 1,
      is_starred: 1,
      scheduled_at: at(26 * 60),
    },
    {
      sender_name: 'Location Caméra Paris',
      sender_email: 'devis@location-camera.fr',
      recipient: 'camille@atelier-lumiere.fr',
      subject: 'Devis ARRI Alexa 35 — retour signé',
      body: `Bonjour,

Vous trouverez ci-joint le devis signé pour la location de l'ARRI Alexa 35 du 14 au 21 mars.

Montant total : 4 850,00 € HT, caution 12 000 €.

Le matériel sera retiré à l'agence de Montreuil avec un créneau confirmé la veille.

Cordialement,
Location Caméra Paris`,
      label: 'Achats',
      verified: 0,
      is_read: 1,
      is_starred: 0,
      scheduled_at: at(2 * 24 * 60 + 180),
    },
    {
      sender_name: 'Maison du Film',
      sender_email: 'appels@maisondufilm.fr',
      recipient: 'camille@atelier-lumiere.fr',
      subject: 'Appel à projets — courts-métrages 2027',
      body: `Bonjour,

L'appel à projets pour les courts-métrages 2027 est ouvert jusqu'au 30 avril.

Aide plafonnée à 35 000 € par projet. Dossier à déposer en ligne.

Toutes les informations sont sur notre site.

Maison du Film`,
      label: 'Boîte de réception',
      verified: 1,
      is_read: 0,
      is_starred: 0,
      scheduled_at: at(3 * 24 * 60),
    },
    {
      sender_name: 'Camille Aubert',
      sender_email: 'camille@atelier-lumiere.fr',
      recipient: 'direction@atelier-lumiere.fr',
      subject: 'Note de production — décors du chapitre 2',
      body: `Bonjour,

Le décor du chapitre 2 doit être validé avant vendredi : les essais couleur sont prêts.

Je propose une réunion à 14h00 en salle de projection.

Camille`,
      label: 'Boîte de réception',
      verified: 0,
      is_read: 0,
      is_starred: 0,
      scheduled_at: new Date(Date.now() + 45 * 60_000).toISOString(),
    },
  ];

  const insert = db.prepare(
    `INSERT INTO emails
      (sender_name, sender_email, recipient, subject, body, label, folder,
       scheduled_at, is_read, is_starred, verified, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 'inbox', ?, ?, ?, ?, ?)`
  );
  for (const r of rows) {
    insert.run(
      r.sender_name,
      r.sender_email,
      r.recipient,
      r.subject,
      r.body,
      r.label,
      r.scheduled_at,
      r.is_read,
      r.is_starred,
      r.verified,
      nowISO()
    );
  }
  console.log('[seed] %d faux emails créés', rows.length);
}

seedIfEmpty();
seedContactsFromEmails();

/* --------------------------------------------------------------- routing */

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};
const PUBLIC_ASSETS = new Set([
  '/access.css', '/access.js', '/style.css', '/app.js', '/sw.js', '/manifest.webmanifest',
  '/icons/favicon.svg', '/icons/apple-touch-icon.png', '/icons/icon-192.png',
  '/icons/icon-512.png', '/icons/icon-maskable-512.png',
]);

function serveStatic(req, res, urlPath) {
  const rel = urlPath === '/' ? '/index.html' : urlPath;
  const filePath = path.resolve(PUBLIC_DIR, `.${rel}`);
  const relative = path.relative(PUBLIC_DIR, filePath);
  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    res.writeHead(403).end('forbidden');
    return;
  }
  fs.readFile(filePath, (err, buf) => {
    if (err) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('not found');
      return;
    }
    res.writeHead(200, {
      'content-type': MIME[path.extname(filePath)] || 'application/octet-stream',
      'cache-control': PUBLIC_ASSETS.has(urlPath) ? 'no-cache' : 'no-store',
    });
    res.end(req.method === 'HEAD' ? undefined : buf);
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname;
    const fetchSite = req.headers['sec-fetch-site'];
    if (p.startsWith('/api/') && (fetchSite === 'cross-site' || fetchSite === 'same-site')) {
      return json(res, 403, { error: 'Origine de la requête non autorisée.' });
    }

    const isPageRequest = req.method === 'GET' || req.method === 'HEAD';
    const redirect = (location) => res.writeHead(303, { location, 'cache-control': 'no-store' }).end();
    if (isPageRequest && PUBLIC_ASSETS.has(p)) return serveStatic(req, res, p);
    const ip = requestIp(req);
    if (!ip) return json(res, 503, { error: 'Impossible d’identifier l’adresse IP de connexion.' });
    const blocked = isIpBlocked(ip);
    const expiry = blocked ? 0 : sessionExpiry(req);
    if ((p === '/acces' || p === '/access.html') && isPageRequest) {
      return expiry ? redirect('/') : serveStatic(req, res, '/access.html');
    }
    if (blocked) {
      if (p.startsWith('/api/') || p.startsWith('/media/') || !isPageRequest) return blockedResponse(res);
      return redirect('/acces');
    }
    if (p === '/api/access') {
      if (req.method === 'GET') return json(res, 200, { digits: ACCESS_PIN.length, authenticated: Boolean(expiry) });
      if (req.method === 'POST') {
        if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) {
          return json(res, 415, { error: 'La requête doit être au format JSON.' });
        }
        return login(req, res, ip, await readBody(req, 256));
      }
      return json(res, 405, { error: 'Méthode non autorisée.' });
    }
    if (!expiry) {
      if (p.startsWith('/api/') || p.startsWith('/media/') || !isPageRequest) {
        return json(res, 401, { error: 'Code PIN requis.' });
      }
      return redirect('/acces');
    }

    if (p === '/api/deliveries' && req.method === 'GET') {
      res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-store, no-transform',
        'x-accel-buffering': 'no',
      });
      deliveryClients.set(res, ip);
      const sessionTimer = setTimeout(() => res.end(), Math.max(0, expiry - Date.now()));
      res.on('close', () => {
        clearTimeout(sessionTimer);
        deliveryClients.delete(res);
        if (!deliveryClients.size) scheduleDelivery();
      });
      res.write(': connected\n\n');
      scheduleDelivery();
      return;
    }

    if (p === '/api/labels' && req.method === 'POST') {
      const body = await readBody(req, 2048);
      const label = createLabel(body?.name);
      return json(res, 201, { label, labelCounts: labelCounts(nowISO()) });
    }

    if (p === '/api/state' && req.method === 'GET') {
      const view = url.searchParams.get('view') || 'inbox';
      const now = nowISO();
      return json(res, 200, {
        view,
        now,
        emails: withAvatars(withConversationSummaries(listEmails(view, now, url.searchParams.get('upcoming') === '1'), now)),
        counts: badgeCounts(now),
        labelCounts: labelCounts(now),
        profile: readProfile(),
      });
    }

    if (p === '/api/profile') {
      if (req.method === 'GET') return json(res, 200, { profile: readProfile() });
      if (req.method === 'PATCH') {
        const b = await readBody(req);
        if ('name' in b) setSetting('name', clean(b.name, 60).trim() || PROFILE_DEFAULTS.name);
        if ('email' in b) setSetting('email', clean(b.email, 120).trim());
        if ('initials' in b) setSetting('initials', clean(b.initials, 3).trim().toUpperCase());
        if ('color' in b) {
          const c = clean(b.color, 7);
          if (!/^#[0-9a-f]{6}$/i.test(c)) return json(res, 400, { error: 'couleur invalide' });
          setSetting('color', c.toLowerCase());
        }
        return json(res, 200, { profile: readProfile() });
      }
    }

    if (p === '/api/profile/photo' && req.method === 'POST') {
      const b = await readBody(req);
      const m = /^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(b.data || ''));
      if (!m) return json(res, 400, { error: 'image invalide (png, jpeg ou webp)' });
      const ext = m[1] === 'jpeg' ? 'jpg' : m[1];
      const buf = Buffer.from(m[2], 'base64');
      if (buf.length > 3_000_000) return json(res, 413, { error: 'image trop lourde (3 Mo max)' });
      deleteAvatars();
      const file = `avatar-${Date.now().toString(36)}.${ext}`;
      fs.writeFileSync(path.join(DATA_DIR, file), buf);
      setSetting('photo', file);
      return json(res, 200, { profile: readProfile() });
    }

    if (p === '/api/profile/photo' && req.method === 'DELETE') {
      deleteAvatars();
      setSetting('photo', '');
      return json(res, 200, { profile: readProfile() });
    }

    const media = p.match(/^\/media\/((?:avatar|contact)-[a-z0-9-]+\.(?:png|jpg|webp))$/i);
    if (media && req.method === 'GET') {
      const file = path.join(DATA_DIR, media[1]);
      if (!fs.existsSync(file)) return json(res, 404, { error: 'introuvable' });
      res.writeHead(200, {
        'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
        'cache-control': 'no-store',
      });
      return res.end(fs.readFileSync(file));
    }

    /* ------------------------------------------------------------ contacts */

    if (p === '/api/contacts' && req.method === 'GET') {
      const rows = db.prepare('SELECT * FROM contacts ORDER BY lower(name)').all();
      return json(res, 200, {
        contacts: rows.map((c) => ({ ...c, avatar: contactAvatar(c) })),
      });
    }

    if (p === '/api/contacts' && req.method === 'POST') {
      const b = await readBody(req);
      const name = clean(b.name, 80).trim();
      if (!name) return json(res, 400, { error: 'nom requis' });
      const email = clean(b.email, 160).trim();
      if (findContact(email, name)) return json(res, 409, { error: 'ce contact existe déjà' });
      const c = ensureContact(name, email);
      if (b.color && /^#[0-9a-f]{6}$/i.test(b.color)) {
        db.prepare('UPDATE contacts SET color = ? WHERE id = ?').run(String(b.color).toLowerCase(), c.id);
      }
      const fresh = db.prepare('SELECT * FROM contacts WHERE id = ?').get(c.id);
      return json(res, 201, { contact: { ...fresh, avatar: contactAvatar(fresh) } });
    }

    const cm = p.match(/^\/api\/contacts\/(\d+)$/);
    if (cm) {
      const id = Number(cm[1]);
      const contact = db.prepare('SELECT * FROM contacts WHERE id = ?').get(id);
      if (!contact) return json(res, 404, { error: 'contact introuvable' });

      if (req.method === 'GET') {
        return json(res, 200, { contact: { ...contact, avatar: contactAvatar(contact) } });
      }

      if (req.method === 'PATCH') {
        const b = await readBody(req);
        const sets = [];
        const values = [];
        if ('name' in b) {
          const name = clean(b.name, 80).trim();
          if (!name) return json(res, 400, { error: 'nom requis' });
          sets.push('name = ?');
          values.push(name);
        }
        if ('email' in b) {
          sets.push('email = ?');
          values.push(clean(b.email, 160).trim());
        }
        if ('color' in b && /^#[0-9a-f]{6}$/i.test(b.color)) {
          sets.push('color = ?');
          values.push(String(b.color).toLowerCase());
        }
        if ('style' in b && ['letter', 'icon', 'photo'].includes(b.style)) {
          sets.push('style = ?');
          values.push(b.style);
        }
        if (!sets.length) return json(res, 400, { error: 'rien à mettre à jour' });
        values.push(id);
        db.prepare(`UPDATE contacts SET ${sets.join(', ')} WHERE id = ?`).run(...values);
        const fresh = db.prepare('SELECT * FROM contacts WHERE id = ?').get(id);
        return json(res, 200, { contact: { ...fresh, avatar: contactAvatar(fresh) } });
      }

      if (req.method === 'DELETE') {
        deleteContactPhotos(id);
        db.prepare('DELETE FROM contacts WHERE id = ?').run(id);
        return json(res, 200, { deleted: true });
      }
    }

    const cphoto = p.match(/^\/api\/contacts\/(\d+)\/photo$/);
    if (cphoto) {
      const id = Number(cphoto[1]);
      const contact = db.prepare('SELECT * FROM contacts WHERE id = ?').get(id);
      if (!contact) return json(res, 404, { error: 'contact introuvable' });

      if (req.method === 'POST') {
        const b = await readBody(req);
        const m = /^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(b.data || ''));
        if (!m) return json(res, 400, { error: 'image invalide (png, jpeg ou webp)' });
        const ext = m[1] === 'jpeg' ? 'jpg' : m[1];
        const buf = Buffer.from(m[2], 'base64');
        if (buf.length > 3_000_000) return json(res, 413, { error: 'image trop lourde (3 Mo max)' });
        deleteContactPhotos(id);
        const file = `contact-${id}-${Date.now().toString(36)}.${ext}`;
        fs.writeFileSync(path.join(DATA_DIR, file), buf);
        db.prepare("UPDATE contacts SET photo = ?, style = 'photo' WHERE id = ?").run(file, id);
        const fresh = db.prepare('SELECT * FROM contacts WHERE id = ?').get(id);
        return json(res, 200, { contact: { ...fresh, avatar: contactAvatar(fresh) } });
      }

      if (req.method === 'DELETE') {
        deleteContactPhotos(id);
        db.prepare("UPDATE contacts SET photo = '', style = 'letter' WHERE id = ?").run(id);
        const fresh = db.prepare('SELECT * FROM contacts WHERE id = ?').get(id);
        return json(res, 200, { contact: { ...fresh, avatar: contactAvatar(fresh) } });
      }
    }

    if (p === '/api/counts' && req.method === 'GET') {
      return json(res, 200, { counts: badgeCounts(), now: nowISO() });
    }

    if (p === '/api/emails/bulk' && req.method === 'POST') {
      const b = await readBody(req);
      const ids = (Array.isArray(b.ids) ? b.ids : [])
        .map(Number)
        .filter((n) => Number.isFinite(n))
        .slice(0, 1000);
      if (!ids.length) return json(res, 400, { error: 'aucun message sélectionné' });
      const patch = b.patch || {};
      const sets = [];
      const values = [];
      if ('is_read' in patch) {
        sets.push('is_read = ?');
        values.push(patch.is_read ? 1 : 0);
      }
      if ('is_starred' in patch) {
        sets.push('is_starred = ?');
        values.push(patch.is_starred ? 1 : 0);
      }
      if ('folder' in patch) {
        sets.push('folder = ?');
        values.push(['inbox', 'trash', 'archive'].includes(patch.folder) ? patch.folder : 'inbox');
      }
      if (!sets.length) return json(res, 400, { error: 'rien à mettre à jour' });
      const stmt = db.prepare(`UPDATE emails SET ${sets.join(', ')} WHERE id = ?`);
      for (const id of ids) stmt.run(...values, id);
      if ('folder' in patch) scheduleDelivery();
      return json(res, 200, { updated: ids.length, counts: badgeCounts() });
    }

    if (p === '/api/emails' && req.method === 'POST') {
      const b = await readBody(req, MAX_EMAIL_REQUEST_BYTES);
      if (!clean(b.sender_name).trim() || !clean(b.subject).trim()) {
        return json(res, 400, { error: 'sender_name et subject sont requis' });
      }
      const attachments = readAttachments(b.attachments);
      const replyTo = Number(b.reply_to);
      if (b.reply_to != null && (!Number.isSafeInteger(replyTo) || replyTo < 1)) {
        return json(res, 400, { error: 'Le message d’origine est invalide.' });
      }
      const parent = b.reply_to == null ? null : getEmail(replyTo);
      if (b.reply_to != null && !parent) return json(res, 404, { error: 'Le message d’origine est introuvable.' });
      let id;
      db.exec('BEGIN');
      try {
        const info = db.prepare(
          `INSERT INTO emails
            (thread_id, sender_name, sender_email, recipient, subject, body, label, folder,
             scheduled_at, is_read, is_starred, verified, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'inbox', ?, 0, ?, ?, ?)`
        )
        .run(
          parent?.thread_id ?? parent?.id ?? null,
          clean(b.sender_name, 120).trim(),
          clean(b.sender_email, 160).trim(),
          clean(b.recipient, 160).trim(),
          clean(b.subject, 300).trim(),
          clean(b.body, 20000),
          clean(b.label, 60).trim() || 'Boîte de réception',
          normaliseDate(b.scheduled_at),
          b.is_starred ? 1 : 0,
          b.verified ? 1 : 0,
          nowISO()
        );
        id = Number(info.lastInsertRowid);
        const insertAttachment = db.prepare('INSERT INTO attachments (email_id, name, content) VALUES (?, ?, ?)');
        for (const file of attachments) insertAttachment.run(id, file.name, file.content);
        ensureContact(clean(b.sender_name, 120).trim(), clean(b.sender_email, 160).trim());
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
      scheduleDelivery();
      return json(res, 201, { email: emailDetails(getEmail(id)), counts: badgeCounts() });
    }

    const attachment = p.match(/^\/api\/emails\/(\d+)\/attachments\/(\d+)$/);
    if (attachment && req.method === 'GET') {
      const file = db.prepare('SELECT name, content FROM attachments WHERE email_id = ? AND id = ?')
        .get(Number(attachment[1]), Number(attachment[2]));
      if (!file) return json(res, 404, { error: 'Pièce jointe introuvable.' });
      const encodedName = encodeURIComponent(file.name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`);
      res.writeHead(200, {
        'content-type': 'application/octet-stream',
        'content-disposition': `attachment; filename="piece-jointe"; filename*=UTF-8''${encodedName}`,
        'content-length': file.content.length,
        'x-content-type-options': 'nosniff',
        'cache-control': 'no-store',
      });
      return res.end(file.content);
    }

    const m = p.match(/^\/api\/emails\/(\d+)$/);
    if (m) {
      const id = Number(m[1]);
      const email = getEmail(id);
      if (!email) return json(res, 404, { error: 'introuvable' });

      if (req.method === 'GET') {
        const now = nowISO();
        const thread = threadMembers(email, now);
        const opened = new Set((email.scheduled_at > now ? [email] : thread)
          .filter((message) => !message.is_read).map((message) => message.id));
        if (opened.size) {
          db.prepare('UPDATE emails SET is_read = 1 WHERE id IN (SELECT value FROM json_each(?))').run(JSON.stringify([...opened]));
        }
        return json(res, 200, {
          email: emailDetails({ ...email, is_read: 1 }),
          thread: withAvatars(thread.map((message) => opened.has(message.id) ? { ...message, is_read: 1 } : message)),
          counts: badgeCounts(now),
        });
      }

      if (req.method === 'PATCH') {
        const b = await readBody(req, MAX_EMAIL_REQUEST_BYTES);
        if (!b || typeof b !== 'object' || Array.isArray(b)) return json(res, 400, { error: 'Modifications invalides.' });
        const sets = [];
        const values = [];
        if ('is_read' in b) {
          sets.push('is_read = ?');
          values.push(b.is_read ? 1 : 0);
        }
        if ('is_starred' in b) {
          sets.push('is_starred = ?');
          values.push(b.is_starred ? 1 : 0);
        }
        if ('folder' in b) {
          const folder = ['inbox', 'trash', 'archive'].includes(b.folder) ? b.folder : 'inbox';
          sets.push('folder = ?');
          values.push(folder);
        }
        if ('labels' in b) {
          if (!Array.isArray(b.labels) || b.labels.some((name) =>
            typeof name !== 'string' || !name.trim() || name.trim().length > 60 || /[\p{Cc}]/u.test(name.trim()))) {
            return json(res, 400, { error: 'Liste de libellés invalide.' });
          }
          const names = [...new Set(b.labels.map((name) => name.trim()))];
          sets.push('label = ?', 'extra_labels = ?');
          values.push(names[0] || 'Boîte de réception', JSON.stringify(names.slice(1)));
        } else if ('label' in b) {
          sets.push('label = ?', "extra_labels = '[]'");
          values.push(clean(b.label, 60).trim() || 'Boîte de réception');
        }
        if ('subject' in b) {
          if (typeof b.subject !== 'string' || !clean(b.subject, 300).trim()) {
            return json(res, 400, { error: 'L’objet du message est requis.' });
          }
          sets.push('subject = ?');
          values.push(clean(b.subject, 300).trim());
        }
        if ('body' in b) {
          if (typeof b.body !== 'string') return json(res, 400, { error: 'Le contenu du message est invalide.' });
          sets.push('body = ?');
          values.push(clean(b.body, 20000));
        }
        if ('scheduled_at' in b) {
          const date = typeof b.scheduled_at === 'string' || typeof b.scheduled_at === 'number'
            ? new Date(b.scheduled_at) : new Date(NaN);
          if (Number.isNaN(date.getTime())) return json(res, 400, { error: 'Date et heure invalides.' });
          sets.push('scheduled_at = ?', 'is_snoozed = ?');
          values.push(date.toISOString(), b.is_snoozed === true ? 1 : 0);
        }
        const editsAttachments = 'attachments' in b;
        if (!sets.length && !editsAttachments) return json(res, 400, { error: 'rien à mettre à jour' });
        if (editsAttachments) db.exec('BEGIN IMMEDIATE');
        let updated;
        try {
          if (!getEmail(id)) throw httpError(404, 'Message introuvable.');
          if (sets.length) db.prepare(`UPDATE emails SET ${sets.join(', ')} WHERE id = ?`).run(...values, id);
          if (editsAttachments) replaceEmailAttachments(id, b.attachments);
          updated = getEmail(id);
          if (editsAttachments || 'subject' in b || 'body' in b) updated = emailDetails(updated);
          else updated = withLabels(updated);
          if (editsAttachments) db.exec('COMMIT');
        } catch (err) {
          if (editsAttachments) db.exec('ROLLBACK');
          throw err;
        }
        if ('folder' in b || 'scheduled_at' in b) scheduleDelivery();
        return json(res, 200, { email: updated, counts: badgeCounts() });
      }

      if (req.method === 'DELETE') {
        if (url.searchParams.get('hard') === '1') {
          db.prepare('DELETE FROM emails WHERE id = ?').run(id);
          scheduleDelivery();
          return json(res, 200, { deleted: true, counts: badgeCounts() });
        }
        db.prepare("UPDATE emails SET folder = 'trash' WHERE id = ?").run(id);
        scheduleDelivery();
        return json(res, 200, { email: getEmail(id), counts: badgeCounts() });
      }
    }

    if (p.startsWith('/api/')) return json(res, 404, { error: 'route inconnue' });

    return serveStatic(req, res, p);
  } catch (err) {
    if (err.status) return json(res, err.status, { error: err.message });
    console.error('[error]', err);
    return json(res, 500, { error: err.message });
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Cinemail listening on http://0.0.0.0:${PORT} (data: ${DATA_DIR})`);
  console.log(`instance ${crypto.randomUUID().slice(0, 8)}`);
});
