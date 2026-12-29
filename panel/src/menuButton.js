// Bouton à menu (motif WAI-ARIA « menu button ») : flèches, Début, Fin, Échap ; se ferme en le quittant.
// Dans le gabarit : ref="wrap" sur le conteneur (@keydown.esc="onEscape" @focusout="onFocusOut"), ref="button"
// sur le bouton (@keydown="onButtonKey"), @keydown="onMenuKey" sur le menu (entrées : role="menuitem").
import { nextTick, onMounted, onUnmounted, ref } from 'vue';

export function useMenuButton() {
  const open = ref(false);
  const wrap = ref(null);
  const button = ref(null);
  const items = () => [...(wrap.value?.querySelectorAll('[role="menuitem"]') || [])];

  async function openMenu(last = false) {
    open.value = true;
    await nextTick();
    items().at(last ? -1 : 0)?.focus();
  }
  function closeMenu(refocus = false) {
    open.value = false;
    if (refocus) button.value?.focus();
  }
  function onButtonKey(e) {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    openMenu(e.key === 'ArrowUp');
  }
  function onMenuKey(e) {
    const list = items();
    const i = list.indexOf(document.activeElement);
    const to = { ArrowDown: (i + 1) % list.length, ArrowUp: (i - 1 + list.length) % list.length, Home: 0, End: list.length - 1 }[e.key];
    if (e.key === 'Tab') { // on repart du bouton, menu fermé
      button.value.focus();
      closeMenu();
    } else if (to !== undefined) {
      e.preventDefault();
      list[to].focus();
    } else if (e.key === ' ' && e.target.tagName === 'A') { // un lien ne réagit pas à Espace de lui-même
      e.preventDefault();
      e.target.click();
    }
  }
  function onEscape() {
    if (open.value) closeMenu(true);
  }
  function onFocusOut(e) {
    if (e.relatedTarget && !wrap.value.contains(e.relatedTarget)) closeMenu();
  }
  const onPointerDown = (e) => { if (open.value && !wrap.value.contains(e.target)) closeMenu(); };
  onMounted(() => document.addEventListener('pointerdown', onPointerDown));
  onUnmounted(() => document.removeEventListener('pointerdown', onPointerDown));

  return { open, wrap, button, openMenu, closeMenu, onButtonKey, onMenuKey, onEscape, onFocusOut };
}
