// F-01 : type de fichier vérifié sur le contenu (octets magiques), pas sur le type annoncé par le client
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { prepareEnv, makeApp, loginToken, bearer, createProject } from './helpers.js';

const dataDir = prepareEnv();
const app = await makeApp();
after(() => app.close());
const token = await loginToken(app);
const project = await createProject(app, token);
const P = `/api/projects/${project.id}`;

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)]);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64)]);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 '), Buffer.alloc(64)]);
const WEBM = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.from([0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0x82, 0x84]), Buffer.from('webm'), Buffer.alloc(64)]);
const SVG_OK = Buffer.from('<?xml version="1.0"?>\n<!-- logo -->\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="red"/></svg>');
const SVG_SCRIPT = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
const SVG_HANDLER = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><rect/></svg>');
const HTML = Buffer.from('<!DOCTYPE html><html><script>alert(1)</script></html>');

function upload(url, buf, type, filename) {
  const form = new FormData();
  form.append('file', new Blob([buf], { type }), filename);
  return app.inject({ method: 'PUT', url, payload: form, headers: bearer(token) });
}

test('PNG réel accepté', async () => {
  const res = await upload(`${P}/assets/logo/media`, PNG, 'image/png', 'logo.png');
  assert.equal(res.statusCode, 200, res.body);
  assert.match(res.json().url, /\.png$/);
});

test('JPEG annoncé comme PNG : accepté et rangé selon son contenu (.jpg)', async () => {
  const res = await upload(`${P}/assets/logo/media`, JPEG, 'image/png', 'logo.png');
  assert.equal(res.statusCode, 200, res.body);
  assert.match(res.json().url, /\.jpg$/);
});

test('WebP accepté', async () => {
  const res = await upload(`${P}/assets/logo/media`, WEBP, 'image/webp', 'logo.webp');
  assert.equal(res.statusCode, 200, res.body);
  assert.match(res.json().url, /\.webp$/);
});

test('HTML déguisé en PNG : refusé (415) et rien ne reste sur le disque', async () => {
  const before = fs.readdirSync(path.join(dataDir, 'media', String(project.id))).length;
  const res = await upload(`${P}/assets/logo/media`, HTML, 'image/png', 'logo.png');
  assert.equal(res.statusCode, 415);
  assert.equal(fs.readdirSync(path.join(dataDir, 'media', String(project.id))).length, before);
});

test('SVG propre accepté', async () => {
  const res = await upload(`${P}/assets/logo/media`, SVG_OK, 'image/svg+xml', 'logo.svg');
  assert.equal(res.statusCode, 200, res.body);
  assert.match(res.json().url, /\.svg$/);
});

test('SVG avec script ou gestionnaire d\'événement : refusé', async () => {
  assert.equal((await upload(`${P}/assets/logo/media`, SVG_SCRIPT, 'image/svg+xml', 'a.svg')).statusCode, 415);
  assert.equal((await upload(`${P}/assets/logo/media`, SVG_HANDLER, 'image/svg+xml', 'a.svg')).statusCode, 415);
});

test('SVG avec javascript: masqué par des entités XML : refusé (seconde barrière)', async () => {
  const { svgIsUnsafe } = await import('../src/media.js');
  const link = (href) => `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><a xlink:href="${href}"><rect/></a></svg>`;
  for (const href of [
    '&#106;avascript:alert(1)',          // décimal
    '&#x6A;avascript:alert(1)',          // hexadécimal
    '&#0000106avascript:alert(1)',       // zéros, sans point-virgule
    'javascript&colon;alert(1)',         // entité nommée
    'java&#9;script:alert(1)',           // tabulation ignorée par le navigateur
    'java&Tab;script&#x3A;alert(1)',
  ]) {
    assert.equal(svgIsUnsafe(link(href)), true, href);
    assert.equal((await upload(`${P}/assets/logo/media`, Buffer.from(link(href)), 'image/svg+xml', 'a.svg')).statusCode, 415, href);
  }
  // Entités ordinaires : pas de faux positif
  assert.equal(svgIsUnsafe('<svg xmlns="http://www.w3.org/2000/svg"><text>Tom &amp; Jerry &#233;t&#xE9; on=1</text></svg>'), false);
});

test('vidéo WebM (type générique, extension .webm) acceptée en fond d\'écran', async () => {
  const res = await upload(`${P}/screens/pause/media`, WEBM, 'application/octet-stream', 'fond.webm');
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(res.json().backgroundType, 'video');
});

test('faux .webm (texte) refusé', async () => {
  const res = await upload(`${P}/screens/pause/media`, Buffer.from('pas une vidéo du tout'), 'application/octet-stream', 'fond.webm');
  assert.equal(res.statusCode, 415);
});

test('WebM refusé là où seules les images sont permises', async () => {
  const res = await upload(`${P}/assets/logo/media`, WEBM, 'video/webm', 'logo.webm');
  assert.equal(res.statusCode, 415);
});

test('SVG d\'Illustrator (DOCTYPE avec entités) reconnu', async () => {
  const { sniffType } = await import('../src/media.js');
  const svg = Buffer.from('<?xml version="1.0" encoding="utf-8"?>\n<!-- Generator: Adobe Illustrator 24.0 -->\n<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd" [\n\t<!ENTITY ns_svg "http://www.w3.org/2000/svg">\n]>\n<svg version="1.1" xmlns="&ns_svg;"><rect/></svg>');
  assert.equal(sniffType(svg)?.ext, '.svg');
});
