// Conversions vidéo de l'onglet Médias : fonctions pures (testées sans Vue)

export function formatJob(job) {
  if (job.status === 'running') return `${job.progress} %`;
  if (job.status === 'done') return 'Terminé';
  if (job.status === 'failed') return `Échec : ${job.error}`;
  return job.status === 'cancelled' ? 'Annulée' : 'En attente';
}

export const isActive = (job) => job.status === 'queued' || job.status === 'running';

// Liste affichée : tâches actives et les 10 dernières terminées, plus récentes d'abord
export function visibleJobs(jobs) {
  const finished = new Set(jobs.filter((j) => !isActive(j)).slice(-10));
  return jobs.filter((j) => isActive(j) || finished.has(j)).reverse();
}

export const upsertJob = (jobs, job) => (jobs.some((j) => j.id === job.id)
  ? jobs.map((j) => (j.id === job.id ? job : j))
  : [...jobs, job]);
