import { defineStore } from 'getonekit';

export type Item = { id: number; title: string; done: boolean };

const STORAGE_KEY = 'onekit-starter-auth-user';

function savedUser(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

/** Demo auth state. Replace login() with a real API call in production;
 *  never persist real tokens in browser storage. */
export const auth = defineStore('auth', () => ({
  id: 'auth',
  state: () => ({ user: savedUser() as string | null }),
  getters: {
    isAuthed: (state) => Boolean(state.user),
  },
  actions: {
    login(email: unknown) {
      this.$state.user = String(email);
      try {
        localStorage.setItem(STORAGE_KEY, String(email));
      } catch { /* storage unavailable: session-only login */ }
    },
    logout() {
      this.$state.user = null;
      try {
        localStorage.removeItem(STORAGE_KEY);
      } catch { /* ignore */ }
    },
  },
}));

export const items = defineStore('items', () => ({
  id: 'items',
  state: () => ({
    list: [
      { id: 1, title: 'Read the Quick Start', done: true },
      { id: 2, title: 'Edit or delete this row', done: false },
      { id: 3, title: 'Add your own item', done: false },
    ] as Item[],
  }),
  getters: {
    remaining: (state) =>
      (state.list as Item[]).filter((item) => !item.done).length,
  },
  actions: {
    add(title: unknown) {
      const text = String(title).trim();
      if (!text) return;
      this.$state.list = [
        ...(this.$state.list as Item[]),
        { id: Date.now(), title: text, done: false },
      ];
    },
    update(id: unknown, title: unknown) {
      const text = String(title).trim();
      if (!text) return;
      this.$state.list = (this.$state.list as Item[]).map((item) =>
        item.id === id ? { ...item, title: text } : item,
      );
    },
    remove(id: unknown) {
      this.$state.list = (this.$state.list as Item[]).filter(
        (item) => item.id !== id,
      );
    },
  },
}));
