// Petit site MOHD (docs/mohd/), publié sur GitHub Pages : pages statiques, sans script ni ressource externe
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const RACINE = new URL('../../', import.meta.url);
const lire = (chemin) => readFileSync(new URL(chemin, RACINE), 'utf8');
const PAGES = ['index.html', 'telecharger.html', 'installer.html', 'composants.html', 'maintenir.html'];
// Seuls sites externes vers lesquels une page peut renvoyer (manuel, téléchargements et documentation NDI).
// Le manuel complet (docs/guide) est copié avec le site MOHD sur le LXC, sous /guide/.
const MANUEL = 'https://mohd.makeyourclutch.re/guide/';
const HOTES = ['mohd.makeyourclutch.re', 'rufus.ie', 'etcher.balena.io', 'ndi.video', 'docs.ndi.video'];
const page = (nom) => lire(`docs/mohd/${nom}`);
const ids = (html) => new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
const texte = (html) => html.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');

test('site MOHD : pages sans script ni ressource externe, liées à mohd.css et au manuel', () => {
  for (const nom of PAGES) {
    const html = page(nom);
    assert.match(html, /<html lang="fr">/, nom);
    assert.doesNotMatch(html, /<script|\son[a-z]+=|javascript:|\sstyle=|<style|<iframe/i, nom);
    assert.match(html, /<link rel="stylesheet" href="mohd\.css">/, nom);
    assert.match(html, /<a href="maintenir\.html"( aria-current="page")?>Maintenir<\/a>/, nom);
    assert.match(html, new RegExp(`<a href="${MANUEL}">Manuel d'utilisation</a>`), nom);
    assert.doesNotMatch(html, /\.\.\/guide/, nom);
    for (const [, url] of html.matchAll(/\s(?:src|srcset)="([^"]+)"/g)) assert.doesNotMatch(url, /^([a-z]+:)?\/\//i, url);
    for (const [, url] of html.matchAll(/<link[^>]+href="([^"]+)"/g)) assert.doesNotMatch(url, /^([a-z]+:)?\/\//i, url);
  }
});

test('site MOHD : liens internes résolus, liens externes en https vers les seuls téléchargements', () => {
  for (const nom of PAGES) {
    for (const [, url] of page(nom).matchAll(/\s(?:href|src)="([^"]+)"/g)) {
      if (/^[a-z]+:/i.test(url)) {
        assert.match(url, /^https:\/\//, url);
        assert.ok(HOTES.includes(new URL(url).hostname), `${nom} : ${url}`);
        if (new URL(url).hostname === 'mohd.makeyourclutch.re') {
          const [adresse, ancre] = url.split('#');
          assert.equal(adresse, MANUEL, url);
          if (ancre) assert.ok(ids(lire('docs/guide/index.html')).has(ancre), `${nom} : ancre ${url}`);
        }
        continue;
      }
      const [chemin, ancre] = url.split('#');
      let cible = new URL(chemin || nom, new URL(`docs/mohd/${nom}`, RACINE));
      if (cible.pathname.endsWith('/')) cible = new URL('index.html', cible);
      assert.ok(existsSync(cible), `${nom} : ${url}`);
      if (ancre) assert.ok(ids(readFileSync(cible, 'utf8')).has(ancre), `${nom} : ancre ${url}`);
    }
  }
});

