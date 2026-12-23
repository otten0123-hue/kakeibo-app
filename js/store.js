// ドライブ上のデータ（正本）の読み込みと保存。端末には保存しない（画面を開いている間だけメモリに持つ）。
import * as D from './drive.js?v=53';
import { ledgerYear, mergeBills } from './calc.js?v=53';

const CFG = window.KAKEIBO_CONFIG || {};

export const state = {
  folders: {}, // root, data, config, inbox
  files: {}, // ファイル名 → ID
  settings: null,
  legacy: null,
  plans: null,
  ledger: [], // 全年の取引
  inboxCount: 0,
  payslips: null, // data/payslips.json（給与明細から読んだ値）
  payslipInbox: [], // inbox/payslip/ の明細PDF（Gmailから届いたもの）
  bills: null, // data/bills.json（クレカの請求額）
  billInbox: [], // inbox/bill/ の請求額（Gmailから届いたもの。GASが置く）
  shared: false,
};

export async function load() {
  const root = await D.ensureFolder('root', CFG.driveRootName || '家計簿アプリ');
  const [data, config, inbox] = await Promise.all([D.ensureFolder(root, 'data'), D.ensureFolder(root, 'config'), D.ensureFolder(root, 'inbox')]);
  state.folders = { root, data, config, inbox };

  const payslipIn = await D.ensureFolder(inbox, 'payslip');
  const billIn = await D.ensureFolder(inbox, 'bill');
  state.folders.payslipInbox = payslipIn;
  state.folders.billInbox = billIn;
  const [meta, dataFiles, configFiles, inboxFiles, payslipFiles, billFiles] = await Promise.all([
    D.getMeta(root, 'shared'),
    D.listChildren(data),
    D.listChildren(config),
    D.listChildren(inbox),
    D.listChildren(payslipIn),
    D.listChildren(billIn),
  ]);
  state.shared = !!meta.shared;
  state.inboxCount = inboxFiles.filter((f) => f.mimeType !== D.FOLDER_MIME).length;
  state.payslipInbox = payslipFiles.filter((f) => /\.pdf$/i.test(f.name));
  state.billInbox = billFiles.filter((f) => /\.json$/i.test(f.name));
  state.files = {};
  for (const f of [...dataFiles, ...configFiles]) state.files[f.name] = f.id;

  const read = (name) => (state.files[name] ? D.readJson(state.files[name]) : Promise.resolve(null));
  const ledgerNames = Object.keys(state.files).filter((n) => /^ledger-\d{4}\.json$/.test(n)).sort();
  const [settings, legacy, plans, payslips, bills, ...ledgers] = await Promise.all([
    read('settings.json'), read('legacy-monthly.json'), read('plans.json'), read('payslips.json'), read('bills.json'), ...ledgerNames.map(read),
  ]);
  state.settings = settings;
  state.legacy = legacy;
  state.plans = plans;
  state.payslips = payslips || { version: 1, slips: [] };
  state.bills = bills || { version: 1, bills: [] };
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

// 給与明細の値を保存する（保存直前にドライブの最新を読み直して、同じ明細は置き換える）
export async function savePayslips(slips) {
  const id = state.files['payslips.json'];
  const latest = id ? await D.readJson(id) : { version: 1, slips: [] };
  const keys = new Set(slips.map((s) => s.key));
  latest.slips = (latest.slips || []).filter((s) => !keys.has(s.key)).concat(slips).sort((a, b) => a.payMonth.localeCompare(b.payMonth) || a.kind.localeCompare(b.kind));
  latest.updatedAt = new Date().toISOString();
  state.files['payslips.json'] = await D.writeJson(state.folders.data, 'payslips.json', latest, id);
  state.payslips = latest;
}

// クレカの請求額を保存する（保存直前にドライブの最新を読み直して、同じ支払日は新しいメールの値にする）
export async function saveBills(bills) {
  const id = state.files['bills.json'];
  const latest = id ? await D.readJson(id) : { version: 1, bills: [] };
  latest.bills = mergeBills(latest.bills, bills);
  latest.updatedAt = new Date().toISOString();
  state.files['bills.json'] = await D.writeJson(state.folders.data, 'bills.json', latest, id);
  state.bills = latest;
}

// Excelから移した月（legacy-monthly.json）の1件を直す。idx は 'deposit'（定期貯金）か items の番号。
//   楽天証券は 'deposit1'・'deposit2'（入金）・'profit'（利確・損切り）。楽天証券への移動は、相手の口座の同じ額もそろえる
//   保存の前に、その日の最初の1回だけ backup/ に直す前のファイルを控える
export async function saveLegacyItem(month, account, idx, { amount, memo, exclude, from, toRakuten, remove, date }) {
  const { latest, rec } = await openLegacy(month);
  if (account === 'rakuten' && !rec.rakuten) rec.rakuten = {};
  if (!rec[account]) throw new Error('この月の記録が見つかりません');
  await backupLegacy(latest);
  // 日付（空欄なら付けない）。Excelには日付がないので、入れたものだけに付く
  const setDate = (o, k) => { if (date === undefined) return; if (date) o[k] = date; else delete o[k]; };
  if (idx === 'deposit') { rec[account].deposit = amount; setDate(rec[account], 'depositDate'); }
  else if (idx === 'profit') { rec.rakuten.profit = amount; setDate(rec.rakuten, 'profitDate'); }
  else if (idx === 'deposit1' || idx === 'deposit2') {
    const old = rec.rakuten[idx];
    const it = from && rec[from] && (rec[from].items || []).find((x) => x.amount === -old);
    if (it) { it.amount = -amount; setDate(it, 'date'); }
    rec.rakuten[idx] = amount;
    setDate(rec.rakuten, `${idx}Date`);
  } else {
    const it = (rec[account].items || [])[idx];
    if (!it) throw new Error('この項目が見つかりません');
    const rk = rec.rakuten || {};
    const k = toRakuten ? ['deposit1', 'deposit2'].find((x) => rk[x] && rk[x] === -it.amount) : null;
    if (remove) {
      if (!it.added) throw new Error('Excelから移した項目は消せません');
      if (k) { delete rk[k]; delete rk[`${k}Date`]; }
      rec[account].items.splice(idx, 1);
    } else if (k) { rk[k] = -amount; setDate(rk, `${k}Date`); }
    setDate(it, 'date');
    it.amount = amount;
    it.memo = memo;
    if (exclude === true) it.exclude = true;
    else if (exclude === false) delete it.exclude;
  }
  await writeLegacy(latest);
}

// Excelの頃の月に、書き忘れていた出し入れを足す。added の印を付け、あとで消せるのはこの印のあるものだけ
export async function saveLegacyAdd(month, list) {
  const { latest, rec } = await openLegacy(month);
  await backupLegacy(latest);
  for (const { account, amount, memo, date } of list) {
    if (account === 'rakuten') {
      const rk = rec.rakuten || (rec.rakuten = {});
      const slot = ['deposit1', 'deposit2'].find((k) => !rk[k]);
      if (amount < 0) throw new Error('この月の楽天証券からの出金は入れられません（Excelに出金の欄がないため）');
      if (!slot) throw new Error('この月の楽天証券の入金は、もう2件入っています');
      rk[slot] = amount;
      if (date) rk[`${slot}Date`] = date;
    } else {
      const a = rec[account] || (rec[account] = {});
      (a.items || (a.items = [])).push({ amount, memo, date, added: true });
    }
  }
  await writeLegacy(latest);
}

async function openLegacy(month) {
  const latest = await D.readJson(state.files['legacy-monthly.json']);
  const rec = (latest.months || []).find((m) => m.month === month);
  if (!rec) throw new Error('この月の記録が見つかりません');
  return { latest, rec };
}
async function backupLegacy(latest) {
  const d = new Date();
  const day = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  const bk = await D.ensureFolder(state.folders.root, 'backup');
  const bkName = `legacy-monthly.backup-${day}.json`;
  if (!(await D.findChild(bk, bkName))) await D.writeJson(bk, bkName, latest);
}
async function writeLegacy(latest) {
  latest.updatedAt = new Date().toISOString();
  state.files['legacy-monthly.json'] = await D.writeJson(state.folders.data, 'legacy-monthly.json', latest, state.files['legacy-monthly.json']);
  state.legacy = latest;
}

