// Conversions vidéo (onglet Médias) : libellés et mise à jour de la liste
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatJob, upsertJob, visibleJobs } from '../../panel/src/jobs.js';

test('formatJob : libellé de chaque état', () => {
  assert.equal(formatJob({ status: 'queued', progress: 0 }), 'En attente');
  assert.equal(formatJob({ status: 'running', progress: 42 }), '42 %');
  assert.equal(formatJob({ status: 'done', progress: 100 }), 'Terminé');
  assert.equal(formatJob({ status: 'failed', error: 'Vidéo illisible' }), 'Échec : Vidéo illisible');
  assert.equal(formatJob({ status: 'cancelled' }), 'Annulée');
});

test('upsertJob : remplace la tâche connue, ajoute la nouvelle à la fin', () => {
  const jobs = [{ id: 1, status: 'queued' }];
  const after = upsertJob(upsertJob(jobs, { id: 2, status: 'queued' }), { id: 1, status: 'running' });
  assert.deepEqual(after, [{ id: 1, status: 'running' }, { id: 2, status: 'queued' }]);
  assert.deepEqual(jobs, [{ id: 1, status: 'queued' }]);
});

test('visibleJobs : toutes les tâches actives et les 10 dernières terminées, plus récentes d\u2019abord', () => {
  const done = Array.from({ length: 12 }, (_, i) => ({ id: i + 2, status: 'done' }));
  const shown = visibleJobs([{ id: 1, status: 'running' }, ...done, { id: 14, status: 'queued' }]).map((j) => j.id);
  assert.deepEqual(shown, [14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 1]);
});
