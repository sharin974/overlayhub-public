// Arguments FFmpeg par profil et lecture de l'avancement
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ffmpegArgs, parseProgress } from '../src/worker/ffmpeg-args.js';

const args = (o) => ffmpegArgs({ input: 'in.mp4', output: 'out.conv.part', profile: '720p', loop: false, durationS: 10, ...o });
const value = (a, flag) => a[a.indexOf(flag) + 1];

test('720p et 1080p : VP9, CRF et hauteur, sortie WebM en dernier', () => {
  const a = args();
  assert.equal(value(a, '-c:v'), 'libvpx-vp9');
  assert.equal(value(a, '-crf'), '34');
  assert.match(value(a, '-vf'), /scale=-2:720.*format=yuv420p/);
  assert.equal(value(a, '-f'), 'webm');
  assert.equal(a.at(-1), 'out.conv.part');
  const b = args({ profile: '1080p' });
  assert.equal(value(b, '-crf'), '32');
  assert.match(value(b, '-vf'), /scale=-2:1080/);
});

test('alpha : transparence conservée', () => {
  const a = args({ profile: 'alpha' });
  assert.equal(value(a, '-pix_fmt'), 'yuva420p');
  assert.match(value(a, '-vf'), /format=yuva420p/);
  assert.match(value(args({ profile: 'alpha', loop: true }), '-filter_complex'), /format=yuva444p,split.*format=yuva420p/);
});

test('boucle douce : fondu enchaîné d’une seconde entre la fin et le début, sans son', () => {
  const a = args({ loop: true, fps: 25 });
  const graph = value(a, '-filter_complex');
  assert.match(graph, /xfade=transition=fade:duration=1:offset=8\b/);
  assert.match(graph, /fps=25/);
  assert.equal(value(a, '-map'), '[v]');
  assert.ok(a.includes('-an'));
  assert.match(a.join(' '), / -ac 2 -sn -dn /);
});

test('parseProgress', () => {
  assert.equal(parseProgress('out_time_ms=5000000', 10), 50);
  assert.equal(parseProgress('out_time_us=2500000', 10), 25);
  assert.equal(parseProgress('out_time_ms=99000000', 10), 100);
  assert.equal(parseProgress('out_time_ms=N/A', 10), null);
  assert.equal(parseProgress('frame=12', 10), null);
  assert.equal(parseProgress('out_time_ms=5000000', 0), null);
});
