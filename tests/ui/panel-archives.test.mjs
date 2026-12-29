// Export, import et archivage côté panel (panel/src/archives.js, sans navigateur)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ARCHIVE_WARNING, KEYS_CHANGED, expiryText, liveWarning, archiveText, replaceText, missingText,
  spaceLabel, projectActions, archiveActions, replaceableProject, sendingText, spaceHint, thenBump, removeArchiveText,
} from '../../panel/src/archives.js';

// Dates construites en heure locale : le décompte se fait en jours du calendrier
const now = new Date(2026, 11, 29, 10, 0).getTime();
const at = (day, hour) => new Date(2026, 11, day, hour, 0).toISOString();

test('expiryText : jours du calendrier restants', () => {
  assert.equal(expiryText(at(32, 9), now), 'Expire dans 3 jours');
  assert.equal(expiryText(at(30, 1), now), 'Expire dans 1 jour');
  assert.equal(expiryText(at(29, 23), now), 'Expire aujourd’hui');
  assert.equal(expiryText(at(28, 23), now), 'Expire aujourd’hui');
});

test('archiveText : projet retiré et consigne exacte ; avertissement si EN DIRECT', () => {
  assert.equal(ARCHIVE_WARNING, 'Téléchargez l\'archive et rangez-la en lieu sûr (disque, NAS) si vous souhaitez la conserver : elle sera supprimée du serveur dans 30 jours.');
  assert.deepEqual(archiveText({ name: 'Gala', live: 0 }), {
    intro: 'Le projet « Gala » sera retiré.', warning: ARCHIVE_WARNING, onAir: '',
  });
  assert.equal(archiveText({ name: 'Gala', live: 1 }).onAir,
    'Ce projet est EN DIRECT (1 sortie connectée) : ses inputs vMix deviendront vides.');
  assert.match(archiveText({ name: 'Gala', live: 3 }).onAir, /EN DIRECT \(3 sorties connectées\)/);
});

test('liveWarning : rappel avant une copie de fichiers si un projet est EN DIRECT', () => {
  assert.equal(liveWarning([{ live: 0 }]), '');
  assert.equal(liveWarning([{ live: 0 }, { live: 2 }]),
    'Un projet est EN DIRECT : la copie des fichiers charge le serveur, attendez la fin si possible.');
});

test('replaceText : projet remplacé en version solo', () => {
  assert.equal(replaceText('Gala'), 'Ce projet remplacera « Gala ». Le projet actuel et ses fichiers seront supprimés ; les adresses vMix et Companion sont gardées.');
});

test('replaceableProject : en solo avec un seul projet seulement', () => {
  const solo = { edition: 'solo' };
  const p = { id: 1, name: 'Gala' };
  assert.equal(replaceableProject(solo, [p]), p);
  assert.equal(replaceableProject(solo, []), null);
  assert.equal(replaceableProject(solo, [p, { id: 2 }]), null); // le serveur refuse : son message s'affiche
  assert.equal(replaceableProject({}, [p]), null);
});

test('missingText : médias manquants nommés, rien si tout y est', () => {
  assert.equal(missingText([]), '');
  assert.equal(missingText(undefined), '');
  assert.equal(missingText(['logo.png']), '1 média manquant sur le serveur, absent de l’archive : logo.png.');
  assert.equal(missingText(['a.png', 'b.webm']), '2 médias manquants sur le serveur, absents de l’archive : a.png, b.webm.');
});

test('spaceLabel : perso, organisation, organisation supprimée', () => {
  assert.equal(spaceLabel({ space: { kind: 'perso' } }), 'Mes projets');
  assert.equal(spaceLabel({ space: { kind: 'perso' }, ownerUsername: 'alice', canDownload: false }), 'Personnel (alice)');
  assert.equal(spaceLabel({ space: { kind: 'perso' }, ownerUsername: 'admin', canDownload: true }), 'Mes projets');
  assert.equal(spaceLabel({ space: { kind: 'org', id: 1, name: 'Asso' } }), 'Asso');
  assert.equal(spaceLabel({ space: { kind: 'org', id: 1, name: null } }), 'Organisation supprimée');
});

test('projectActions : Exporter pour tout membre, Archiver avec le droit de suppression', () => {
  assert.deepEqual(projectActions(false), ['export']);
  assert.deepEqual(projectActions(true), ['export', 'archive']);
});

test('archiveActions : l’administrateur ne fait que supprimer les archives des autres', () => {
  const admin = { isAdmin: true };
  const org = { kind: 'org', id: 1, name: 'Asso' };
  assert.deepEqual(archiveActions({ canDownload: true, space: org }, {}), ['download', 'restore', 'delete']);
  assert.deepEqual(archiveActions({ canDownload: false, space: org }, admin), ['delete']);
  // Organisation disparue : l'administrateur peut la reprendre dans son espace
  assert.deepEqual(archiveActions({ canDownload: false, space: { ...org, name: null } }, admin), ['restore', 'delete']);
});

test('sendingText : avancement puis traitement par le serveur', () => {
  assert.equal(sendingText(0), 'Envoi du fichier : 0 %');
  assert.equal(sendingText(42), 'Envoi du fichier : 42 %');
  assert.equal(sendingText(100), 'Fichier envoyé. Vérification et import en cours…');
});

test('spaceHint : rappel seulement pour une erreur d’espace', () => {
  assert.equal(spaceHint('Espace disque insuffisant : il manque 2 Go pour importer ce fichier'),
    'Pendant un import, le serveur a besoin d’environ trois fois la taille du fichier en espace libre.');
  assert.equal(spaceHint('Fichier .ohub attendu'), '');
});

test('KEYS_CHANGED : texte demandé', () => {
  assert.equal(KEYS_CHANGED, 'Nouvelles adresses : refaites les inputs vMix et les boutons Companion');
});

// La boîte de dialogue peut disparaître pendant l'opération : c'est le compteur, pas elle, qui fait relire les listes
test('thenBump : compteur avancé à la fin de l’opération, réussie ou non', async () => {
  const state = { revision: 0 };
  let finish;
  const pending = thenBump(() => new Promise((resolve) => { finish = resolve; }), state);
  assert.equal(state.revision, 0); // rien avant la fin
  finish('ok');
  assert.equal(await pending, 'ok');
  assert.equal(state.revision, 1);
  await assert.rejects(thenBump(async () => { throw new Error('refus'); }, state), /refus/);
  assert.equal(state.revision, 2);
});

test('removeArchiveText : la perte sans copie est annoncée', () => {
  assert.equal(removeArchiveText('Gala'), 'Supprimer maintenant l’archive « Gala » ? Sans copie téléchargée, le projet est perdu.');
});
