<script setup>
// Projets archivés, gardés 30 jours sur le serveur : télécharger, restaurer, supprimer maintenant.
// deleteOnly : Administration du serveur
import { busy } from '../api.js';
import { archiveActions, expiryText, spaceLabel } from '../archives.js';
import { formatSize } from '../format.js';
import Icon from './Icon.vue';

const props = defineProps({
  archives: { type: Array, required: true },
  user: { type: Object, default: null },
  solo: Boolean,
  deleteOnly: Boolean,
});
const emit = defineEmits(['download', 'restore', 'remove']);

const actions = (a) => (props.deleteOnly ? ['delete'] : archiveActions(a, props.user));
// Administration : le propriétaire est nommé même pour ses propres archives
const space = (a) => spaceLabel(props.deleteOnly ? { ...a, canDownload: false } : a);
const day = (iso) => new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
</script>

<template>
  <section class="space" aria-labelledby="archives-title">
    <div class="space-head"><h2 id="archives-title">Archives</h2></div>
    <p class="muted">Gardées 30 jours sur le serveur, puis supprimées.<template v-if="!deleteOnly"> Téléchargez celles que vous voulez conserver.</template></p>
    <ul class="list archives">
      <li v-for="a in archives" :key="a.id">
        <div class="grow">
          <strong>{{ a.name }}</strong>
          <span class="muted">
            <template v-if="!solo">{{ space(a) }} · </template>archivé le {{ day(a.createdAt) }} · {{ formatSize(a.size) }}
          </span>
          <span class="expiry">{{ expiryText(a.expiresAt) }}</span>
        </div>
        <div class="row-actions">
          <button v-if="actions(a).includes('download')" type="button" class="ghost" :aria-label="`Télécharger l’archive ${a.name}`"
            :aria-disabled="busy(`archives:dl:${a.id}`)" @click="busy(`archives:dl:${a.id}`) || emit('download', a)">
            <Icon name="download" /> Télécharger
          </button>
          <button v-if="actions(a).includes('restore')" type="button" class="ghost" aria-haspopup="dialog"
            :aria-label="`Restaurer ${a.name}`" @click="emit('restore', a)">
            <Icon name="undo" /> Restaurer
          </button>
          <button type="button" class="ghost danger" :aria-label="`Supprimer maintenant l’archive ${a.name}`"
            :aria-disabled="busy(`archives:del:${a.id}`)" @click="busy(`archives:del:${a.id}`) || emit('remove', a)">
            <Icon name="close" /> Supprimer maintenant
          </button>
        </div>
      </li>
    </ul>
  </section>
</template>
