<script setup>
// Accueil : les projets en vignettes, par espace (« Mes projets », puis chaque organisation), accès à l'assistant de création,
// actions de chaque projet, import et archives, espace disque. Version solo : une seule liste, sans organisations, et un seul projet
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import {
  session, ui, run, busy, listProjects, deleteProject, listArchives, archiveTicket, deleteArchive, downloadByTicket,
} from '../api.js';
import { replaceableProject, removeArchiveText } from '../archives.js';
import { isSolo, canCreateProject, emptyHomeText } from '../edition.js';
import { routeHash } from '../router.js';
import { formatSize } from '../format.js';
import Icon from '../components/Icon.vue';
import ArchiveList from '../components/ArchiveList.vue';
import ExportDialog from '../components/ExportDialog.vue';
import ImportDialog from '../components/ImportDialog.vue';
import ProjectDialog from '../components/ProjectDialog.vue';
import ProjectTile from '../components/ProjectTile.vue';

const data = ref({ perso: [], orgs: [], disk: null });
const loaded = ref(false);
const archives = ref(null); // null : pas encore lues
const loadArchives = async () => { archives.value = await listArchives(); };
const load = async () => { data.value = await listProjects(); loaded.value = true; await loadArchives(); };
const reload = () => run(load, 'projects:load');
onMounted(reload);

// Action sur un projet. Renvoie true si elle a réussi, sans attendre la relecture de la liste : une relecture
// en échec ne doit pas faire croire que l'action a raté (sinon on la relance, et la copie est faite deux fois).
// `report` : où afficher l'erreur de l'action (par défaut l'en-tête)
async function act(key, fn, report) {
  const done = await run(async () => { await fn(); return true; }, key, report);
  refresh(done);
  return done;
}

// Liste relue même après un échec (projet supprimé entre-temps, par exemple). Pas par run(), qui effacerait
// le message de l'action.
async function refresh(done) {
  try {
    await load();
  } catch (e) {
    if (done) ui.error = `C’est fait, mais la liste n’a pas été relue (${e.message})`;
  }
  await keepFocus();
}

// Vignette disparue (supprimée, transférée) avec le focus : on le reprend sur le titre
async function keepFocus() {
  await nextTick();
  if (document.activeElement === document.body) document.querySelector('main h1')?.focus();
}
function closeDialog() {
  dialog.value = null;
  keepFocus();
}

// ---------- Export, import, archives ----------

const exporting = ref(null); // { mode: export | archive, project }
const importing = ref(null); // { archive } : null pour l'import d'un fichier
const reportBox = ref(null);

// Liste relue à l'ouverture : « EN DIRECT » et le projet à remplacer doivent être à jour
function openExport(mode, project) {
  ui.report = null;
  exporting.value = { mode, project };
  refresh(false);
}
function openImport(archive = null) {
  ui.report = null;
  importing.value = { archive };
  refresh(false);
}
const allProjects = computed(() => projects.value.map((p) => p.project));
const exportTarget = computed(() => exporting.value
  && (allProjects.value.find((p) => p.id === exporting.value.project.id) ?? exporting.value.project));
const replaced = computed(() => replaceableProject(session.user, allProjects.value));

// Fin d'un archivage, d'une restauration ou d'un import (réussi ou non), boîte encore là ou non : listes relues
watch(() => ui.revision, () => refresh(!!ui.report));
// Boîte fermée après une réussite : bilan sous les yeux et lu par le lecteur d'écran
async function focusReport(done) {
  if (!done) return keepFocus();
  await nextTick();
  reportBox.value?.focus();
}
function closeExport(done) {
  exporting.value = null;
  focusReport(done);
}
function closeImport(done) {
  importing.value = null;
  focusReport(done);
}
watch(() => ui.report, () => nextTick(() => reportBox.value?.scrollIntoView({ block: 'nearest' })));

async function downloadArchive(a) {
  await run(async () => downloadByTicket((await archiveTicket(a.id)).ticket), `archives:dl:${a.id}`);
}
function removeArchive(a) {
  if (!confirm(removeArchiveText(a.name))) return;
  act(`archives:del:${a.id}`, () => deleteArchive(a.id));
}

const solo = computed(() => isSolo(session.user));
// Projets d'un espace, avec le droit de les supprimer (dans une organisation : admins seulement)
const owned = (projects, canDelete) => projects.map((project) => ({ project, canDelete }));
const spaces = computed(() => {
  const perso = { orgId: null, title: 'Mes projets', role: null, items: owned(data.value.perso, true) };
  const orgs = data.value.orgs.map((o) => ({ orgId: o.id, title: o.name, role: o.role, items: owned(o.projects, o.role === 'admin') }));
  // Solo : pas de regroupement (un serveur passé de « complet » à « solo » garde l'accès à tous ses projets)
  if (solo.value) return [{ ...perso, items: [...perso.items, ...orgs.flatMap((o) => o.items)] }];
  return [perso, ...orgs];
});
const projects = computed(() => spaces.value.flatMap((s) => s.items));
const empty = computed(() => loaded.value && !projects.value.length);
// Case de création seulement une fois le compte lu (complet ou solo ?) et, en solo, la liste lue :
// sinon elle apparaîtrait puis disparaîtrait
const creatable = computed(() => !!session.user
  && canCreateProject(session.user, projects.value) && (!solo.value || loaded.value));
