// Sérialisation d'un projet en .ohub et recréation depuis une archive lue
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import yazl from 'yazl';
import { prepareEnv, makeApp, loginToken, createProject } from './helpers.js';

const dataDir = prepareEnv();
const app = await makeApp();
const { db } = await import('../src/db/index.js');
const { fullState, listQuestions } = await import('../src/state.js');
const { readOhub, writeOhub } = await import('../src/ohub/zip.js');
const { serializeProject, createFromOhub } = await import('../src/ohub/project.js');
after(() => app.close());

const admin = await loginToken(app);
const adminId = db.prepare("SELECT id FROM users WHERE username = 'admin'").pluck().get();
const mediaDir = path.join(dataDir, 'media');

const FILES = {
  png: Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(3000, 1)]),
  webm: Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.from('....webm'), Buffer.alloc(5000, 2)]),
  woff2: Buffer.concat([Buffer.from('wOF2'), Buffer.alloc(500, 3)]),
  svg: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'),
};

// Contenu distinct par nom d'origine (la comparaison se fait par empreinte)
const content = (ext, original) => Buffer.concat([FILES[ext], Buffer.from(`<!--${original}-->`)]);

function addMedia(pid, ext, kind, original) {
  const rel = `${pid}/${crypto.randomUUID()}.${ext}`;
  fs.mkdirSync(path.join(mediaDir, String(pid)), { recursive: true });
  const bytes = content(ext, original);
  fs.writeFileSync(path.join(mediaDir, rel), bytes);
  const id = Number(db.prepare('INSERT INTO media (event_id, kind, filename, original_name, mime, size) VALUES (?, ?, ?, ?, ?, ?)')
    .run(pid, kind, rel, original, 'x/x', bytes.length).lastInsertRowid);
  return { id, url: `/media/${rel}` };
}

function setAsset(pid, key, config, { media = null, visible = 0 } = {}) {
  const row = db.prepare('SELECT config FROM assets WHERE event_id = ? AND key = ?').get(pid, key);
  db.prepare('UPDATE assets SET config = ?, media_id = ?, visible = ? WHERE event_id = ? AND key = ?')
    .run(JSON.stringify({ ...JSON.parse(row.config), ...config }), media, visible, pid, key);
}

const insert = (table, row) => Number(db.prepare(
  `INSERT INTO ${table} (${Object.keys(row).join(', ')}) VALUES (${Object.keys(row).map(() => '?').join(', ')})`,
).run(...Object.values(row)).lastInsertRowid);

// Projet rempli de tous les types de contenu, avec des éléments à l'antenne
async function fullProject(name = 'Gala') {
  const p = await createProject(app, admin, { name, type: 'jeux-irl', style: 'gaming' });
  const pid = p.id;
  db.prepare('DELETE FROM lowerthirds WHERE event_id = ?').run(pid);
  db.prepare('DELETE FROM teams WHERE event_id = ?').run(pid);
  db.prepare('DELETE FROM challenges WHERE event_id = ?').run(pid);
  const logo = addMedia(pid, 'png', 'image', 'logo.png');
  const partner = addMedia(pid, 'svg', 'image', 'partenaire.svg');
  const win = addMedia(pid, 'png', 'image', 'gagne.png');
  const fond = addMedia(pid, 'webm', 'video', 'fond.webm');
  const font = addMedia(pid, 'woff2', 'font', 'da.woff2');
  addMedia(pid, 'png', 'image', 'inutilise.png');

  const lt = insert('lowerthirds', {
    event_id: pid, kind: 'person', title: 'Marie Hoarau', subtitle: 'Invitée', template: 'default', position: 0,
    data: JSON.stringify({ firstName: 'Marie', lastName: 'Hoarau', pseudo: '', role: 'Invitée', socialNetwork: 'twitch', socialHandle: 'marie' }),
  });
  insert('lowerthirds', { event_id: pid, title: 'Bienvenue', subtitle: 'Le direct', position: 1 });
  const q = insert('quiz_questions', { event_id: pid, question: 'Capitale ?', answers: '["Saint-Paul","Saint-Denis"]', correct: 1, duo: 0, position: 0 });
  const team = insert('teams', { event_id: pid, name: 'Rouges', short: 'ROU', color: '#e5484d', media_id: logo.id, points: 4, rounds: '["win","lose"]', position: 0 });
  insert('sponsors', { event_id: pid, name: 'Boulangerie', media_id: partner.id, position: 0, active: 1 });
  insert('sponsors', { event_id: pid, name: 'Caché', media_id: null, position: 1, active: 0 });
  const challenge = insert('challenges', { event_id: pid, name: 'Sprint', points: 3, position: 0 });
  const aud = insert('audience_questions', { event_id: pid, author: 'Léa', text: 'Une question ?', position: 0 });

  setAsset(pid, 'logo', { height: 120 }, { media: logo.id, visible: 1 });
  setAsset(pid, 'lower', { current: lt, shownAt: Date.now(), duration: 8 }, { visible: 1 });
  setAsset(pid, 'quiz', { current: q, mode: 'carre', reveal: true }, { visible: 1 });
  setAsset(pid, 'challenge', { current: challenge }, { visible: 1 });
  setAsset(pid, 'audience', { current: aud }, { visible: 1 });
  setAsset(pid, 'timer', { duration: 90, running: true, startedAt: Date.now(), elapsed: 500 }, { visible: 1 });
  setAsset(pid, 'scoreboard', { winImage: win.url, label: 'Finale' });
  db.prepare("UPDATE screens SET media_id = ?, config = ?, countdown_to = ? WHERE event_id = ? AND kind = 'intro'")
    .run(fond.id, JSON.stringify({ title: name }), new Date().toISOString(), pid);
  db.prepare("UPDATE screens SET media_id = ? WHERE event_id = ? AND kind = 'pause'").run(fond.id, pid);
  db.prepare('UPDATE events SET config = ?, layout = ? WHERE id = ?').run(
    JSON.stringify({ theme: { primary: '#112233', glow: 10, fontUrl: font.url }, demo: { sponsors: [], teams: [team], lowerthirds: [lt], questions: [q], media: [logo.id], logo: logo.id } }),
    JSON.stringify({ logo: { x: 10, y: -20, scale: 1.5 } }), pid,
  );
  return p;
}

