import test from 'node:test';
import assert from 'node:assert/strict';

class MemoryStorage {
  private store = new Map<string, string>();
  get length() {
    return this.store.size;
  }
  clear() {
    this.store.clear();
  }
  getItem(key: string) {
    return this.store.has(key) ? this.store.get(key)! : null;
  }
  key(index: number) {
    return Array.from(this.store.keys())[index] ?? null;
  }
  removeItem(key: string) {
    this.store.delete(key);
  }
  setItem(key: string, value: string) {
    this.store.set(key, String(value));
  }
}

const ls = new MemoryStorage();
const ss = new MemoryStorage();
let currentHash = '';
let currentPath = '/';

Object.defineProperty(globalThis, 'localStorage', { value: ls, configurable: true, writable: true });
Object.defineProperty(globalThis, 'sessionStorage', { value: ss, configurable: true, writable: true });
Object.defineProperty(globalThis, 'window', {
  value: {
    location: {
      get hash() {
        return currentHash;
      },
      set hash(v: string) {
        currentHash = v;
      },
      get pathname() {
        return currentPath;
      },
      search: '',
    },
    history: {
      replaceState(_state: unknown, _title: string, url: string) {
        if (url.startsWith('#')) {
          currentHash = url;
        } else {
          currentHash = '';
          currentPath = url;
        }
      },
    },
  },
  configurable: true,
  writable: true,
});

const nav = await import('../src/utils/navPersistence.ts');

test('persistActiveModule dan getInitialModule mempertahankan tab saat halaman di-refresh', () => {
  ls.clear();
  ss.clear();
  currentHash = '';

  assert.equal(nav.getInitialModule('dashboard'), 'dashboard');

  nav.persistActiveModule('template-hub');
  assert.equal(currentHash, '#/template-hub');
  assert.equal(nav.getInitialModule('dashboard'), 'template-hub');

  // Invalid hash ignored, falls back to localStorage
  currentHash = '#/nonexistent-route';
  assert.equal(nav.getInitialModule('dashboard'), 'template-hub');

  nav.clearPersistedNavigation();
  assert.equal(currentHash, '');
  assert.equal(nav.getInitialModule('dashboard'), 'dashboard');
});

test('persistActiveClassId mempertahankan kelas aktif guru lintas refresh', () => {
  ls.clear();
  assert.equal(nav.hasSavedActiveClassId(), false);
  assert.equal(nav.getInitialActiveClassId('cls-9a'), 'cls-9a');

  nav.persistActiveClassId('cls-9e');
  assert.equal(nav.hasSavedActiveClassId(), true);
  assert.equal(nav.getInitialActiveClassId('cls-9a'), 'cls-9e');
});

test('getSessionTab dan setSessionTab mempertahankan sub-tab modul', () => {
  ss.clear();
  assert.equal(nav.getSessionTab('templatehub_tab', ['templates', 'legacy', 'submissions'] as const, 'templates'), 'templates');

  nav.setSessionTab('templatehub_tab', 'legacy');
  assert.equal(nav.getSessionTab('templatehub_tab', ['templates', 'legacy', 'submissions'] as const, 'templates'), 'legacy');

  // Unrecognized value safely falls back
  ss.setItem('spppt_subtab_v1_templatehub_tab', 'invalid');
  assert.equal(nav.getSessionTab('templatehub_tab', ['templates', 'legacy', 'submissions'] as const, 'templates'), 'templates');
});