const limited = computed(() => !canCreateProject(session.user, projects.value));

const disk = computed(() => {
  const d = data.value.disk;
  if (!d) return null;
  return { ...d, used: d.total - d.free, pct: Math.round(((d.total - d.free) / d.total) * 100) };
});

const dialog = ref(null); // { mode, project } de la boîte ouverte
const show = (mode, project) => { dialog.value = { mode, project }; };
function remove(p) {
  const onAir = p.live > 0
    ? `\n\nCe projet est EN DIRECT (${p.live} sortie${p.live > 1 ? 's connectées' : ' connectée'}) : ses inputs vMix deviendront vides.`
    : '';
  if (!confirm(`Supprimer « ${p.name} » et tous ses fichiers ? C’est définitif.${onAir}`)) return;
  act(`projects:del:${p.id}`, () => deleteProject(p.id));
}
</script>

<template>
  <div class="home">
    <div v-if="ui.report" ref="reportBox" class="card report" role="status" tabindex="-1">
      <div class="report-head">
        <strong class="grow">{{ ui.report.title }}</strong>
        <button type="button" class="ghost icon" aria-label="Fermer ce message" @click="ui.report = null"><Icon name="close" /></button>
      </div>
      <p v-for="w in ui.report.warnings" :key="w" class="report-warn"><Icon name="alert" /> <span>{{ w }}</span></p>
      <p v-for="n in ui.report.notes" :key="n">{{ n }}</p>
      <p v-if="ui.report.projectId"><a :href="routeHash({ name: 'project', id: ui.report.projectId, tab: 'sorties' })">Voir ses adresses</a></p>
    </div>

    <section v-for="s in spaces" :key="s.orgId ?? 'perso'" class="space">
      <div class="space-head">
        <h1 v-if="s.orgId === null" tabindex="-1">{{ s.title }}</h1>
        <h2 v-else>{{ s.title }}</h2>
        <a v-if="s.role === 'admin'" :href="routeHash({ name: 'org', id: s.orgId })" :aria-label="`Gérer les membres de ${s.title}`">Gérer les membres</a>
      </div>

      <template v-if="s.orgId === null">
        <p v-if="!loaded && busy('projects:load')" class="muted" role="status">Chargement des projets…</p>
        <p v-else-if="!loaded" class="muted">
          Liste des projets non chargée. <button type="button" class="ghost small" @click="reload">Réessayer</button>
        </p>
        <p v-else-if="empty" class="muted">
          {{ emptyHomeText(session.user) }}
        </p>
      </template>

      <ul class="tiles">
        <li v-if="s.orgId === null && creatable">
          <a class="new-tile" :href="routeHash({ name: 'new' })">
            <Icon name="plus" /> Nouvel overlay complet
          </a>
        </li>
        <li v-else-if="s.orgId === null && limited">
          <p class="new-tile limit">La version solo est limitée à un projet.</p>
        </li>
        <li v-if="s.orgId === null && loaded && session.user">
          <button type="button" class="new-tile" aria-haspopup="dialog" @click="openImport()"><Icon name="upload" /> Importer</button>
        </li>
        <ProjectTile v-for="{ project: p, canDelete } in s.items" :key="p.id" :project="p" :can-duplicate="!solo"
          :can-transfer="!solo && s.orgId === null && data.orgs.length > 0" :can-delete="canDelete"
          @rename="show('rename', p)" @duplicate="show('duplicate', p)" @transfer="show('transfer', p)" @export="openExport('export', p)" @archive="openExport('archive', p)" @remove="remove" />
      </ul>
      <p v-if="s.orgId !== null && !s.items.length" class="muted">Aucun projet.</p>
    </section>

    <ArchiveList v-if="archives?.length" :archives="archives" :user="session.user" :solo="solo"
      @download="downloadArchive" @restore="openImport" @remove="removeArchive" />

    <footer v-if="disk" class="disk">
      <div class="disk-bar" aria-hidden="true"><span :style="{ width: `${disk.pct}%` }"></span></div>
      <span class="muted">Disque du serveur : {{ formatSize(disk.used) }} utilisés sur {{ formatSize(disk.total) }} — {{ formatSize(disk.free) }} libres</span>
    </footer>

    <ProjectDialog v-if="dialog" :mode="dialog.mode" :project="dialog.project" :orgs="solo ? [] : data.orgs" :act="act" @close="closeDialog" />
    <ExportDialog v-if="exporting" :mode="exporting.mode" :project="exportTarget" :projects="allProjects" @close="closeExport" />
    <ImportDialog v-if="importing" :archive="importing.archive" :orgs="solo ? [] : data.orgs" :solo="solo"
      :replaced="replaced" :projects="allProjects" @close="closeImport" />
  </div>
</template>