let seq = 0;
async function write(archive) {
  const file = path.join(dataDir, `a${++seq}.ohub`);
  await writeOhub(fs.createWriteStream(file), archive);
  return file;
}
const read = (file) => readOhub(file, { maxTotalBytes: 1e8, maxEntries: 1000 });
const archiveOf = async (archive) => read(await write(archive));
const owner = { ownerUserId: adminId, orgId: null };

// Archive comparable : noms de fichiers remplacés par l'empreinte du contenu
function normalized({ project, medias }) {
  let text = JSON.stringify({ ...project, publicKey: undefined, controlKey: undefined });
  for (const m of medias) text = text.replaceAll(m.name, crypto.createHash('sha1').update(fs.readFileSync(m.path)).digest('hex'));
  return JSON.parse(text);
}

const snapshot = () => ({
  events: db.prepare('SELECT id, public_key, control_key FROM events ORDER BY id').all(),
  media: db.prepare('SELECT COUNT(*) FROM media').pluck().get(),
  files: fs.readdirSync(mediaDir, { recursive: true }).sort(),
  data: fs.readdirSync(dataDir).filter((f) => f.startsWith('import-')),
});

const keysOf = (id) => db.prepare('SELECT public_key AS publicKey, control_key AS controlKey FROM events WHERE id = ?').get(id);

