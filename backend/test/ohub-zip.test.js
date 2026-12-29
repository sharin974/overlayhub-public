// Couche ZIP des fichiers .ohub : aller-retour, fichiers piégés, plafonds, ZIP64
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Writable } from 'node:stream';
import yauzl from 'yauzl';
import yazl from 'yazl';
import { readOhub, writeOhub } from '../src/ohub/zip.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'overlayhub-ohub-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));

let seq = 0;
const tmp = (ext = '.ohub') => path.join(dir, `f${++seq}${ext}`);
const LIMITS = { maxTotalBytes: 10e6, maxEntries: 100 };
const manifest = { format: 1, app: '0.1.0', createdAt: '2026-12-29T00:00:00.000Z', project: { name: 'Démo', type: 'talkshow', style: 'mignon' } };
const project = { theme: { couleur: '#fff' }, texte: 'a'.repeat(5000) };

// ZIP fabriqué à la main : entries = [{ name, data, ...options yazl }]
async function zipFile(entries, endOptions) {
  const zip = new yazl.ZipFile();
  for (const { name, data = '', ...options } of entries) zip.addBuffer(Buffer.from(data), name, options);
  zip.end(endOptions);
  const chunks = [];
  for await (const chunk of zip.outputStream) chunks.push(chunk);
  const file = tmp();
  fs.writeFileSync(file, Buffer.concat(chunks));
  return file;
}
const base = (project_ = '{}') => [{ name: 'manifest.json', data: JSON.stringify(manifest) }, { name: 'projet.json', data: project_ }];

// Remplace un nom par un autre de même longueur (yazl refuse d'écrire les chemins interdits)
function rename(file, from, to) {
  assert.equal(from.length, to.length);
  const buf = fs.readFileSync(file);
  for (let i = buf.indexOf(from); i !== -1; i = buf.indexOf(from, i + 1)) buf.write(to, i);
  fs.writeFileSync(file, buf);
  return file;
}

// Position de l'entrée dans le répertoire central
function centralOffset(buf, name) {
  for (let i = buf.indexOf('PK\x01\x02'); i !== -1; i = buf.indexOf('PK\x01\x02', i + 1)) {
    if (buf.toString('utf8', i + 46, i + 46 + buf.readUInt16LE(i + 28)) === name) return i;
  }
  throw new Error(`entrée absente : ${name}`);
}

// Fausse la taille décompressée annoncée
function declareSize(file, name, size) {
  const buf = fs.readFileSync(file);
  buf.writeUInt32LE(size, centralOffset(buf, name) + 24);
  fs.writeFileSync(file, buf);
  return file;
}

const rejects400 = (promise, message) => assert.rejects(promise, (err) => {
  assert.equal(err.statusCode, 400, err.stack);
  assert.match(err.message, message);
  return true;
});

async function listEntries(file) {
  const zip = await yauzl.openPromise(file);
  const entries = {};
  for await (const e of zip.eachEntry()) entries[e.fileName] = e;
  return entries;
}

test('aller-retour : médias stockés, JSON compressés', async () => {
  const media = tmp('.webm');
  const bytes = Buffer.alloc(200_000, 7);
  fs.writeFileSync(media, bytes);
  const file = tmp();
  await writeOhub(fs.createWriteStream(file), { manifest, project, medias: [{ name: 'fond.webm', path: media }] });

  const entries = await listEntries(file);
  assert.deepEqual(Object.keys(entries).sort(), ['manifest.json', 'medias/fond.webm', 'projet.json']);
  assert.equal(entries['medias/fond.webm'].compressionMethod, 0);
  assert.equal(entries['projet.json'].compressionMethod, 8);
  assert.equal(entries['manifest.json'].compressionMethod, 8);

  const read = await readOhub(file, LIMITS);
  assert.deepEqual(read.manifest, manifest);
  assert.deepEqual(read.project, project);
  assert.deepEqual([...read.medias.keys()], ['fond.webm']);
  assert.equal(read.medias.get('fond.webm').size, bytes.length);
  const dest = tmp('.webm');
  await read.medias.get('fond.webm').extractTo(dest);
  assert.ok(fs.readFileSync(dest).equals(bytes));
});

