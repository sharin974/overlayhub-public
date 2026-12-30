// Faux ffmpeg / ffprobe des tests du worker. Le contenu de la « vidéo » source choisit le comportement
import fs from 'node:fs';

const args = process.argv.slice(2);
if (args.includes('-show_entries')) { // ffprobe
  if (fs.readFileSync(args.at(-1), 'latin1').includes('MODE:illisible')) process.exit(1);
  console.log(JSON.stringify({ streams: [{ avg_frame_rate: '25/1' }], format: { duration: '10.0' } }));
} else {
  const source = fs.readFileSync(args[args.indexOf('-i') + 1], 'latin1');
  const output = args.at(-1);
  fs.writeFileSync(output, 'webm');
  if (process.env.FAKE_LOG) fs.writeFileSync(process.env.FAKE_LOG, JSON.stringify({ pid: process.pid, output }));
  console.log('out_time_ms=5000000');
  if (source.includes('MODE:fail')) {
    console.error(`Erreur sur ${output}`);
    process.exit(1);
  }
  if (source.includes('MODE:gros')) fs.writeFileSync(output, Buffer.alloc(2 * 1024 * 1024));
  if (source.includes('MODE:slow')) setInterval(() => {}, 1000);
}