test('aller-retour : mêmes contenus, nouveaux identifiants, rien à l\'antenne', async () => {
  const p = await fullProject();
  const out = serializeProject(p.id, { withKeys: true });
  assert.equal(out.manifest.format, 1);
  assert.deepEqual(out.manifest.project, { name: 'Gala', type: 'jeux-irl', style: 'gaming' });
  assert.equal(out.medias.length, 6, 'toute la médiathèque, chaque fichier une seule fois');
  assert.deepEqual(out.missing, []);
  const json = JSON.stringify(out.project);
  assert.ok(!json.includes('/media/'));
  assert.ok(!/"(id|event_id|media_id|owner_user_id|org_id)"/.test(json));

  const { id, keysChanged } = await createFromOhub(await archiveOf(out), { ...owner, keys: 'new' });
  assert.notEqual(id, p.id);
  assert.equal(keysChanged, true);
  assert.deepEqual(normalized(serializeProject(id, { withKeys: false })), normalized(out));

  const s = fullState(id);
  assert.equal(s.event.theme.primary, '#112233');
  assert.equal(s.event.theme.glow, 10);
  assert.match(s.event.theme.fontUrl, new RegExp(`^/media/${id}/.+\\.woff2$`));
  assert.deepEqual(s.event.layout, { logo: { x: 10, y: -20, scale: 1.5 } });
  assert.equal(s.assets.logo.config.height, 120);
  assert.match(s.assets.logo.url, new RegExp(`^/media/${id}/`));
  assert.match(s.assets.scoreboard.config.winImage, new RegExp(`^/media/${id}/`));
  assert.equal(s.screens.intro.background, s.screens.pause.background, 'fond partagé, pas copié');
  assert.equal(s.screens.intro.backgroundType, 'video');
  assert.equal(s.screens.intro.countdownTo, null);
  assert.deepEqual(s.lowerthirds.map((l) => l.title), ['Marie Hoarau', 'Bienvenue']);
  assert.equal(s.lowerthirds[0].social, '@marie');
  assert.deepEqual(s.sponsors.map((x) => [x.name, x.active]), [['Boulangerie', true], ['Caché', false]]);
  assert.deepEqual([s.teams[0].points, s.teams[0].rounds], [4, ['win', 'lose']]);
  assert.deepEqual(listQuestions(id).map((q) => [q.question, q.answers, q.correct, q.duo]), [['Capitale ?', ['Saint-Paul', 'Saint-Denis'], 1, 0]]);
  assert.deepEqual(s.challenges.map((c) => [c.name, c.points]), [['Sprint', 3]]);
  assert.deepEqual(s.audience.map((a) => [a.author, a.text]), [['Léa', 'Une question ?']]);

  for (const a of Object.values(s.assets)) assert.equal(a.visible, false, a.key);
  for (const key of ['lower', 'quiz', 'challenge', 'audience', 'announce']) assert.equal(s.assets[key].config.current, null, key);
  assert.equal(s.assets.quiz.config.reveal, false);
  assert.equal(s.assets.lower.config.shownAt, 0);
  assert.deepEqual([s.assets.timer.config.running, s.assets.timer.config.startedAt, s.assets.timer.config.elapsed, s.assets.timer.config.duration], [false, 0, 0, 90]);

  // Exemples : toujours retirables après restauration
  const { demo } = JSON.parse(db.prepare('SELECT config FROM events WHERE id = ?').pluck().get(id));
  assert.deepEqual(demo.lowerthirds, [s.lowerthirds[0].id]);
  assert.deepEqual(demo.teams, [s.teams[0].id]);
  assert.equal(demo.logo, db.prepare("SELECT media_id FROM assets WHERE event_id = ? AND key = 'logo'").pluck().get(id));
  assert.equal(db.prepare('SELECT original_name FROM media WHERE id = ?').pluck().get(demo.logo), 'logo.png');
  // Média utilisé nulle part : revenu dans la médiathèque, avec son fichier
  const unused = db.prepare("SELECT filename FROM media WHERE event_id = ? AND original_name = 'inutilise.png'").pluck().get(id);
  assert.ok(fs.readFileSync(path.join(mediaDir, unused)).equals(content('png', 'inutilise.png')));
  assert.equal(db.prepare('SELECT owner_user_id FROM events WHERE id = ?').pluck().get(id), adminId);
  assert.deepEqual(snapshot().data, []);
});

test('éléments choisis : exportés et repris ; absents = ceux du type ; clé inconnue ignorée', async () => {
  const p = await fullProject('Éléments');
  assert.ok(!('layers' in serializeProject(p.id).project), 'liste par défaut : rien à exporter');
  db.prepare('UPDATE events SET layers = ? WHERE id = ?').run('["lower","chat"]', p.id);
  const out = await archiveOf(serializeProject(p.id));
  const layersAfter = async (layers) => {
    const { id } = await createFromOhub({ ...out, project: { ...out.project, layers } }, owner);
    return db.prepare('SELECT layers FROM events WHERE id = ?').pluck().get(id);
  };
  assert.deepEqual(out.project.layers, ['lower', 'chat']);
  assert.equal(await layersAfter(out.project.layers), '["lower","chat"]');
  assert.equal(await layersAfter(undefined), null);
  assert.equal(await layersAfter(null), null);
  assert.equal(await layersAfter(['chat', 'inconnu']), '["chat"]');
  assert.equal(await layersAfter([]), '[]');
  await rejects({ ...out, project: { ...out.project, layers: 'lower' } }, /^Fichier \.ohub invalide$/);
});

