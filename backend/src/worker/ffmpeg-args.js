// Arguments FFmpeg d'une conversion vers WebM VP9 (fonds d'écran lisibles par vMix) et lecture de l'avancement

const VIDEO = {
  '1080p': { crf: 32, scale: 'scale=-2:1080' },
  '720p': { crf: 34, scale: 'scale=-2:720' },
  alpha: { crf: 32, scale: null }, // transparence : taille d'origine
};

// fps : cadence de la source, utilisée par la seule boucle douce (xfade exige une cadence constante)
export function ffmpegArgs({ input, output, profile, loop, durationS, fps = 30 }) {
  const { crf, scale } = VIDEO[profile];
  const alpha = profile === 'alpha';
  const pixFmt = alpha ? 'yuva420p' : 'yuv420p';
  let filters;
  if (loop) {
    // La sortie va de la 1re seconde à la fin, puis fond vers la 1re seconde : elle finit où elle commence.
    // xfade ne travaille qu'en 4:4:4, d'où le format de travail avant le fondu
    const prepare = [scale, `format=${alpha ? 'yuva444p' : 'yuv444p'}`, 'split'].filter(Boolean).join(',');
    const graph = `[0:v]${prepare}[a][b];`
      + `[a]trim=start=1,setpts=PTS-STARTPTS,fps=${fps}[main];`
      + `[b]trim=end=1,setpts=PTS-STARTPTS,fps=${fps}[head];`
      + `[main][head]xfade=transition=fade:duration=1:offset=${+(durationS - 2).toFixed(3)},format=${pixFmt}[v]`;
    filters = ['-filter_complex', graph, '-map', '[v]', '-an'];
  } else {
    filters = ['-vf', [scale, `format=${pixFmt}`].filter(Boolean).join(','), '-c:a', 'libopus', '-b:a', '128k'];
  }
  return ['-hide_banner', '-nostats', '-loglevel', 'error', '-progress', 'pipe:1', '-y', '-i', input,
    ...filters,
    '-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', String(crf), '-deadline', 'good', '-cpu-used', '2', '-row-mt', '1',
    '-pix_fmt', pixFmt,
    ...(alpha ? ['-auto-alt-ref', '0', '-metadata:s:v:0', 'alpha_mode=1'] : []),
    // Stéréo (libopus refuse le 5.1(side)), sans sous-titres ni données (le muxer WebM échoue dessus)
    '-ac', '2', '-sn', '-dn',
    '-f', 'webm', output];
}

// Ligne de « -progress » → pourcentage ; null si elle ne dit rien. out_time_ms est bien en microsecondes
export function parseProgress(line, durationS) {
  const match = /^out_time_(?:us|ms)=(\d+)/.exec(line);
  if (!match || !(durationS > 0)) return null;
  return Math.min(100, Math.round(Number(match[1]) / 1e4 / durationS));
}