test('extractTo n’écrase pas un fichier existant', async () => {
  const file = await zipFile([...base(), { name: 'medias/a.png', data: 'neuf', compress: false }]);
  const dest = tmp('.png');
  fs.writeFileSync(dest, 'ancien');
  const { medias } = await readOhub(file, LIMITS);
  await assert.rejects(medias.get('a.png').extractTo(dest), { code: 'EEXIST' });
  assert.equal(fs.readFileSync(dest, 'utf8'), 'ancien');
});

test('écriture : média absent ou nom interdit, rien n’est écrit', async () => {
  for (const media of [{ name: 'a.png', path: path.join(dir, 'absent.png') }, { name: '../a.png', path: import.meta.filename }]) {
    const out = tmp();
    const stream = fs.createWriteStream(out);
    await assert.rejects(writeOhub(stream, { manifest, project, medias: [media] }));
    assert.ok(stream.destroyed);
    assert.equal(fs.existsSync(out) ? fs.statSync(out).size : 0, 0);
  }
});

test('écriture : une erreur du flux de sortie (disque plein) rejette la promesse', async () => {
  const media = tmp('.webm');
  fs.writeFileSync(media, Buffer.alloc(2_000_000, 1));
  let written = 0;
  const full = new Writable({
    write(chunk, _, cb) {
      written += chunk.length;
      cb(written > 100_000 ? Object.assign(new Error('disque plein'), { code: 'ENOSPC' }) : null);
    },
  });
  await assert.rejects(writeOhub(full, { manifest, project, medias: [{ name: 'a.webm', path: media }] }), { code: 'ENOSPC' });
});

test('chemins interdits refusés', async () => {
  const cases = [
    ['aaaa', '../x'],
    ['aaaaaa', '/etc/x'],
    ['aaaaaaaaaaa', 'medias/../x'],
    ['aaaaaaaaaaaa', 'medias\\a.png'],
    ['aaaaaa', 'C:/x.y'],
  ];
  for (const [placeholder, name] of cases) {
    const file = rename(await zipFile([...base(), { name: placeholder, data: 'x' }]), placeholder, name);
    await rejects400(readOhub(file, LIMITS), /Chemin interdit/);
  }
  for (const name of ['medias/a/b', 'autre.txt', 'medias/', 'medias/.', 'medias/a:b', 'Manifest.json']) {
    const entry = name.endsWith('/') ? { name: 'medias_', data: '' } : { name, data: 'x' };
    let file = await zipFile([...base(), entry]);
    if (name.endsWith('/')) file = rename(file, 'medias_', name);
    await rejects400(readOhub(file, LIMITS), /Chemin interdit/);
  }
});

test('lien symbolique refusé', async () => {
  const file = await zipFile([...base(), { name: 'medias/lien.png', data: '/etc/passwd', mode: 0o120777, compress: false }]);
  await rejects400(readOhub(file, LIMITS), /Chemin interdit/);
});

test('doublons refusés, même à la casse près', async () => {
  for (const [a, b] of [['projet.json', 'projet.json'], ['medias/a.png', 'medias/A.png']]) {
    const file = await zipFile([...base(), { name: a, data: '{}' }, { name: b, data: '{}' }]);
    await rejects400(readOhub(file, LIMITS), /Fichier \.ohub invalide/);
  }
});

test('plafonds : taille annoncée et nombre de fichiers', async () => {
  const file = await zipFile([...base(), { name: 'medias/a.png', data: Buffer.alloc(5000), compress: false }]);
  await rejects400(readOhub(file, { maxTotalBytes: 4000, maxEntries: 100 }), /trop volumineux/);
  await rejects400(readOhub(file, { maxTotalBytes: 10e6, maxEntries: 2 }), /trop de fichiers/);
  await assert.rejects(readOhub(file, {}), TypeError);
});

