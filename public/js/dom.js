// @ts-check
// Acesso aos elementos do index.html (todos existem na pagina) e avisos curtos.

/** @param {string} id */
export const byId = id => /** @type {HTMLElement} */ (document.getElementById(id));
/** @param {string} id */
export const inputById = id => /** @type {HTMLInputElement} */ (document.getElementById(id));
/** @param {string} id */
export const imgById = id => /** @type {HTMLImageElement} */ (document.getElementById(id));

/** @param {'loading' | 'error' | 'game'} name */
export function showView(name) {
  ['loading', 'error', 'game'].forEach(v =>
    byId(`view-${v}`).classList.toggle('hidden', v !== name)
  );
}

/** @param {string} s */
export function esc(s) {
  const el = document.createElement('span');
  el.textContent = s;
  return el.innerHTML;
}

/** @param {string} msg */
export function showToast(msg) {
  const existing = document.querySelector('.toast');
  if (existing) existing.remove();
  const t = document.createElement('div');
  t.className = 'toast';
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 1800);
}

export function showConfetti() {
  const container = document.createElement('div');
  container.className = 'confetti-container';
  document.body.appendChild(container);
  const colors = ['#E8A020', '#5CB85C', '#D95F5F', '#F5F0E8', '#E8A020'];
  for (let i = 0; i < 40; i++) {
    const c = document.createElement('div');
    c.className = 'confetti';
    c.style.left = Math.random() * 100 + '%';
    c.style.background = colors[Math.floor(Math.random() * colors.length)];
    c.style.animationDuration = (1.5 + Math.random() * 2) + 's';
    c.style.animationDelay = Math.random() * 0.8 + 's';
    c.style.width = (5 + Math.random() * 6) + 'px';
    c.style.height = (5 + Math.random() * 6) + 'px';
    container.appendChild(c);
  }
  setTimeout(() => container.remove(), 4000);
}
