// Tela minima para rodar os modulos do front sem navegador: so os elementos com id do
// index.html, classes, textos e eventos. Nao ha layout, foco nem CSS. Os modulos guardam
// estado, entao cada arquivo de teste abre o jogo uma vez.
import { readFileSync } from 'node:fs';
import { mock } from 'node:test';
import { fileURLToPath } from 'node:url';

const html = readFileSync(fileURLToPath(new URL('../public/index.html', import.meta.url)), 'utf8');

class Target {
  listeners = {};
  addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); }
  dispatch(type, event = {}) { for (const fn of this.listeners[type] ?? []) fn({ target: this, ...event }); }
}

class Element extends Target {
  classes = new Set();
  children = [];
  dataset = {};
  style = {};
  attributes = {};
  value = '';
  text = '';
  classList = {
    add: (...names) => names.forEach(n => this.classes.add(n)),
    remove: (...names) => names.forEach(n => this.classes.delete(n)),
    contains: name => this.classes.has(name),
    toggle: (name, on = !this.classes.has(name)) => { if (on) this.classes.add(name); else this.classes.delete(name); return on; },
  };
  set className(names) { this.classes = new Set(names.split(/\s+/)); }
  get className() { return [...this.classes].join(' '); }
  set textContent(text) { this.text = text; this.children = []; }
  get textContent() { return this.text + this.children.map(c => c.textContent).join(''); }
  set innerHTML(text) { this.textContent = text; }
  get innerHTML() { return this.textContent; }
  appendChild(child) { child.parent = this; this.children.push(child); return child; }
  insertAdjacentHTML() {}
  remove() { if (this.parent) this.parent.children = this.parent.children.filter(c => c !== this); }
  setAttribute(name, value) { this.attributes[name] = value; }
  removeAttribute(name) { delete this.attributes[name]; }
  contains() { return false; }
  querySelector() { return this.inner ??= new Element(); }
  querySelectorAll() { return []; }
  closest() { return this.wrap ??= new Element(); }
  getClientRects() { return []; }
  getBoundingClientRect() { return { top: 0, bottom: 0 }; }
  focus() {}
  select() {}
  setSelectionRange() {}
  click() { this.dispatch('click', { composedPath: () => [this] }); }
}

// Audio que so anda quando o teste manda.
class Audio extends Element {
  readyState = 0;
  paused = true;
  error = null;
  plays = 0;
  // Atraso entre o evento "playing" e o som.
  lag = 0;
  position = 0;
  since = null;
  get currentTime() { return this.position + (this.since === null ? 0 : Math.max(0, Date.now() - this.since) / 1000); }
  set currentTime(secs) { this.position = secs; if (this.since !== null) this.since = Date.now(); }
  run() { this.since = Date.now() + this.lag; }
  hold() { this.position = this.currentTime; this.since = null; }
  load() { this.hold(); this.readyState = 0; this.position = 0; this.settle?.('AbortError'); this.paused = true; }
  play() {
    this.plays++;
    this.paused = false;
    return new Promise((resolve, reject) => {
      this.settle = name => { this.settle = null; if (name) reject(Object.assign(new Error(name), { name })); else resolve(); };
      if (this.readyState >= 3) { this.run(); this.settle(); }
    });
  }
  pause() { this.hold(); this.paused = true; this.settle?.('AbortError'); }
  // Chegou audio bastante para tocar.
  arrive() {
    this.readyState = 4;
    this.oncanplaythrough?.();
    if (!this.paused) { this.run(); this.settle?.(); this.onplaying?.(); }
  }
  // A rede nao acompanhou.
  stall() { this.hold(); this.readyState = 2; this.onwaiting?.(); }
}

/** Espera as respostas falsas andarem (as promessas; o relogio e o do teste). */
export async function settle() {
  for (let i = 0; i < 20; i++) await new Promise(resolve => setImmediate(resolve));
}

/**
 * Abre o jogo com a API falsa.
 * @param {{ storage?: object, now: number, today: (mode: string) => object, past?: (url: URL) => { status?: number, body: unknown }, search?: string }} options
 *   past responde as rotas /api/days
 */
export async function openGame({ storage, now, today, past = () => ({ body: [] }), search = '' }) {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now });
  const elements = {};
  for (const [tag, id] of [...html.matchAll(/<[a-z]+\b[^>]*?\sid="([^"]+)"[^>]*>/g)].map(m => [m[0], m[1]])) {
    elements[id] = id === 'audio' ? new Audio() : new Element();
    elements[id].className = tag.match(/\sclass="([^"]*)"/)?.[1] ?? '';
  }
  const body = new Element();
  const page = new Element();
  const document = Object.assign(new Target(), {
    hidden: false,
    body,
    activeElement: null,
    getElementById: id => elements[id] ?? null,
    createElement: () => new Element(),
    querySelector: selector => (selector === '.toast' ? body.children.find(c => c.classes.has('toast')) ?? null : page),
    querySelectorAll: () => [],
  });
  const window = Object.assign(new Target(), {
    innerHeight: 800,
    location: { href: 'https://jogo.teste.invalid/', origin: 'https://jogo.teste.invalid', search },
    history: { replaced: 0, replaceState() { this.replaced++; } },
    setTimeout: (...args) => globalThis.setTimeout(...args),
    setInterval: (...args) => globalThis.setInterval(...args),
  });
  const requests = [];
  const net = { down: false, wait: null };
  const define = (name, get) => Object.defineProperty(globalThis, name, { configurable: true, get });
  define('document', () => document);
  define('window', () => window);
  define('navigator', () => ({}));
  define('localStorage', () => {
    if (!storage) throw Object.assign(new Error('Access is denied'), { name: 'SecurityError' });
    return storage;
  });
  globalThis.requestAnimationFrame = fn => globalThis.setTimeout(fn, 16);
  globalThis.fetch = async url => {
    requests.push(url);
    await net.wait;
    if (net.down) throw new TypeError('sem rede');
    const u = new URL(url, 'https://jogo.teste.invalid');
    if (u.pathname.startsWith('/api/days')) {
      const { status = 200, body } = past(u);
      return new Response(JSON.stringify(body), { status });
    }
    const mode = u.searchParams.get('mode');
    const modes = ['popular', 'rock'].map(id => ({ id, name: id, description: '', count: 9 }));
    return new Response(JSON.stringify(u.pathname === '/api/modes' ? modes : { mode, ...today(mode) }));
  };

  await import('../public/js/main.js');
  await settle();
  // So agora: os modulos procuram os elementos ao carregar.
  const { commitGuess, skip } = await import('../public/js/game.js');
  const $ = id => elements[id];
  return {
    $,
    commitGuess,
    skip,
    document,
    window,
    net,
    requests,
    visible: id => !elements[id].classes.has('hidden'),
    view: () => ['loading', 'error', 'game'].find(v => !elements[`view-${v}`].classes.has('hidden')),
    pill: mode => $('mode-selector').children.find(b => b.dataset.mode === mode),
    async pass(ms) { mock.timers.tick(ms); await settle(); },
  };
}

/** localStorage de mentira; "full" faz a gravacao falhar como no navegador cheio. */
export function fakeStorage(initial = {}) {
  const items = new Map(Object.entries(initial));
  return {
    items,
    full: false,
    getItem(key) { return items.get(key) ?? null; },
    setItem(key, value) {
      if (this.full) throw Object.assign(new Error('cheio'), { name: 'QuotaExceededError' });
      items.set(key, String(value));
    },
  };
}
