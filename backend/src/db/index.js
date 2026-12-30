// Base SQLite : schéma complet (toutes les tables prévues), migrations et premier compte
import Database from 'better-sqlite3';
import fs from 'node:fs';
import { config } from '../config.js';
import { newKey } from '../keys.js';
import { hashPassword } from '../passwords.js';
import { USERNAME_RE, USERNAME_RULE } from '../usernames.js';
import { ASSET_DEFAULTS, SCREEN_KINDS } from './defaults.js';

export * from './defaults.js';

fs.mkdirSync(config.mediaDir, { recursive: true });

export const db = new Database(config.dbFile);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  active INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS media (
  id INTEGER PRIMARY KEY,
  event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,                 -- image | video | audio
  filename TEXT NOT NULL,             -- chemin relatif à data/media
  original_name TEXT,
  mime TEXT,
  size INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS assets (
  id INTEGER PRIMARY KEY,
  event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  key TEXT NOT NULL,                  -- logo, sponsors, clock…
  kind TEXT NOT NULL,
  visible INTEGER NOT NULL DEFAULT 0,
  media_id INTEGER REFERENCES media(id) ON DELETE SET NULL,
  config TEXT NOT NULL DEFAULT '{}',  -- JSON
  UNIQUE (event_id, key)
);
CREATE TABLE IF NOT EXISTS sponsors (
  id INTEGER PRIMARY KEY,
  event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  media_id INTEGER REFERENCES media(id) ON DELETE SET NULL,
  position INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS lowerthirds (
  id INTEGER PRIMARY KEY,
  event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  subtitle TEXT,
  template TEXT NOT NULL DEFAULT 'default',
  position INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS screens (
  id INTEGER PRIMARY KEY,
  event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,                 -- start | pause | end
  title TEXT,
  subtitle TEXT,
  media_id INTEGER REFERENCES media(id) ON DELETE SET NULL,
  countdown_to TEXT
);
CREATE TABLE IF NOT EXISTS outputs (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  url TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0
);
`);

// Migrations : PRAGMA user_version = nombre de migrations appliquées
const MIGRATIONS = [
  // 1 : écrans, quiz, équipes, thème, champs des lower thirds
  `ALTER TABLE events ADD COLUMN config TEXT NOT NULL DEFAULT '{}';
   ALTER TABLE screens ADD COLUMN config TEXT NOT NULL DEFAULT '{}';
   CREATE UNIQUE INDEX IF NOT EXISTS screens_event_kind ON screens(event_id, kind);
   ALTER TABLE lowerthirds ADD COLUMN kind TEXT NOT NULL DEFAULT 'text';
   ALTER TABLE lowerthirds ADD COLUMN data TEXT NOT NULL DEFAULT '{}';
   CREATE TABLE IF NOT EXISTS quiz_questions (
     id INTEGER PRIMARY KEY,
     event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
     question TEXT NOT NULL,
     answers TEXT NOT NULL DEFAULT '[]',   -- JSON : 2 à 4 réponses, ordre d'affichage
     correct INTEGER NOT NULL DEFAULT 0,   -- index de la bonne réponse
     duo INTEGER NOT NULL DEFAULT 1,       -- index de la mauvaise réponse gardée en duo
     position INTEGER NOT NULL DEFAULT 0
   );
   CREATE TABLE IF NOT EXISTS teams (
     id INTEGER PRIMARY KEY,
     event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
     name TEXT NOT NULL,
     short TEXT NOT NULL DEFAULT '',
     color TEXT NOT NULL DEFAULT '#3b82f6',
     media_id INTEGER REFERENCES media(id) ON DELETE SET NULL,
     points INTEGER NOT NULL DEFAULT 0,
     rounds TEXT NOT NULL DEFAULT '[]',    -- JSON : ["win", "lose", …]
     position INTEGER NOT NULL DEFAULT 0
   );`,
  // 2 : comptes, orgs, sessions ; un événement devient un projet (propriétaire, clés, réglages).
  // La colonne « active » reste en base mais n'est plus alimentée.
  `CREATE TABLE users (
     id INTEGER PRIMARY KEY,
     username TEXT NOT NULL UNIQUE COLLATE NOCASE,
     display_name TEXT NOT NULL DEFAULT '',
     password_hash TEXT NOT NULL,
     is_admin INTEGER NOT NULL DEFAULT 0,  -- administrateur du serveur
     disabled INTEGER NOT NULL DEFAULT 0,
     prefs TEXT NOT NULL DEFAULT '{}',     -- JSON
     created_at TEXT NOT NULL DEFAULT (datetime('now'))
   );
   CREATE TABLE orgs (
     id INTEGER PRIMARY KEY,
     name TEXT NOT NULL UNIQUE COLLATE NOCASE,
     created_at TEXT NOT NULL DEFAULT (datetime('now'))
   );
   CREATE TABLE org_members (
     org_id INTEGER NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     role TEXT NOT NULL CHECK (role IN ('admin','member')),
     PRIMARY KEY (org_id, user_id)
   );
   CREATE TABLE sessions (
     token_hash TEXT PRIMARY KEY,
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     created_at INTEGER NOT NULL,          -- millisecondes
     last_seen INTEGER NOT NULL            -- millisecondes
   );
   ALTER TABLE events ADD COLUMN owner_user_id INTEGER REFERENCES users(id);
   ALTER TABLE events ADD COLUMN org_id INTEGER REFERENCES orgs(id);
   ALTER TABLE events ADD COLUMN type TEXT NOT NULL DEFAULT 'libre';
   ALTER TABLE events ADD COLUMN style TEXT NOT NULL DEFAULT 'classique';
   ALTER TABLE events ADD COLUMN public_key TEXT;
   ALTER TABLE events ADD COLUMN control_key TEXT;
   ALTER TABLE events ADD COLUMN layout TEXT NOT NULL DEFAULT '{}';
   CREATE UNIQUE INDEX events_public_key ON events(public_key);
   CREATE UNIQUE INDEX events_control_key ON events(control_key);`,
  // 3 : Jeux IRL (épreuves) et questions du public
  `CREATE TABLE challenges (
     id INTEGER PRIMARY KEY,
     event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
     name TEXT NOT NULL,
     points INTEGER NOT NULL DEFAULT 1,
     position INTEGER NOT NULL DEFAULT 0
   );
   CREATE TABLE audience_questions (
     id INTEGER PRIMARY KEY,
     event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
     author TEXT NOT NULL DEFAULT '',
     text TEXT NOT NULL,
     position INTEGER NOT NULL DEFAULT 0
   );`,
  // 4 : éléments activés par projet (NULL = ceux du type) et messages du chat
  `ALTER TABLE events ADD COLUMN layers TEXT;
   CREATE TABLE chat_messages (
     id INTEGER PRIMARY KEY,
     event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
     platform TEXT NOT NULL DEFAULT '',
     author TEXT NOT NULL DEFAULT '',
     text TEXT NOT NULL,
     received_at INTEGER NOT NULL          -- millisecondes
   );`,
  // 5 : file de conversion vidéo (AUTOINCREMENT : un numéro n'est jamais réutilisé, la source porte son nom)
  //     et battement du worker
  `CREATE TABLE jobs (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
     source_file TEXT NOT NULL,            -- chemin relatif au dossier des données
     source_name TEXT NOT NULL DEFAULT '',
     profile TEXT NOT NULL,                -- 1080p | 720p | alpha
     loop INTEGER NOT NULL DEFAULT 0,
     status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','done','failed','cancelled')),
     progress INTEGER NOT NULL DEFAULT 0,  -- 0 à 100
     error TEXT,
     result_media_id INTEGER REFERENCES media(id) ON DELETE SET NULL,
     created_at TEXT NOT NULL DEFAULT (datetime('now')),
     updated_at TEXT NOT NULL DEFAULT (datetime('now'))
   );
   CREATE TABLE worker_heartbeat (
     id INTEGER PRIMARY KEY CHECK (id = 1),
     at INTEGER NOT NULL                   -- millisecondes
   );`,
  // 6 : génération IA, clés API par membre (chiffrées) et générations ; tables jamais exportées en .ohub
  `CREATE TABLE user_ai_keys (
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     provider TEXT NOT NULL,
     key_enc BLOB NOT NULL,
     iv BLOB NOT NULL,
     tag BLOB NOT NULL,
     updated_at TEXT NOT NULL DEFAULT (datetime('now')),
     PRIMARY KEY (user_id, provider)
   );
   CREATE TABLE ai_runs (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     status TEXT NOT NULL DEFAULT 'queued',
     step TEXT NOT NULL DEFAULT '',
     error TEXT,
     input TEXT NOT NULL DEFAULT '{}',     -- JSON
     result TEXT NOT NULL DEFAULT '{}',    -- JSON
     created_at TEXT NOT NULL DEFAULT (datetime('now')),
     updated_at TEXT NOT NULL DEFAULT (datetime('now'))
   );`,
];

const applied = db.pragma('user_version', { simple: true });
MIGRATIONS.slice(applied).forEach((sql, i) => {
  db.transaction(() => {
    db.exec(sql);
    db.pragma(`user_version = ${applied + i + 1}`);
  })();
});

export function ensureEventAssets(eventId) {
  const ins = db.prepare('INSERT OR IGNORE INTO assets (event_id, key, kind, config) VALUES (?, ?, ?, ?)');
  for (const [key, cfg] of Object.entries(ASSET_DEFAULTS)) ins.run(eventId, key, key, JSON.stringify(cfg));
  const scr = db.prepare("INSERT OR IGNORE INTO screens (event_id, kind, config) VALUES (?, ?, '{}')");
  for (const kind of SCREEN_KINDS) scr.run(eventId, kind);
}

// Projets existants : complète les réglages apparus avec une mise à jour
for (const { id } of db.prepare('SELECT id FROM events').all()) ensureEventAssets(id);

// Premier démarrage (aucun compte) : crée l'administrateur et lui confie les projets sans propriétaire
export async function bootstrapAdmin() {
  if (db.prepare('SELECT 1 FROM users LIMIT 1').get()) return;
  if (!config.adminPassword) throw new Error('ADMIN_PASSWORD requis pour créer le premier compte');
  const username = config.adminUser.toLowerCase();
  if (!USERNAME_RE.test(username)) throw new Error(`ADMIN_USER invalide (${USERNAME_RULE})`);
  const hash = await hashPassword(config.adminPassword);
  db.transaction(() => {
    const adminId = db.prepare('INSERT INTO users (username, display_name, password_hash, is_admin) VALUES (?, ?, ?, 1)')
      .run(username, username, hash).lastInsertRowid;
    const assign = db.prepare('UPDATE events SET owner_user_id = ?, public_key = ?, control_key = ? WHERE id = ?');
    for (const { id } of db.prepare('SELECT id FROM events WHERE owner_user_id IS NULL AND org_id IS NULL').all()) {
      assign.run(adminId, newKey(), newKey(), id);
    }
  })();
}