test('clés : absentes sans withKeys ; libres reprises, prises remplacées', async () => {
  const p = await fullProject('Clés');
  const bare = serializeProject(p.id, { withKeys: false });
  assert.ok(!('publicKey' in bare.project) && !('controlKey' in bare.project));
  assert.ok(!JSON.stringify(bare).includes(p.controlKey));
  const kept = serializeProject(p.id, { withKeys: true });

  // Prises (le projet d'origine existe)
  const taken = await createFromOhub(await archiveOf(kept), { ...owner, keys: 'keep-if-free' });
  assert.equal(taken.keysChanged, true);
  assert.notEqual(keysOf(taken.id).publicKey, p.publicKey);
  assert.notEqual(keysOf(taken.id).controlKey, p.controlKey);

  // Libres
  db.prepare('DELETE FROM events WHERE id = ?').run(p.id);
  const free = await createFromOhub(await archiveOf({ ...kept, medias: [] , project: emptied(kept.project) }), { ...owner, keys: 'keep-if-free' });
  assert.equal(free.keysChanged, false);
  assert.deepEqual(keysOf(free.id), { publicKey: p.publicKey, controlKey: p.controlKey });

  // Sans clés dans l'archive : nouvelles
  const none = await createFromOhub(await archiveOf({ ...bare, medias: [], project: emptied(bare.project) }), { ...owner, keys: 'keep-if-free' });
  assert.equal(none.keysChanged, true);

  // Clés imposées
  const given = { publicKey: 'A'.repeat(24), controlKey: 'B'.repeat(24) };
  const forced = await createFromOhub(await archiveOf({ ...bare, medias: [], project: emptied(bare.project) }), { ...owner, keys: given });
  assert.deepEqual(keysOf(forced.id), given);
  assert.equal(forced.keysChanged, false);
});

// Projet sans aucun média référencé
function emptied(project) {
  return { ...project, theme: {}, assets: [], screens: [], sponsors: [], teams: [], demo: undefined, medias: {} };
}

test('replaceId : ancien projet et médias supprimés, clés de l\'ancien gardées', async () => {
  const old = await fullProject('Ancien');
  const source = await fullProject('Nouveau');
  const out = serializeProject(source.id, { withKeys: true });
  const res = await createFromOhub(await archiveOf(out), { ...owner, keys: 'new', replaceId: old.id });
  assert.equal(res.keysChanged, false);
  assert.notEqual(res.id, old.id);
  assert.deepEqual(keysOf(res.id), { publicKey: old.publicKey, controlKey: old.controlKey });
  assert.equal(keysOf(old.id), undefined);
  assert.equal(db.prepare('SELECT COUNT(*) FROM media WHERE event_id = ?').pluck().get(old.id), 0);
  assert.ok(!fs.existsSync(path.join(mediaDir, String(old.id))));
  assert.equal(fs.readdirSync(path.join(mediaDir, String(res.id))).length, 6);
});

async function rejects(archive, message, options = owner) {
  const before = snapshot();
  await assert.rejects(createFromOhub(archive, options), (err) => {
    assert.ok(err.statusCode >= 400 && err.statusCode < 500, err.stack);
    assert.match(err.message, message);
    return true;
  });
  assert.deepEqual(snapshot(), before);
}

