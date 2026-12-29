<script setup>
// Vignette d'un projet : aperçu (type · style, « EN DIRECT »), nom (lien qui couvre la vignette), menu d'actions
import { computed } from 'vue';
import { busy } from '../api.js';
import { projectActions } from '../archives.js';
import { formatDay } from '../format.js';
import { useMenuButton } from '../menuButton.js';
import { routeHash } from '../router.js';
import Icon from './Icon.vue';

const props = defineProps({
  project: { type: Object, required: true },
  canDuplicate: Boolean,
  canTransfer: Boolean,
  canDelete: Boolean,
});
const emit = defineEmits(['rename', 'duplicate', 'transfer', 'export', 'archive', 'remove']);

const { open, wrap, button, openMenu, closeMenu, onButtonKey, onMenuKey, onEscape, onFocusOut } = useMenuButton();

const TYPES = { libre: 'Libre', talkshow: 'Talkshow', 'jeux-irl': 'Jeux IRL' };
const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const kind = computed(() => `${TYPES[props.project.type] || props.project.type} · ${capital(props.project.style)}`);
const actions = computed(() => projectActions(props.canDelete));
const created = computed(() => formatDay(props.project.createdAt));
const href = computed(() => routeHash({ name: 'project', id: props.project.id, tab: 'regie' }));

// Le focus revient d'abord sur « … » : la boîte de dialogue l'y rendra à sa fermeture
function pick(action) {
  closeMenu(true);
  emit(action, props.project);
}
</script>

<template>
  <li class="tile">
    <div class="tile-thumb">
      <span class="tile-kind">{{ kind }}</span>
      <span v-if="project.live > 0" class="onair-pill">EN DIRECT</span>
    </div>
    <div class="tile-foot">
      <div class="grow">
        <a class="tile-link" :href="href">{{ project.name }}</a>
        <span class="muted">
          <template v-if="project.live > 0">{{ project.live }} sortie{{ project.live > 1 ? 's connectées' : ' connectée' }}</template>
          <template v-else>Créé le {{ created }}</template>
        </span>
      </div>
      <div ref="wrap" class="tile-menu" :class="{ open }" @keydown.esc="onEscape" @focusout="onFocusOut">
        <button ref="button" type="button" class="ghost icon" aria-haspopup="menu" :aria-expanded="open"
          :aria-controls="`project-menu-${project.id}`" :aria-label="`Actions du projet ${project.name}`"
          @click="open ? closeMenu() : openMenu()" @keydown="onButtonKey">
          <Icon name="more" />
        </button>
        <ul v-show="open" :id="`project-menu-${project.id}`" class="menu" role="menu" :aria-label="`Projet ${project.name}`" @keydown="onMenuKey">
          <li role="none"><button type="button" role="menuitem" tabindex="-1" @click="pick('rename')"><Icon name="edit" /> Renommer</button></li>
          <li v-if="canDuplicate" role="none"><button type="button" role="menuitem" tabindex="-1" @click="pick('duplicate')"><Icon name="plus" /> Dupliquer</button></li>
          <li v-if="canTransfer" role="none"><button type="button" role="menuitem" tabindex="-1" @click="pick('transfer')"><Icon name="users" /> Transférer vers une org</button></li>
          <li v-if="actions.includes('export')" role="none"><button type="button" role="menuitem" tabindex="-1" @click="pick('export')"><Icon name="download" /> Exporter</button></li>
          <template v-if="canDelete">
            <li class="sep" role="separator"></li>
            <li v-if="actions.includes('archive')" role="none"><button type="button" role="menuitem" tabindex="-1" @click="pick('archive')"><Icon name="archive" /> Archiver</button></li>
            <li role="none">
              <button type="button" role="menuitem" tabindex="-1" class="destructive" :aria-disabled="busy(`projects:del:${project.id}`)" @click="busy(`projects:del:${project.id}`) || pick('remove')">
                <Icon name="close" /> Supprimer
              </button>
            </li>
          </template>
        </ul>
      </div>
    </div>
  </li>
</template>
