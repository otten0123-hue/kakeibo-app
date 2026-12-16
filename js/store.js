// ドライブ上のデータ（正本）の読み込みと保存。端末には保存しない（画面を開いている間だけメモリに持つ）。
import * as D from './drive.js?v=6';
import { ledgerYear } from './calc.js?v=6';

const CFG = window.KAKEIBO_CONFIG || {};

export const state = {
  folders: {}, // root, data, config, inbox
  files: {}, // ファイル名 → ID
  settings: null,
  legacy: null,
  plans: null,
  ledger: [], // 全年の取引
  inboxCount: 0,
  shared: false,
};

export async function load() {
  const root = await D.ensureFolder('root', CFG.driveRootName || '家計簿アプリ');
  const [data, config, inbox] = await Promise.all([D.ensureFolder(root, 'data'), D.ensureFolder(root, 'config'), D.ensureFolder(root, 'inbox')]);
  state.folders = { root, data, config, inbox };

  const [meta, dataFiles, configFiles, inboxFiles] = await Promise.all([
    D.getMeta(root, 'shared'),
    D.listChildren(data),
    D.listChildren(config),
    D.listChildren(inbox),
  ]);
  state.shared = !!meta.shared;
  state.inboxCount = inboxFiles.filter((f) => f.mimeType !== D.FOLDER_MIME).length;
  state.files = {};
  for (const f of [...dataFiles, ...configFiles]) state.files[f.name] = f.id;

  const read = (name) => (state.files[name] ? D.readJson(state.files[name]) : Promise.resolve(null));
  const ledgerNames = Object.keys(state.files).filter((n) => /^ledger-\d{4}\.json$/.test(n)).sort();
  const [settings, legacy, plans, ...ledgers] = await Promise.all([
    read('settings.json'), read('legacy-monthly.json'), read('plans.json'), ...ledgerNames.map(read),
  ]);
  state.settings = settings;
  state.legacy = legacy;
  state.plans = plans;
  state.ledger = ledgers.flatMap((l) => (l && l.entries) || []);
  return state;
}

export function isSetUp() {
  return !!(state.settings && state.legacy);
}

// 取引の追加・更新・削除。保存直前にドライブの最新を読み直してから反映する（PCとスマホの同時編集で消えないように）
export async function saveEntries({ upsert = [], remove = [] }) {
  const years = new Set([...upsert.map(ledgerYear), ...remove.map(ledgerYear)]);
  for (const y of years) {
    const name = `ledger-${y}.json`;
    const id = state.files[name];
    const latest = id ? await D.readJson(id) : { version: 1, year: Number(y), entries: [] };
    const removeIds = new Set(remove.filter((e) => ledgerYear(e) === y).map((e) => e.id));
    const ups = upsert.filter((e) => ledgerYear(e) === y);
    const upIds = new Set(ups.map((e) => e.id));
    latest.entries = (latest.entries || []).filter((e) => !removeIds.has(e.id) && !upIds.has(e.id)).concat(ups);
    latest.entries.sort((a, b) => (a.date + a.createdAt).localeCompare(b.date + b.createdAt));
    latest.updatedAt = new Date().toISOString();
    state.files[name] = await D.writeJson(state.folders.data, name, latest, id);
  }
  // 画面用の手元の一覧も同じように更新
  const allIds = new Set([...remove.map((e) => e.id), ...upsert.map((e) => e.id)]);
  state.ledger = state.ledger.filter((e) => !allIds.has(e.id)).concat(upsert);
}

export async function saveSettings(settings) {
  state.files['settings.json'] = await D.writeJson(state.folders.config, 'settings.json', settings, state.files['settings.json']);
  state.settings = settings;
}

// 移行データの取り込み（初回だけ）。既にあるファイルは overwrite=true のときだけ上書き
const IMPORT_TARGETS = {
  'legacy-monthly.json': 'data',
  'plans.json': 'data',
  'settings.json': 'config',
};

export function importTargets() {
  return Object.keys(IMPORT_TARGETS);
}

export async function importFile(name, obj, overwrite) {
  const folder = IMPORT_TARGETS[name];
  if (!folder) throw new Error(`${name} は取り込み対象ではありません（照合用の check.json などは上げません）`);
  if (state.files[name] && !overwrite) throw new Error(`${name} は既にドライブにあります`);
  if (name !== 'settings.json' && !Array.isArray(obj.months)) throw new Error(`${name} の形式が違います`);
  if (name === 'settings.json' && !Array.isArray(obj.accounts)) throw new Error(`${name} の形式が違います`);
  state.files[name] = await D.writeJson(state.folders[folder], name, obj, state.files[name]);
}