test('bombe : taille réelle supérieure à la taille annoncée', async () => {
  const bomb = JSON.stringify({ x: 'a'.repeat(100_000) });
  const json = declareSize(await zipFile(base(bomb)), 'projet.json', 10);
  await rejects400(readOhub(json, { maxTotalBytes: 2000, maxEntries: 100 }), /Fichier \.ohub invalide/);

  const media = declareSize(await zipFile([...base(), { name: 'medias/a.png', data: Buffer.alloc(100_000) }]), 'medias/a.png', 10);
  const { medias } = await readOhub(media, { maxTotalBytes: 2000, maxEntries: 100 });
  const dest = tmp('.png');
  await rejects400(medias.get('a.png').extractTo(dest), /Fichier \.ohub invalide/);
  assert.ok(!fs.existsSync(dest), 'fichier partiel supprimé');
});

test('JSON démesuré refusé même sans plafond global', async () => {
  const file = await zipFile(base(JSON.stringify({ x: 'a'.repeat(11 * 1024 * 1024) })));
  await rejects400(readOhub(file, { maxTotalBytes: Infinity, maxEntries: 100 }), /trop volumineux/);
});

test('fichiers invalides : pas un ZIP, vide, tronqué, JSON absent ou faux', async () => {
  const files = [];
  for (const data of ['pas un zip', '', 'PK\x03\x04tronqué']) {
    const file = tmp();
    fs.writeFileSync(file, data);
    files.push(file);
  }
  files.push(await zipFile([base()[0]]));
  files.push(await zipFile([base()[1]]));
  files.push(await zipFile(base('pas du json')));
  files.push(await zipFile(base('[]')));
  for (const file of files) await rejects400(readOhub(file, LIMITS), /^Fichier \.ohub invalide$/);
});

test('fichier absent : erreur système, pas « invalide »', async () => {
  await assert.rejects(readOhub(path.join(dir, 'absent.ohub'), LIMITS), { code: 'ENOENT' });
});

test('ZIP64 : en-têtes ZIP64 forcés relus', async () => {
  const file = await zipFile(
    [...base(), { name: 'medias/a.png', data: 'abc', compress: false }].map((e) => ({ ...e, forceZip64Format: true })),
    { forceZip64Format: true },
  );
  assert.ok(fs.readFileSync(file).includes('PK\x06\x06'), 'fin de répertoire ZIP64');
  const { medias } = await readOhub(file, LIMITS);
  const dest = tmp('.png');
  await medias.get('a.png').extractTo(dest);
  assert.equal(fs.readFileSync(dest, 'utf8'), 'abc');
});

test('ZIP64 : une taille de 5 Go est lue sur 64 bits', async () => {
  const file = await zipFile([...base(), { name: 'medias/a.webm', data: 'abc', compress: false, forceZip64Format: true }]);
  const buf = fs.readFileSync(file);
  const at = centralOffset(buf, 'medias/a.webm');
  // Champs supplémentaires (identifiant, longueur, données) : on cherche celui du ZIP64 (1)
  let extra = at + 46 + buf.readUInt16LE(at + 28);
  const end = extra + buf.readUInt16LE(at + 30);
  while (extra < end && buf.readUInt16LE(extra) !== 1) extra += 4 + buf.readUInt16LE(extra + 2);
  assert.ok(extra < end, 'champ ZIP64 présent');
  buf.writeBigUInt64LE(5_000_000_000n, extra + 4); // taille décompressée
  buf.writeBigUInt64LE(5_000_000_000n, extra + 12); // taille compressée
  fs.writeFileSync(file, buf);

  // Le plafond ne peut être dépassé que si les 64 bits ont été lus
  await rejects400(readOhub(file, { maxTotalBytes: 4e9, maxEntries: 100 }), /trop volumineux/);
  // Sans plafond : les données annoncées n'existent pas, refus avant toute écriture
  await rejects400(readOhub(file, { maxTotalBytes: Infinity, maxEntries: 100 }), /Fichier \.ohub invalide/);
});
