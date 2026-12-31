// Services facultatifs (Companion, Ontime) : derrière un profil Compose, et eux seuls
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const lire = (chemin) => readFileSync(new URL(`../../${chemin}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const compose = lire('docker-compose.yml');
// Bloc de chaque service : clés indentées de deux espaces sous « services: »
const services = Object.fromEntries(compose.split(/^services:\n/m)[1].split(/^ {2}(?=[\w-]+:$)/m).slice(1)
  .map((bloc) => [bloc.slice(0, bloc.indexOf(':')), bloc]));

test('profils : companion, ollama et ontime seulement', () => {
  const profils = Object.entries(services).filter(([, b]) => /^ {4}profiles:/m.test(b)).map(([n]) => n);
  assert.deepEqual(profils.sort(), ['companion', 'ollama', 'ontime']);
  assert.match(services.companion, /profiles: \[companion\]/);
  assert.match(services.ontime, /profiles: \[ontime\]/);
});

test('images épinglées dans .env.example, profils inactifs par défaut', () => {
  const env = lire('.env.example');
  assert.match(services.companion, /image: ghcr\.io\/bitfocus\/companion\/companion:\$\{COMPANION_VERSION:-(v[\d.]+)\}/);
  assert.match(services.ontime, /image: getontime\/ontime:\$\{ONTIME_VERSION:-(v[\d.]+)\}/);
  for (const [nom, cle] of [['companion', 'COMPANION_VERSION'], ['ontime', 'ONTIME_VERSION']]) {
    const version = new RegExp(`^${cle}=(v[\\d.]+)$`, 'm').exec(env)?.[1];
    assert.ok(version && services[nom].includes(`\${${cle}:-${version}}`), `${cle} identique dans les deux fichiers`);
  }
  assert.match(env, /^COMPOSE_PROFILES=$/m);
  assert.match(env, /^OVERLAYHUB_LIVE=false$/m);
  assert.match(compose, /OVERLAYHUB_LIVE: \$\{OVERLAYHUB_LIVE:-false\}/);
});

test('ports : Companion Satellite publié, interfaces réglables, pas de bus USB', () => {
  const env = lire('.env.example');
  for (const port of [
    '"${COMPANION_BIND:-0.0.0.0}:${COMPANION_PORT:-8000}:8000"',
    '"${COMPANION_BIND:-0.0.0.0}:${COMPANION_SATELLITE_PORT:-16622}:16622"',
  ]) assert.ok(services.companion.includes(port), port);
  assert.ok(services.ontime.includes('"${ONTIME_BIND:-0.0.0.0}:${ONTIME_PORT:-4001}:4001"'));
  for (const ligne of ['COMPANION_BIND=0.0.0.0', 'COMPANION_SATELLITE_PORT=16622', 'ONTIME_BIND=0.0.0.0']) {
    assert.match(env, new RegExp(`^${ligne}$`, 'm'));
  }
  assert.doesNotMatch(services.companion, /\/dev\/bus\/usb|device_cgroup_rules|^ {4}devices:/m);
});

test('ollama : sous profil, aucun port, carte NVIDIA réservée, version épinglée', () => {
  const bloc = services.ollama;
  assert.match(bloc, /profiles: \[ollama\]/);
  assert.doesNotMatch(bloc, /^ {4}ports:/m);
  assert.match(bloc, /driver: nvidia\n\s+count: all\n\s+capabilities: \[gpu\]/);
  assert.ok(bloc.includes('${DATA_DIR:-./data}/ollama:/root/.ollama'));
  const version = /^OLLAMA_VERSION=(\d[\d.]+)$/m.exec(lire('.env.example'))?.[1];
  assert.ok(version && bloc.includes(`image: ollama/ollama:\${OLLAMA_VERSION:-${version}}`), 'version identique dans les deux fichiers');
});