test('version du format contrôlée', async () => {
  const p = await fullProject('Version');
  const out = await archiveOf(serializeProject(p.id, { withKeys: false }));
  for (const format of [undefined, '1', 1.5, 0]) {
    await rejects({ ...out, manifest: { ...out.manifest, format } }, /^Fichier \.ohub invalide$/);
  }
  await rejects({ ...out, manifest: { ...out.manifest, format: 2 } }, /version plus récente d'OverlayHub : mettez à jour/);
});

test('projet.json invalide : rien en base ni sur disque', async () => {
  const p = await fullProject('Invalide');
  const out = await archiveOf(serializeProject(p.id, { withKeys: true }));
  const bad = (change) => {
    const copy = structuredClone({ manifest: out.manifest, project: out.project });
    change(copy.project, copy.manifest);
    return { ...copy, medias: out.medias };
  };
  const INVALID = /^Fichier \.ohub invalide$/;
  const cases = [
    [(_, m) => { m.project.name = ' '; }, /^Nom obligatoire$/],
    [(_, m) => { m.project.type = 'cirque'; }, INVALID],
    [(_, m) => { m.project.style = 'baroque'; }, INVALID],
    [(_, m) => { delete m.project; }, INVALID],
    [(x) => { x.theme.primary = 'rouge'; }, /^Couleur invalide pour primary$/],
    [(x) => { x.theme.fontUrl = 'https://exemple.test/police.woff2'; }, INVALID],
    [(x) => { x.layout.logo.x = 5000; }, /^Position invalide$/],
    [(x) => { x.layout.inconnu = { x: 0, y: 0, scale: 1 }; }, INVALID],
    [(x) => { x.assets.find((a) => a.key === 'logo').config.height = 'grand'; }, /^Valeur invalide pour height$/],
    [(x) => { x.assets.find((a) => a.key === 'logo').media = 'absent.png'; }, INVALID],
    [(x) => { x.screens[0].kind = 'autre'; }, INVALID],
    [(x) => { x.sponsors = {}; }, INVALID],
    [(x) => { x.sponsors = [null]; }, INVALID],
    [(x) => { x.sponsors = Array(10001).fill(x.sponsors[0]); }, INVALID],
    [(x) => { x.lowerthirds[0] = { kind: 'text', title: '' }; }, INVALID],
    [(x) => { x.questions[0].correct = 7; }, INVALID],
    [(x) => { x.questions[0].answers = ['seule']; }, INVALID],
    [(x) => { x.teams[0].color = 'bleu'; }, /^Couleur invalide$/],
    [(x) => { x.teams[0].rounds = ['nul']; }, INVALID],
    [(x) => { x.challenges[0].points = -1; }, /^Points invalides$/],
    [(x) => { x.audience[0].text = ''; }, INVALID],
    [(x) => { x.demo.teams = ['length']; }, INVALID],
    [(x) => { x.controlKey = 'court'; }, INVALID],
    [(x) => { x.controlKey = x.publicKey; }, INVALID],
  ];
  for (const [change, message] of cases) await rejects(bad(change), message);
});

test('médias : format refusé, SVG actif, type inadapté à son emplacement', async () => {
  const p = await fullProject('Types');
  const out = serializeProject(p.id, { withKeys: false });
  const logo = out.project.assets.find((a) => a.key === 'logo').media;
  for (const [content, message] of [
    [Buffer.from('MZ exécutable'), /format non accepté/],
    [Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>'), /format non accepté/],
    [FILES.webm, /format non accepté/],
    [FILES.woff2, /format non accepté/],
  ]) {
    const file = path.join(dataDir, 'piege.bin');
    fs.writeFileSync(file, content);
    const medias = out.medias.map((m) => (m.name === logo ? { name: logo, path: file } : m));
    await rejects(await archiveOf({ ...out, medias }), message);
  }
});

test('échec d\'extraction d\'un média : ni ligne ni fichier', async () => {
  const p = await fullProject('Menteur');
  const { manifest, project, medias } = serializeProject(p.id, { withKeys: false });
  // Médias compressés, taille annoncée du dernier inférieure à la réelle : les précédents sont déjà extraits
  const zip = new yazl.ZipFile();
  zip.addBuffer(Buffer.from(JSON.stringify(manifest)), 'manifest.json');
  zip.addBuffer(Buffer.from(JSON.stringify(project)), 'projet.json');
  for (const m of medias) zip.addBuffer(fs.readFileSync(m.path), `medias/${m.name}`, { compress: true });
  zip.end();
  const chunks = [];
  for await (const chunk of zip.outputStream) chunks.push(chunk);
  const buf = Buffer.concat(chunks);
  const at = buf.lastIndexOf('PK\x01\x02');
  assert.ok(buf.toString('utf8', at + 46, at + 53) === 'medias/');
  buf.writeUInt32LE(10, at + 24);
  const file = path.join(dataDir, 'menteur.ohub');
  fs.writeFileSync(file, buf);
  await rejects(await read(file), /Fichier \.ohub invalide/);
});

test('projet à remplacer introuvable : rien ne reste', async () => {
  const p = await fullProject('Sans cible');
  const out = await archiveOf(serializeProject(p.id, { withKeys: false }));
  await rejects(out, /Projet introuvable/, { ...owner, replaceId: 999999 });
});

test('plafonds de la médiathèque : appliqués, sauf pour un fichier conservé par le serveur', async () => {
  const p = await fullProject('Lourd');
  const out = serializeProject(p.id, { withKeys: false });
  const logo = out.project.assets.find((a) => a.key === 'logo').media;
  const file = path.join(dataDir, 'lourd.png');
  fs.writeFileSync(file, Buffer.concat([FILES.png, Buffer.alloc(21 * 1024 * 1024)]));
  const heavy = await archiveOf({ ...out, medias: out.medias.map((m) => (m.name === logo ? { name: logo, path: file } : m)) });
  await rejects(heavy, /média trop lourd/);
  const { id } = await createFromOhub(heavy, { ...owner, limitSizes: false });
  assert.ok(fullState(id).assets.logo.url);
});

test('média énorme une fois décompressé : refusé sur sa taille, avant d\'être lu', async () => {
  const p = await fullProject('Bombe');
  const { manifest, project, medias } = serializeProject(p.id, { withKeys: false });
  const logo = project.assets.find((a) => a.key === 'logo').media;
  // SVG actif : s'il était lu avant le contrôle de taille, la réponse serait 400 « format non accepté »
  const bomb = Buffer.concat([Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>'), Buffer.alloc(21 * 1024 * 1024, ' ')]);
  const zip = new yazl.ZipFile();
  zip.addBuffer(Buffer.from(JSON.stringify(manifest)), 'manifest.json');
  zip.addBuffer(Buffer.from(JSON.stringify(project)), 'projet.json');
  for (const m of medias) zip.addBuffer(m.name === logo ? bomb : fs.readFileSync(m.path), `medias/${m.name}`, { compress: true });
  zip.end();
  const file = path.join(dataDir, 'bombe.ohub');
  await fs.promises.writeFile(file, zip.outputStream);
  assert.ok(fs.statSync(file).size < 1024 * 1024);
  await rejects(await read(file), /média trop lourd/);

  // Taille annoncée au-delà du plus grand plafond : rien n'est même extrait
  const parsed = await read(file);
  parsed.medias.set(logo, { size: 2 ** 40, extractTo: () => assert.fail('média extrait') });
  await rejects(parsed, /média trop lourd/);
});

test('média absent du disque : export réussi, signalé dans missing et non exporté', async () => {
  const p = await fullProject('Trou');
  const gone = db.prepare("SELECT filename FROM media WHERE event_id = ? AND original_name = 'logo.png'").pluck().get(p.id);
  fs.rmSync(path.join(mediaDir, gone));
  const out = serializeProject(p.id, { withKeys: false });
  assert.deepEqual(out.missing, ['logo.png']);
  assert.equal(out.medias.length, 5);
  assert.equal(out.project.assets.find((a) => a.key === 'logo').media, null);

  const { id } = await createFromOhub(await archiveOf(out), owner);
  assert.equal(db.prepare('SELECT COUNT(*) FROM media WHERE event_id = ?').pluck().get(id), 5);
  assert.equal(fullState(id).assets.logo.url, null);
});

test('partenaire sans nom (accepté par l\'envoi) : archive restaurable sous « Partenaire »', async () => {
  const p = await createProject(app, admin, { name: 'Sans nom' });
  insert('sponsors', { event_id: p.id, name: '', media_id: null, position: 0 });
  insert('sponsors', { event_id: p.id, name: '   ', media_id: null, position: 1 });
  const { id } = await createFromOhub(await archiveOf(serializeProject(p.id)), owner);
  assert.deepEqual(fullState(id).sponsors.map((x) => x.name), ['Partenaire', 'Partenaire']);
});

test('POST /sponsors : nom vide ou blanc remplacé par « Partenaire »', async () => {
  const p = await createProject(app, admin, { name: 'Envoi' });
  const boundary = 'xxx';
  const payload = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="name"\r\n\r\n   \r\n--${boundary}\r\n`
      + 'Content-Disposition: form-data; name="file"; filename=".png"\r\nContent-Type: image/png\r\n\r\n'),
    FILES.png, Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  const res = await app.inject({
    method: 'POST', url: `/api/projects/${p.id}/sponsors`, payload,
    headers: { authorization: `Bearer ${admin}`, 'content-type': `multipart/form-data; boundary=${boundary}` },
  });
  assert.deepEqual(res.json().map((x) => x.name), ['Partenaire']);
});

test('dossier et médias importés : mêmes droits qu\'un envoi (lisibles par Nginx)', {
  skip: process.platform === 'win32' && 'droits POSIX inexistants sous Windows',
}, async () => {
  const previous = process.umask(0o022);
  try {
    const p = await fullProject('Droits');
    const { id } = await createFromOhub(await archiveOf(serializeProject(p.id)), owner);
    const dir = path.join(mediaDir, String(id));
    assert.equal(fs.statSync(dir).mode & 0o777, 0o755);
    for (const f of fs.readdirSync(dir)) assert.equal(fs.statSync(path.join(dir, f)).mode & 0o777, 0o644);
  } finally {
    process.umask(previous);
  }
});

test('remplacement : un ménage de l\'ancien en échec laisse le nouveau projet et ses médias', async (t) => {
  const old = await fullProject('Ménage');
  const source = await fullProject('Remplaçant');
  const archive = await archiveOf(serializeProject(source.id));
  const oldDir = path.join(mediaDir, String(old.id)) + path.sep;
  const rmSync = fs.rmSync;
  t.mock.method(fs, 'rmSync', (target, options) => {
    if (String(target).startsWith(oldDir)) throw Object.assign(new Error('occupé'), { code: 'EBUSY' });
    return rmSync(target, options);
  });
  const logged = t.mock.method(console, 'error', () => {});
  const { id } = await createFromOhub(archive, { ...owner, replaceId: old.id });
  assert.equal(logged.mock.callCount(), 1);
  assert.ok(!JSON.stringify(logged.mock.calls[0].arguments).includes(old.controlKey));
  assert.equal(keysOf(old.id), undefined);
  assert.equal(keysOf(id).publicKey, old.publicKey);
  assert.equal(fs.readdirSync(path.join(mediaDir, String(id))).length, 6);
});

test('remplacement en échec à mi-chemin : l\'ancien projet et ses fichiers restent', async () => {
  const old = await fullProject('Intact');
  const source = await fullProject('Refusé');
  const out = serializeProject(source.id);
  const file = path.join(dataDir, 'piege.bin');
  fs.writeFileSync(file, 'MZ exécutable');
  const medias = out.medias.map((m, i) => (i === out.medias.length - 1 ? { name: m.name, path: file } : m));
  await rejects(await archiveOf({ ...out, medias }), /format non accepté/, { ...owner, replaceId: old.id });

  // Échec dans la transaction, après la suppression des lignes de l'ancien
  db.exec("CREATE TEMP TRIGGER casse BEFORE INSERT ON challenges BEGIN SELECT RAISE(ABORT, 'casse'); END");
  const before = snapshot();
  try {
    await assert.rejects(createFromOhub(await archiveOf(out), { ...owner, replaceId: old.id }), /casse/);
  } finally {
    db.exec('DROP TRIGGER casse');
  }
  assert.deepEqual(snapshot(), before);
});

test('aller-retour : talkshow, libre, et exemples chargés', async () => {
  const { loadDemo, removeDemo } = await import('../src/demo.js');
  for (const type of ['talkshow', 'libre']) {
    const p = await createProject(app, admin, { name: type, type });
    loadDemo(p.id);
    const out = serializeProject(p.id);
    const { id } = await createFromOhub(await archiveOf(out), owner);
    assert.deepEqual(normalized(serializeProject(id)), normalized(out), type);
    removeDemo(id);
    const s = fullState(id);
    assert.deepEqual([s.sponsors, s.teams, s.assets.logo.url], [[], [], null], type);
    assert.equal(db.prepare('SELECT COUNT(*) FROM media WHERE event_id = ?').pluck().get(id), 0, type);
  }
});

test('validateOhub : mêmes contrôles que l\'import, sans rien écrire', async () => {
  const { validateOhub } = await import('../src/ohub/project.js');
  const source = await fullProject('Essai');
  const out = serializeProject(source.id);
  const good = await archiveOf(out);
  const before = snapshot();
  await validateOhub(good);
  assert.deepEqual(snapshot(), before);

  await assert.rejects(validateOhub(await archiveOf({ ...out, manifest: { ...out.manifest, format: 99 } })), /version plus récente/);
  await assert.rejects(validateOhub(await archiveOf({ ...out, project: { ...out.project, teams: [{}] } })), /invalide/);
  const file = path.join(dataDir, 'piege-essai.bin');
  fs.writeFileSync(file, 'MZ exécutable');
  const medias = out.medias.map((m, i) => (i === out.medias.length - 1 ? { name: m.name, path: file } : m));
  await assert.rejects(validateOhub(await archiveOf({ ...out, medias })), /format non accepté/);
  assert.deepEqual(snapshot(), before);
});
