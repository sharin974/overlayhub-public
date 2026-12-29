<script setup>
// Membres d'une organisation : liste, ajout par identifiant, rôle, retrait.
// Les refus du serveur (dernier admin, déjà membre…) s'affichent sous le formulaire.
import { onMounted, reactive, ref } from 'vue';
import { session, run, busy, listMembers, addMember, setMemberRole, removeMember } from '../api.js';

const props = defineProps({
  oid: { type: Number, required: true },
  orgName: { type: String, required: true },
});
// « changed » après chaque action (droits à relire) ; argument vrai : on vient de se retirer soi-même
const emit = defineEmits(['changed']);

const ROLES = [['member', 'Membre'], ['admin', 'Admin']];

const members = ref(null); // null : pas encore lue
const error = ref('');
const done = ref('');
const report = (message) => { error.value = message; };
const load = () => run(async () => { members.value = await listMembers(props.oid); }, 'members:load', report);
onMounted(load);

// Action puis relecture, même après un refus (la liste a pu changer ailleurs)
async function act(key, fn, success, leaving = false) {
  if (busy(key)) return false;
  error.value = '';
  done.value = '';
  const ok = await run(async () => { await fn(); return true; }, key, report);
  if (ok) done.value = success;
  try {
    members.value = await listMembers(props.oid);
  } catch (e) {
    // Accès perdu (retiré de l'organisation) : la page le constate elle-même
    if (e.status !== 404) error.value = error.value || `Liste non relue (${e.message})`;
  }
  emit('changed', !!ok && leaving);
  return !!ok;
}

const form = reactive({ username: '', role: 'member' });
async function add() {
  const username = form.username.trim();
  if (!username) return;
  if (await act('members:add', () => addMember(props.oid, username, form.role), `« ${username} » ajouté.`)) form.username = '';
}

const isMe = (m) => m.id === session.user?.id;

async function changeRole(m, e) {
  const select = e.target;
  const role = select.value;
  if (busy(`members:role:${m.id}`)) {
    select.value = m.role;
    return;
  }
  if (isMe(m) && role !== 'admin' && !session.user.isAdmin
    && !confirm('Vous ne pourrez plus gérer cette organisation. Continuer ?')) {
    select.value = m.role;
    return;
  }
  const ok = await act(`members:role:${m.id}`, () => setMemberRole(props.oid, m.id, role), `Rôle de « ${m.username} » modifié.`);
  if (!ok) select.value = m.role; // refusé : la liste affiche de nouveau le rôle réel
}

const title = ref(null);
async function remove(m) {
  if (busy(`members:del:${m.id}`)) return;
  const question = isMe(m)
    ? `Vous retirer de « ${props.orgName} » ? Vous n’aurez plus accès à ses projets.`
    : `Retirer « ${m.username} » de « ${props.orgName} » ?`;
  if (!confirm(question)) return;
  // La ligne disparaît avec son bouton : focus sur le titre de la liste
  if (await act(`members:del:${m.id}`, () => removeMember(props.oid, m.id), `« ${m.username} » retiré.`, isMe(m))) title.value?.focus();
}
</script>

<template>
  <article class="card">
    <h2 ref="title" tabindex="-1">Membres</h2>

    <p v-if="!members && busy('members:load')" class="muted" role="status">Chargement des membres…</p>
    <p v-else-if="!members" class="muted">
      Liste des membres non chargée. <button type="button" class="ghost small" @click="load">Réessayer</button>
    </p>
    <p v-else-if="!members.length" class="muted">Aucun membre.</p>
    <div v-else class="table-scroll">
      <table class="data-table">
        <caption class="sr-only">Membres de {{ orgName }}</caption>
        <thead>
          <tr><th scope="col">Identifiant</th><th scope="col">Nom</th><th scope="col">Rôle</th><th scope="col"><span class="sr-only">Actions</span></th></tr>
        </thead>
        <tbody>
          <tr v-for="m in members" :key="m.id">
            <th scope="row" class="mono">{{ m.username }}</th>
            <td>{{ m.displayName }}</td>
            <td>
              <select :value="m.role" :aria-label="`Rôle de ${m.username}`" @change="changeRole(m, $event)">
                <option v-for="[value, label] in ROLES" :key="value" :value="value">{{ label }}</option>
              </select>
            </td>
            <td>
              <div class="row-actions">
                <button type="button" class="ghost small danger" :aria-label="`Retirer ${m.username}`"
                  :aria-disabled="busy(`members:del:${m.id}`)" @click="remove(m)">Retirer</button>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <form class="editor" aria-labelledby="member-add-title" @submit.prevent="add">
      <h3 id="member-add-title">Ajouter un membre</h3>
      <div class="form-row">
        <label class="field">Identifiant du compte
          <input v-model="form.username" required autocomplete="off" autocapitalize="none" spellcheck="false">
        </label>
        <label class="field">Rôle
          <select v-model="form.role">
            <option v-for="[value, label] in ROLES" :key="value" :value="value">{{ label }}</option>
          </select>
        </label>
        <button type="submit" :disabled="!form.username.trim() || busy('members:add')">Ajouter</button>
      </div>
      <p v-if="error" class="error" role="alert">{{ error }}</p>
      <p class="success" role="status">{{ done }}</p>
    </form>
  </article>
</template>
