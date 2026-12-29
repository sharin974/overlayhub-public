// Livret d'installation (docs/guide/) : page statique servie par nginx à /guide/, sans script ni ressource externe
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, statSync } from 'node:fs';

const lire = (chemin) => readFileSync(new URL(`../../${chemin}`, import.meta.url), 'utf8');
const html = lire('docs/guide/index.html');
const CSP = "default-src 'self'; script-src 'none'; style-src 'self'; img-src 'self' data:; font-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";

test('nginx : /guide/ servi depuis /srv, en-têtes communs, CSP sans script, no-cache', () => {
  const conf = lire('nginx/nginx.conf');
  const m = /location \/guide\/ \{([^}]*)\}/.exec(conf);
  assert.ok(m, 'location /guide/');
  const bloc = m[1];
  assert.match(bloc, /root \/srv;/);
  assert.match(bloc, /include \/etc\/nginx\/overlayhub\/securite\.conf;/);
  assert.match(bloc, /add_header Cache-Control "no-cache" always;/);
  assert.ok(bloc.includes(`add_header Content-Security-Policy "${CSP}" always;`), 'CSP stricte');
  assert.doesNotMatch(bloc, /proxy_pass|auth/, 'aucun passage par l\'api');
});

test('compose : docs/guide monté en lecture seule dans nginx', () => {
  assert.match(lire('docker-compose.yml'), /^\s+- \.\/docs\/guide:\/srv\/guide:ro$/m);
});

test('page de connexion : lien vers le livret', () => {
  assert.match(lire('panel/src/views/LoginView.vue'), /<a class="guide-btn ghost" href="\/guide\/">Guide d'installation<\/a>/);
});

test('livret : aucun script, aucune ressource chargée hors du serveur', () => {
  assert.doesNotMatch(html, /<script|\son[a-z]+=|javascript:/i);
  // Ressources chargées (src, feuilles de style) : toujours relatives
  for (const [, url] of html.matchAll(/\s(?:src|srcset)="([^"]+)"/g)) assert.doesNotMatch(url, /^(https?:)?\/\//, url);
  for (const [, url] of html.matchAll(/<link[^>]+href="([^"]+)"/g)) assert.doesNotMatch(url, /^(https?:)?\/\//, url);
  assert.doesNotMatch(lire('docs/guide/guide.css'), /url\(|@import/, 'CSS sans ressource externe');
});

test('livret : sommaire et ancres valides, images présentes et légères', () => {
  const ids = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
  for (const [, ancre] of html.matchAll(/href="#([^"]+)"/g)) assert.ok(ids.has(ancre), `ancre #${ancre}`);
  // Chaque balise <img>, quel que soit l'ordre de ses attributs
  const images = [...html.matchAll(/<img\b[^>]*>/g)].map(([balise]) => [/\ssrc="([^"]+)"/.exec(balise)?.[1], /\salt="([^"]*)"/.exec(balise)?.[1] ?? '', balise]);
  assert.ok(images.length >= 5);
  for (const [src, alt, balise] of images) {
    assert.ok(src, `src manquant : ${balise}`);
    const fichier = new URL(`../../docs/guide/${src}`, import.meta.url);
    assert.ok(existsSync(fichier), src);
    assert.ok(statSync(fichier).size < 200 * 1024, `${src} < 200 Ko`);
    assert.ok(alt.length > 10, `texte de remplacement : ${src}`);
  }
});

test('livret : trois parcours, Windows et macOS signalés comme non validés', () => {
  const MENTION = "Rédigé d'après la documentation de Docker, pas encore validé sur une vraie machine.";
  const section = (id) => {
    const debut = html.indexOf(`<section id="${id}"`);
    assert.ok(debut >= 0, id);
    return html.slice(debut, html.indexOf('</section>', debut));
  };
  assert.ok(!section('debian').includes(MENTION));
  assert.ok(section('windows').includes(MENTION));
  assert.ok(section('macos').includes(MENTION));
  for (const id of ['debian', 'windows', 'macos']) {
    assert.ok(section(id).includes('git clone https://github.com/sharin974/overlayhub-public.git'), `clone public : ${id}`);
    assert.ok(section(id).includes('./scripts/install.sh'), `install.sh : ${id}`);
  }
});
