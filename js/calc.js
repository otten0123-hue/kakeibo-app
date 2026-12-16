// 計算だけを行うモジュール（画面・通信に依存しない）。合計・残高はここで毎回計算し、データには保存しない。
// 金額はすべて整数（円）。入金はプラス、出金はマイナス。

// ---------- 会計月（給料日起点） ----------
// M月の会計月 = M月{startDay}日 〜 (M+1)月{startDay-1}日
export function accountingMonth(date, startDay = 15) {
  const [y, m, d] = String(date).slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) throw new Error('日付の形式が正しくありません: ' + date);
  if (d >= startDay) return ym(y, m);
  return m === 1 ? ym(y - 1, 12) : ym(y, m - 1);
}

export function ym(y, m) {
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}`;
}

export function addMonths(month, n) {
  const [y, m] = month.split('-').map(Number);
  const t = y * 12 + (m - 1) + n;
  return ym(Math.floor(t / 12), (t % 12) + 1);
}

// 会計月の日数（M月15日〜翌月14日 = M月の日数と同じ）
export function daysInAccountingMonth(month) {
  const [y, m] = month.split('-').map(Number);
  return new Date(y, m, 0).getDate();
}

export function todayLocal(now = new Date()) {
  return `${ym(now.getFullYear(), now.getMonth() + 1)}-${String(now.getDate()).padStart(2, '0')}`;
}

// ---------- 暫定予算の内訳 ----------
// タバコ = 1日の箱数 × その時期の1箱の値段 × 会計月の日数（値段が未設定なら Excel の内訳どおり）
// 小遣い = 合計 − タバコ − 猫 − 食費
export function tobaccoPrice(settings, month) {
  const list = (settings && settings.tobacco && settings.tobacco.prices) || [];
  let price = null;
  for (const p of [...list].sort((a, b) => a.from.localeCompare(b.from))) {
    if (p.from <= month && p.price > 0) price = p.price;
  }
  return price;
}

export function splitBudget(budget, month, settings) {
  if (!budget || !budget.total) return {};
  const parts = budget.parts || [budget.total];
  const out = {};
  const cat = parts[2] || 0;
  const food = parts[3] || 0;
  const base = budget.total - cat - food; // タバコ＋小遣い
  const price = tobaccoPrice(settings, month);
  let tobacco;
  if (price) {
    const packs = (settings.tobacco && settings.tobacco.packsPerDay) || 1;
    tobacco = Math.min(base, Math.round(price * packs * daysInAccountingMonth(month)));
  } else {
    tobacco = parts.length >= 2 ? parts[0] : 0;
  }
  out['タバコ'] = tobacco;
  out['小遣い'] = base - tobacco;
  if (cat) out['猫'] = cat;
  if (food) out['食費'] = food;
  return out;
}

// ---------- 月次の集計 ----------
// どの元データ（Excel移行分・予定・取引）からでも、同じ形の「月次サマリ」を作る。
//   living:   生活費（カテゴリ群 living の支出合計。正の数）
//   byCat:    生活費・特別支出のカテゴリ別（正の数）
//   saving:   { aeon, ufj } 給与口座からの貯金・積立（振替）
//   flow:     口座ごとの増減（残高計算用）
//   items:    その他の入出金（備考つき）
const LEGACY_COLS = [
  ['hairBody', '髪・整体'], ['water', '水道'], ['gasElec', 'ガス・電気'],
  ['cardTF', 'クレカ（TF）'], ['cardUF', 'クレカ（UF）'], ['cardOKB', 'クレカ（OKB）'], ['mortgage', '住宅ローン'],
];

function sum(arr) {
  return arr.reduce((a, b) => a + (b || 0), 0);
}

export function summarizeRecord(rec, settings, kind = 'legacy') {
  const byCat = {};
  const add = (c, v) => { if (v) byCat[c] = (byCat[c] || 0) + v; };
  const split = splitBudget(rec.budget, rec.month, settings);
  for (const [c, v] of Object.entries(split)) add(c, v);
  for (const [k, c] of LEGACY_COLS) add(c, rec[k] || 0);
  const living = sum(Object.values(byCat));

  const aeonDep = (rec.aeon && rec.aeon.deposit) || 0;
  const ufjDep = (rec.ufj && rec.ufj.deposit) || 0;
  const aeonItems = (rec.aeon && rec.aeon.items) || [];
  const ufjItems = (rec.ufj && rec.ufj.items) || [];
  const rk = rec.rakuten || {};
  const items = [
    ...aeonItems.map((i) => ({ account: 'aeon', amount: i.amount, memo: i.memo || '' })),
    ...ufjItems.map((i) => ({ account: 'ufj', amount: i.amount, memo: i.memo || '' })),
  ];
  if (rk.deposit1) items.push({ account: 'rakuten', amount: rk.deposit1, memo: '入金' });
  if (rk.deposit2) items.push({ account: 'rakuten', amount: rk.deposit2, memo: '入金' });
  if (rk.profit) items.push({ account: 'rakuten', amount: rk.profit, memo: '利益確定' });

  return {
    month: rec.month,
    kind, // legacy / planned / actual
    gross: rec.gross ?? null,
    net: rec.net ?? null,
    living,
    byCat,
    saving: { aeon: aeonDep, ufj: ufjDep },
    flow: {
      aeon: aeonDep + sum(aeonItems.map((i) => i.amount)),
      ufj: ufjDep + sum(ufjItems.map((i) => i.amount)),
      rakuten: (rk.deposit1 || 0) + (rk.deposit2 || 0) + (rk.profit || 0),
    },
    items,
    hasLiving: !!(rec.budget || LEGACY_COLS.some(([k]) => rec[k] != null)),
  };
}

// 取引（ledger）から月次サマリを作る。status=actual の取引だけを数える。
export function summarizeLedger(entries, month, settings) {
  const groups = categoryGroups(settings);
  const list = entries.filter((e) => e.month === month && (e.status || 'actual') === 'actual');
  const byCat = {};
  const flow = {};
  const saving = { aeon: 0, ufj: 0 };
  const items = [];
  let living = 0;
  let net = 0;
  let gross = 0;
  let hasGross = false;
  for (const e of list) {
    flow[e.account] = (flow[e.account] || 0) + e.amount;
    if (e.type === 'expense') {
      const spent = -e.amount;
      byCat[e.category || '未分類'] = (byCat[e.category || '未分類'] || 0) + spent;
      if (groups[e.category] === 'living') living += spent;
    } else if (e.type === 'income') {
      if (e.category === '給与' || e.category === '賞与') {
        net += e.amount;
        if (e.gross != null) { gross += e.gross; hasGross = true; }
      }
    } else if (e.type === 'transfer' && e.amount > 0 && (e.account === 'aeon' || e.account === 'ufj')) {
      const pair = list.find((x) => x.transferId === e.transferId && x !== e);
      if (pair && pair.account === 'salary') saving[e.account] += e.amount;
    }
    if (['aeon', 'ufj', 'rakuten'].includes(e.account) && !(e.type === 'transfer' && isSalaryTransfer(list, e))) {
      items.push({ account: e.account, amount: e.amount, memo: e.memo || e.category || '' });
    }
  }
  return {
    month,
    kind: 'actual',
    gross: hasGross ? gross : null,
    net: list.some((e) => e.type === 'income' && (e.category === '給与' || e.category === '賞与')) ? net : null,
    living,
    byCat,
    saving,
    flow,
    items,
    hasLiving: list.length > 0,
  };
}

function isSalaryTransfer(list, e) {
  const pair = list.find((x) => x.transferId === e.transferId && x !== e);
  return !!pair && pair.account === 'salary';
}

export function categoryGroups(settings) {
  const g = {};
  for (const c of (settings && settings.categories) || []) g[c.name] = c.group;
  return g;
}

// 全期間の月次サマリを月順に並べる。
//   legacy: Excel移行分 / plans: 予定 / ledger: 取引
//   ledgerStartMonth 以降は、取引がある月は取引、ない月は予定を使う
export function buildMonthly({ legacy, plans, ledger, settings }) {
  const start = (settings && settings.ledgerStartMonth) || '9999-12';
  const map = new Map();
  for (const r of (legacy && legacy.months) || []) {
    if (r.month < start) map.set(r.month, summarizeRecord(r, settings, 'legacy'));
  }
  const ledgerMonths = new Set((ledger || []).filter((e) => (e.status || 'actual') === 'actual').map((e) => e.month));
  for (const r of (plans && plans.months) || []) {
    if (r.month >= start && !ledgerMonths.has(r.month)) map.set(r.month, summarizeRecord(r, settings, 'planned'));
  }
  for (const m of ledgerMonths) {
    if (m >= start) map.set(m, summarizeLedger(ledger, m, settings));
  }
  const months = [...map.values()].sort((a, b) => a.month.localeCompare(b.month));
  // 残高（累計）を付ける。予定の月は見込み
  const bal = { aeon: 0, ufj: 0, rakuten: 0 };
  for (const s of months) {
    for (const k of Object.keys(bal)) bal[k] += s.flow[k] || 0;
    s.balance = { ...bal };
    s.total = assetTotal(s.balance, settings);
  }
  return months;
}

export function assetTotal(balance, settings) {
  const ids = ((settings && settings.accounts) || []).filter((a) => a.inTotal).map((a) => a.id);
  const use = ids.length ? ids : ['aeon', 'ufj', 'rakuten'];
  return sum(use.map((k) => balance[k] || 0));
}

// 年ごとの合計（年 = 会計月の年。給与は支給日の月に計上しているので源泉徴収票と同じ数え方になる）
export function yearTotals(months) {
  const out = new Map();
  for (const s of months) {
    const y = s.month.slice(0, 4);
    if (!out.has(y)) out.set(y, { year: y, gross: 0, net: 0, living: 0, savingAeon: 0, savingUfj: 0, hasNet: false, hasLiving: false, planned: false });
    const t = out.get(y);
    t.gross += s.gross || 0;
    t.net += s.net || 0;
    if (s.net != null) t.hasNet = true;
    t.living += s.living;
    if (s.hasLiving) t.hasLiving = true;
    t.savingAeon += s.saving.aeon;
    t.savingUfj += s.saving.ufj;
    if (s.kind === 'planned') t.planned = true;
  }
  return [...out.values()];
}

// ---------- 現在の資産・今月の予算 ----------
// 実績だけで残高を出す（予定は含めない）
export function currentBalances({ legacy, ledger, settings }) {
  const start = (settings && settings.ledgerStartMonth) || '9999-12';
  const bal = {};
  for (const a of (settings && settings.accounts) || []) bal[a.id] = 0;
  for (const r of (legacy && legacy.months) || []) {
    if (r.month >= start) continue;
    const s = summarizeRecord(r, settings);
    for (const [k, v] of Object.entries(s.flow)) bal[k] = (bal[k] || 0) + v;
  }
  const opening = { ...bal };
  for (const e of ledger || []) {
    if ((e.status || 'actual') !== 'actual') continue;
    bal[e.account] = (bal[e.account] || 0) + e.amount;
  }
  return { balance: bal, opening };
}

// 月末時点（その会計月まで）の実績残高
export function balancesAtMonthEnd({ legacy, ledger, settings }, month) {
  const start = (settings && settings.ledgerStartMonth) || '9999-12';
  const bal = {};
  for (const r of (legacy && legacy.months) || []) {
    if (r.month >= start || r.month > month) continue;
    const s = summarizeRecord(r, settings);
    for (const [k, v] of Object.entries(s.flow)) bal[k] = (bal[k] || 0) + v;
  }
  for (const e of ledger || []) {
    if ((e.status || 'actual') !== 'actual' || e.month > month) continue;
    bal[e.account] = (bal[e.account] || 0) + e.amount;
  }
  return bal;
}

// 今月あと使えるお金 = 暫定予算の合計 − 予算対象カテゴリ（タバコ・小遣い・猫・食費）の今月の支出
export function budgetStatus(settings, ledger, month) {
  const b = (settings && settings.budget) || {};
  const total = b.total || 0;
  const cats = (b.items || []).map((i) => i.category);
  let spent = 0;
  const byCat = {};
  for (const e of ledger || []) {
    if (e.month !== month || e.type !== 'expense' || (e.status || 'actual') !== 'actual') continue;
    if (!cats.includes(e.category)) continue;
    spent += -e.amount;
    byCat[e.category] = (byCat[e.category] || 0) + -e.amount;
  }
  return { total, spent, remaining: total - spent, byCat, cats };
}

// 今月の支出（カテゴリ別、正の数、大きい順）
export function monthSpending(ledger, month) {
  const by = {};
  for (const e of ledger || []) {
    if (e.month !== month || e.type !== 'expense' || (e.status || 'actual') !== 'actual') continue;
    const c = e.category || '未分類';
    by[c] = (by[c] || 0) + -e.amount;
  }
  return Object.entries(by).map(([category, amount]) => ({ category, amount })).sort((a, b) => b.amount - a.amount);
}

// ---------- 取引の作成 ----------
export function newId() {
  const a = new Uint8Array(16);
  crypto.getRandomValues(a);
  a[6] = (a[6] & 0x0f) | 0x40;
  a[8] = (a[8] & 0x3f) | 0x80;
  const h = Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

// 入力フォームの値から取引（振替は2件）を作る。amount は正の数で受け取る
export function makeEntries(input, settings, now = new Date()) {
  const amount = Math.round(Number(input.amount));
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('金額は1円以上の数字で入力してください');
  if (!input.date) throw new Error('日付を入力してください');
  const month = input.month || accountingMonth(input.date, (settings && settings.monthStartDay) || 15);
  const base = {
    date: input.date,
    month,
    memo: (input.memo || '').trim(),
    status: 'actual',
    source: input.source || 'manual',
    createdAt: isoLocal(now),
  };
  if (input.monthOverridden) base.monthOverridden = true;
  if (input.type === 'transfer') {
    if (!input.toAccount || input.toAccount === input.account) throw new Error('振替先の口座を選んでください');
    const transferId = newId();
    return [
      { id: newId(), ...base, account: input.account, amount: -amount, category: '振替', type: 'transfer', transferId },
      { id: newId(), ...base, account: input.toAccount, amount, category: '振替', type: 'transfer', transferId },
    ];
  }
  if (!input.category) throw new Error('カテゴリを選んでください');
  const sign = input.type === 'income' ? 1 : -1;
  const e = { id: newId(), ...base, account: input.account, amount: sign * amount, category: input.category, type: input.type, transferId: null };
  if (input.gross) e.gross = Math.round(Number(input.gross));
  return [e];
}

export function isoLocal(d) {
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  const p = (n) => String(Math.abs(n)).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}${sign}${p(Math.floor(Math.abs(off) / 60))}:${p(Math.abs(off) % 60)}`;
}

// 取引が入るファイルの年（会計月の年）
export function ledgerYear(entry) {
  return entry.month.slice(0, 4);
}

export function yen(n) {
  if (n == null) return '—';
  return (n < 0 ? '−' : '') + Math.abs(Math.round(n)).toLocaleString('ja-JP');
}
