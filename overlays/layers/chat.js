// Message du chat à l'antenne : plateforme, texte, auteur. Texte venu du public : textContent seulement.
import { el } from '../lib/client.js';

const PLATFORMS = {
  youtube: 'YouTube', twitch: 'Twitch', facebook: 'Facebook', tiktok: 'TikTok', kick: 'Kick', instagram: 'Instagram',
};

export function createChat(stage) {
  const box = el('div', 'layer-chat');
  const platform = el('div', 'chat-platform');
  const text = el('div', 'chat-text');
  const author = el('div', 'chat-author');
  box.append(platform, text, author);
  stage.appendChild(box);
  let asset = null;
  let list = [];

  function render() {
    const m = list.find((x) => x.id === asset?.config?.current);
    if (m) {
      platform.textContent = Object.hasOwn(PLATFORMS, m.platform) ? PLATFORMS[m.platform] : m.platform || '';
      platform.hidden = !platform.textContent;
      text.textContent = m.text;
      author.textContent = m.author ? `— ${m.author}` : '';
      author.hidden = !m.author;
    }
    box.classList.toggle('is-visible', !!(asset?.visible && m));
  }

  return {
    setAsset: (a) => { asset = a; render(); },
    setMessages: (l) => { list = l || []; render(); },
  };
}