test('site MOHD : CSS à la charte, polices locales avec leurs licences, logo', () => {
  const css = lire('docs/mohd/mohd.css');
  for (const couleur of ['#ec2443', '#ec5d73', '#030030']) assert.ok(css.includes(couleur), couleur);
  assert.doesNotMatch(css, /@import|url\(\s*["']?([a-z]+:|\/\/)/i);
  const polices = [...css.matchAll(/url\("([^"]+)"\)/g)].map((m) => m[1]);
  assert.equal(polices.length, 3);
  for (const fichier of [...polices, 'polices/OFL-Poppins.txt', 'polices/OFL-OpenSans.txt', 'logo-myc.png']) {
    assert.ok(existsSync(new URL(`docs/mohd/${fichier}`, RACINE)), fichier);
  }
});

test('téléchargement : plusieurs miroirs à définir, SHA-256, avertissement de la session d\'essai', () => {
  const html = page('telecharger.html');
  assert.ok([...html.matchAll(/href="#lien-a-definir"/g)].length >= 2);
  assert.match(html, /SHA-256/);
  assert.match(texte(html), /tout ce qui est fait dans la session d'essai disparaît à l'extinction ; pensez à Exporter votre projet/i);
});

test('présentation : configuration requise', () => {
  const t = texte(page('index.html'));
  for (const attendu of ['x86-64', 'UEFI', '8 Go de RAM', 'clé USB de 8 Go']) assert.ok(t.includes(attendu), attendu);
});

test('installation : gravure, compte unique, mises à jour', () => {
  const t = texte(page('installer.html'));
  for (const attendu of ['Rufus', 'balenaEtcher', 'http://<nom>.local'.replace('<nom>', '&lt;nom&gt;'), 'sudo mohd-maj off',
    'sudo mohd-maj on', '/etc/mohd/maj-echec', 'sudo mohd-bienvenue --premier', 'Options IA (Beta)']) {
    assert.ok(t.includes(attendu), attendu);
  }
});

test('composants : chaque composant de l\'installateur, et le NDI', () => {
  const yaml = lire('mohd/calamares/modules/netinstall.yaml');
  const groupe = yaml.slice(yaml.indexOf('- name: "Composants MOHD"'), yaml.indexOf('- name: "CachyOS required'));
  const noms = [...groupe.matchAll(/^ {6}- name: "([^"]+)"/gm)].map((m) => m[1]);
  assert.ok(noms.length >= 11, noms.join(', '));
  const html = page('composants.html');
  const titres = [...html.matchAll(/<h2[^>]*>([^<]+)<\/h2>/g)].map((m) => m[1]);
  for (const nom of noms) assert.ok(titres.includes(nom), nom);
  const t = texte(html);
  for (const attendu of ['Companion Satellite', '16622', 'pas de mot de passe', 'Install_NDI_SDK_v6_Linux.tar.gz',
    'sudo mohd-ndi', 'NDI Access Manager', '5959', 'VLAN']) assert.ok(t.includes(attendu), attendu);
});

test('maintenir : sept sections, commandes identiques à MAINTENANCE.md', () => {
  const md = lire('mohd/MAINTENANCE.md').replaceAll('\r\n', '\n');
  const html = page('maintenir.html').replaceAll('\r\n', '\n');
  const clair = (s) => s.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');
  const titres = [...md.matchAll(/^## (.+)$/gm)].map((m) => m[1]);
  assert.deepEqual(titres.map((t) => t.slice(0, 2)), ['1.', '2.', '3.', '4.', '5.', '6.', '7.']);
  assert.deepEqual([...html.matchAll(/<h2[^>]*>(.*?)<\/h2>/g)].map((m) => clair(m[1])), titres);
  const blocs = [...md.matchAll(/^```\w*\n([\s\S]*?)\n```$/gm)].map((m) => m[1]);
  assert.deepEqual([...html.matchAll(/<pre><code>([\s\S]*?)<\/code><\/pre>/g)].map((m) => clair(m[1])), blocs);
  for (const attendu of ['publier-mohd.sh', '--depot-seul', 'cle-depot.sh', 'mohd-composants', 'makepkg -si', 'mohd-publie',
    'miroir-serveur', 'QLC+', 'VDO.Ninja', 'mohd-syncthing']) {
    assert.ok(md.includes(attendu), attendu);
    assert.ok(clair(html).includes(attendu), attendu);
  }
});

test('composants : gestionnaire, composants à venir', () => {
  const t = texte(page('composants.html'));
  for (const attendu of ['Syncthing', 'WireGuard', 'IA locale', 'sudo mohd-composants', 'QLC+', 'VDO.Ninja', 'à venir par le dépôt']) {
    assert.ok(t.includes(attendu), attendu);
  }
  assert.match(texte(page('installer.html')), /sudo mohd-composants/);
});

test('livret et README : renvois vers MOHD', () => {
  assert.match(lire('docs/guide/index.html'), /href="https:\/\/mohd\.makeyourclutch\.re\/"/);
  assert.match(lire('README.md'), /mohd\/fabriquer-iso\.sh <tag>/);
  assert.match(lire('README.md'), /\]\(mohd\/MAINTENANCE\.md\)/);
});
