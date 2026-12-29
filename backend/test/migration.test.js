// Migration 2 : une base de la version actuelle (user_version = 1) passe aux comptes et projets
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import Database from 'better-sqlite3';
import { prepareEnv, makeApp, ADMIN_PASSWORD } from './helpers.js';

const dataDir = prepareEnv();
const dbFile = path.join(dataDir, 'db.sqlite');

// Base au schéma précédent, créée AVANT tout import de l'application
const old = new Database(dbFile);
old.exec(`
  CREATE TABLE events (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL, slug TEXT NOT NULL UNIQUE,
    active INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT (datetime('now')),
    config TEXT NOT NULL DEFAULT '{}'
  );
  CREATE TABLE media (
    id INTEGER PRIMARY KEY, event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    kind TEXT NOT NULL, filename TEXT NOT NULL, original_name TEXT, mime TEXT, size INTEGER,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE assets (
    id INTEGER PRIMARY KEY, event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    key TEXT NOT NULL, kind TEXT NOT NULL, visible INTEGER NOT NULL DEFAULT 0,
    media_id INTEGER REFERENCES media(id) ON DELETE SET NULL,
    config TEXT NOT NULL DEFAULT '{}', UNIQUE (event_id, key)
  );
  CREATE TABLE screens (
    id INTEGER PRIMARY KEY, event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    kind TEXT NOT NULL, title TEXT, subtitle TEXT,
    media_id INTEGER REFERENCES media(id) ON DELETE SET NULL, countdown_to TEXT,
    config TEXT NOT NULL DEFAULT '{}'
  );
  CREATE UNIQUE INDEX screens_event_kind ON screens(event_id, kind);
  INSERT INTO events (id, name, slug, active) VALUES (1, 'Ancien', 'ancien', 1);
  INSERT INTO assets (event_id, key, kind, visible, config) VALUES (1, 'logo', 'logo', 1, '{"height":123}');
  PRAGMA user_version = 1;
`);
old.close();

const app = await makeApp();
test.after(() => app.close());

// Instantané de ce que la migration a produit, relu par une connexion indépendante
function snapshot() {
  const d = new Database(dbFile, { readonly: true });
  try {
    return {
      version: d.pragma('user_version', { simple: true }),
      users: d.prepare('SELECT * FROM users').all(),
      events: d.prepare('SELECT * FROM events').all(),
      logo: d.prepare("SELECT * FROM assets WHERE event_id = 1 AND key = 'logo'").get(),
    };
  } finally {
    d.close();
  }
}

test('la base passe à la dernière version avec un seul administrateur', async () => {
  const { version, users } = snapshot();
  assert.equal(version, 4);
  assert.equal(users.length, 1);
  assert.equal(users[0].username, 'admin');
  assert.equal(users[0].is_admin, 1);
  assert.equal(users[0].disabled, 0);
  assert.equal(users[0].prefs, '{}');
  const { verifyPassword } = await import('../src/passwords.js');
  assert.equal(await verifyPassword(ADMIN_PASSWORD, users[0].password_hash), true);
});

test("l'événement existant va dans l'espace perso de l'administrateur", () => {
  const { users, events } = snapshot();
  assert.equal(events.length, 1);
  const [e] = events;
  assert.equal(e.name, 'Ancien');
  assert.equal(e.owner_user_id, users[0].id);
  assert.equal(e.org_id, null);
  assert.equal(e.type, 'libre');
  assert.equal(e.style, 'classique');
  assert.equal(e.layout, '{}');
  assert.match(e.public_key, /^[A-Za-z0-9_-]{24}$/);
  assert.match(e.control_key, /^[A-Za-z0-9_-]{24}$/);
  assert.notEqual(e.public_key, e.control_key);
});

test("l'asset logo est intact", () => {
  const { logo } = snapshot();
  assert.equal(logo.visible, 1);
  assert.equal(logo.config, '{"height":123}');
});

test('les tables et les assets des kits existent pour le projet migré', () => {
  const d = new Database(dbFile, { readonly: true });
  try {
    const tables = d.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").pluck().all();
    for (const t of ['challenges', 'audience_questions']) assert.ok(tables.includes(t), `table ${t}`);
    const keys = d.prepare('SELECT key FROM assets WHERE event_id = 1').pluck().all();
    for (const k of ['challenge', 'announce', 'timer', 'ranking', 'topic', 'audience']) {
      assert.ok(keys.includes(k), `asset ${k}`);
    }
  } finally {
    d.close();
  }
});

test('un deuxième démarrage ne change rien', () => {
  const before = snapshot();
  // Nouveau processus : migrations et création du premier compte repassent sur la même base
  const appUrl = pathToFileURL(path.resolve(import.meta.dirname, '../src/app.js')).href;
  execFileSync(process.execPath, ['--input-type=module', '-e',
    `const { buildApp } = await import(${JSON.stringify(appUrl)});
     const app = await buildApp({ logger: false }); await app.ready(); await app.close();`],
    { env: process.env, stdio: 'pipe', timeout: 30000 });
  assert.deepEqual(snapshot(), before);
});
