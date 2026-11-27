import { ledgerApi } from './ledger-api.js';
import { createSeed } from './seed.js';

const storageKey = 'housing-cost-ledger-public-demo-v1:' + location.pathname;
let storage;
let initial;
try {
  storage = window.localStorage;
  initial = JSON.parse(storage.getItem(storageKey));
} catch {
  storage = null;
}

const store = {
  read: () => JSON.parse(storage?.getItem(storageKey) ?? JSON.stringify(initial ?? createSeed())),
  change(operation) {
    const state = store.read();
    const result = operation(state);
    storage?.setItem(storageKey, JSON.stringify(state));
    initial = state;
    return result;
  },
};
initial ??= createSeed();

export async function request(path, input) {
  if (input && new TextEncoder().encode(JSON.stringify(input)).length > 65536) {
    throw new Error('入力が上限を超えています。');
  }
  return ledgerApi(store, input ? 'POST' : 'GET', path, input).data;
}

export function download(path) {
  const { data, filename } = ledgerApi(store, 'GET', path);
  const url = URL.createObjectURL(new Blob([data], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
