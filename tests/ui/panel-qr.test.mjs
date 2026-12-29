// QR code du lien de pilotage par téléphone (panel/src/qr.js) : SVG local, sans script ni ressource externe
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { qrSvg } from '../../panel/src/qr.js';

const URL_PILOTE = 'http://192.168.1.10/#/pilote/Ab3_-xYz0123456789AbCdE';

test('qrSvg : balise <svg> sans script, gestionnaire d’événement ni ressource externe', () => {
  const svg = qrSvg(URL_PILOTE);
  assert.ok(svg.startsWith('<svg'));
  assert.ok(svg.endsWith('</svg>'));
  assert.doesNotMatch(svg, /<script/i);
  assert.doesNotMatch(svg, /\son[a-z]+\s*=/i);
  assert.doesNotMatch(svg, /href|url\(|<image/i);
});

test('qrSvg : taille libre (fixée par le CSS), fond blanc, contenu propre au texte', () => {
  const svg = qrSvg(URL_PILOTE);
  assert.match(svg, /viewBox="0 0 \d+ \d+"/);
  assert.doesNotMatch(svg, /\s(width|height)="\d+px"/);
  assert.match(svg, /fill="white"/);
  assert.notEqual(svg, qrSvg(`${URL_PILOTE}x`));
});
