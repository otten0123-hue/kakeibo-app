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
  // Excelの式は「タバコ＋小遣い＋食費＋猫」の順（4つ目の25,000が猫: 2026-12-20 ユーザー確認）
  const food = parts[2] || 0;
  const cat = parts[3] || 0;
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
    grossParts: rec.grossParts || null, // Excelの「=給料+賞与」の内訳（給料と賞与を分ける手がかり）
    netParts: rec.netParts || null,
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
  const pay = { salary: 0, bonus: 0, salaryNet: 0, bonusNet: 0, mixed: false, estimated: false };
  const savingIds = savingAccountIds(settings);
  for (const e of list) {
    flow[e.account] = (flow[e.account] || 0) + e.amount;
    if (e.type === 'expense') {
      const spent = -e.amount;
      byCat[e.category || '未分類'] = (byCat[e.category || '未分類'] || 0) + spent;
      if (groups[e.category] === 'living') living += spent;
    } else if (e.type === 'income') {
      if (e.category === '給与' || e.category === '賞与') {
        const b = e.category === '賞与';
        net += e.amount;
        pay[b ? 'bonusNet' : 'salaryNet'] += e.amount;
        if (e.gross != null) { gross += e.gross; hasGross = true; pay[b ? 'bonus' : 'salary'] += e.gross; }
      }
    } else if (e.type === 'transfer' && e.amount > 0 && (e.account === 'aeon' || e.account === 'ufj')) {
      const pair = list.find((x) => x.transferId === e.transferId && x !== e);
      if (pair && pair.account === 'salary') saving[e.account] += e.amount;
    } else if (e.type === 'deposit') {
      // 月々の貯金を口座に入れた（入金済み）
      saving[e.account] = (saving[e.account] || 0) + e.amount;
    }
    if (savingIds.includes(e.account) && e.type !== 'deposit' && !(e.type === 'transfer' && isSalaryTransfer(list, e))) {
      const pair = e.type === 'transfer' ? list.find((x) => x.transferId === e.transferId && x !== e) : null;
      const kind = pair && savingIds.includes(pair.account) ? 'internal' : e.category === '利息' ? 'interest' : null;
      items.push({ account: e.account, amount: e.amount, memo: e.memo || e.category || '', kind });
    }
  }
  return {
    month,
    kind: 'actual',
    gross: hasGross ? gross : null,
    net: list.some((e) => e.type === 'income' && (e.category === '給与' || e.category === '賞与')) ? net : null,
    pay: hasGross ? pay : null,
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
export function buildMonthly({ legacy, plans, ledger, settings, payslips }) {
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
  applyPayslips(months, payslips, start);
  // 先の予定の月: 貯金は「月々の額＋賞与の月の上乗せ」（生活費の画面・シミュレーションと同じ額。2026-12-20 決定）
  const planDep = (acc, mm) => {
    const r = ((plans && plans.months) || []).find((x) => x.month === mm);
    if (r) return (r[acc] && r[acc].deposit) || 0;
    const ps = ((plans && plans.months) || []).filter((x) => x[acc] && x[acc].deposit);
    return ps.length ? ps[ps.length - 1][acc].deposit : null;
  };
  for (const s of months) {
    if (s.kind !== 'planned' || s.month < start) continue;
    for (const r of ROUTINE_ACCOUNTS) {
      const want = depositAmount(settings, r.account, s.month, planDep) || 0;
      const diff = want - ((s.saving && s.saving[r.account]) || 0);
      if (!diff) continue;
      s.saving = { ...s.saving, [r.account]: want };
      s.flow = { ...s.flow, [r.account]: (s.flow[r.account] || 0) + diff };
    }
  }
  attachPay(months);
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

// =====================================================================
// 3つのセクション（生活費・給料・貯蓄）用の計算
// =====================================================================

// ---------- 生活費 ----------
// 表の順: 必ず払うもの（住宅ローン → 水道 → ガス・電気 → クレカ TF・UF・OKB）→ その他 → やりくり（猫ご飯・食費・タバコ・小遣い）
// budget: Excelの暫定予算（=タバコ+小遣い+猫+食費）の内訳
export const LIVING_ITEMS = [
  { key: 'mortgage', name: '住宅ローン', cats: ['住宅ローン'], col: 'mortgage', group: 'fixed' },
  { key: 'water', name: '水道', cats: ['水道'], col: 'water', group: 'fixed' },
  { key: 'gasElec', name: 'ガス・電気', cats: ['ガス・電気'], col: 'gasElec', group: 'fixed' },
  { key: 'cardTF', name: 'クレカ（TF）', cats: ['クレカ（TF）'], col: 'cardTF', group: 'fixed' },
  { key: 'cardUF', name: 'クレカ（UF）', cats: ['クレカ（UF）'], col: 'cardUF', group: 'fixed' },
  { key: 'cardOKB', name: 'クレカ（OKB）', cats: ['クレカ（OKB）'], col: 'cardOKB', group: 'fixed' },
  { key: 'hairBody', name: '髪・整体', cats: ['髪・整体'], col: 'hairBody', group: 'other', renamable: true },
  { key: 'cat', name: '猫様の生活費', cats: ['猫'], budget: '猫', group: 'budget' },
  { key: 'food', name: '食費', cats: ['食費'], budget: '食費', group: 'budget' },
  { key: 'tobacco', name: 'タバコ', cats: ['タバコ'], budget: 'タバコ', group: 'budget' },
  { key: 'pocket', name: '小遣い', cats: ['小遣い'], budget: '小遣い', group: 'budget' },
];
export const LIVING_GROUPS = { fixed: '必ず払うもの', other: 'その他', budget: 'やりくり' };

// その月の項目（名前を変えた項目・追加した項目を反映）
//   settings.living.items[key] = { name, cats }  … 名前の変更（cats に新しいカテゴリ名を足す）
//   settings.living.custom = [{ key, name, cats, from, to }] … 追加した項目（to が null なら毎月）
export function livingItemDefs(settings, month) {
  const lv = (settings && settings.living) || {};
  const ov = lv.items || {};
  const base = LIVING_ITEMS.map((it) => {
    const o = ov[it.key] || {};
    return { ...it, name: o.name || it.name, cats: [...new Set([...it.cats, ...(o.cats || [])])] };
  });
  const custom = (lv.custom || [])
    .filter((c) => c.from <= month && (!c.to || c.to >= month))
    .map((c) => ({ key: c.key, name: c.name, cats: c.cats && c.cats.length ? c.cats : [c.name], group: ['fixed', 'cash'].includes(c.group) ? c.group : 'other', custom: true, renamable: true, from: c.from, to: c.to || null }));
  // アプリで記録する月（ledgerStartMonth から）: 猫様の生活費と食費は「生活費（人＋猫）」1つにまとめ、小遣いは「平日のお小遣い」（2026-12-20 決定）
  let list = [...base, ...custom];
  if (month >= ((settings && settings.ledgerStartMonth) || '9999-12')) {
    const o = ov.living || {};
    const cats = base.filter((x) => x.key === 'cat' || x.key === 'food').flatMap((x) => x.cats);
    list = list.filter((x) => x.key !== 'cat' && x.key !== 'food').map((x) => (x.key === 'pocket' && !(ov.pocket && ov.pocket.name) ? { ...x, name: '平日のお小遣い' } : x));
    const lname = o.name || '生活費（人＋猫）';
    list.push({ key: 'living', name: lname, cats: [...new Set([lname, ...cats, ...(o.cats || [])])], group: 'budget', merged: true });
  }
  const order = ['fixed', 'other', 'budget', 'cash'];
  const budgetOrder = list.some((x) => x.merged) ? ['living', 'tobacco', 'pocket'] : [];
  return order.flatMap((g) => list.filter((it) => it.group === g).sort((a, b) => (g === 'budget' && budgetOrder.length ? (budgetOrder.indexOf(a.key) + 1 || 9) - (budgetOrder.indexOf(b.key) + 1 || 9) : 0)));
}

// 月次サマリ（summarizeRecord / summarizeLedger の結果）→ 項目ごとの金額
export function livingItems(s, defs = LIVING_ITEMS) {
  const out = {};
  for (const it of defs) out[it.key] = sum(it.cats.map((c) => (s && s.byCat && s.byCat[c]) || 0));
  return out;
}

// Excelの予定（plans.json の1か月）の項目別。暫定予算はタバコ・小遣い・猫・食費に分ける（入っていない項目は undefined）
export function planItems(rec, settings) {
  if (!rec) return {};
  const out = {};
  if (rec.budget && rec.budget.total != null) {
    const sp = splitBudget(rec.budget, rec.month, settings);
    for (const it of LIVING_ITEMS) if (it.budget) out[it.key] = sp[it.budget] || 0;
  }
  for (const it of LIVING_ITEMS) if (it.col && rec[it.col] != null) out[it.key] = rec[it.col];
  return out;
}

// 予測: 過去の同じ月の実績（直近3年）の平均。なければ直近6か月の平均
//   やりくりの項目（猫ご飯・食費・タバコ・小遣い）は予算なので予測しない
//   history: buildMonthly の結果のうち実績（legacy / actual）
export function forecastMonth(history, month) {
  const done = history.filter((s) => s.kind !== 'planned' && s.hasLiving && s.month < month);
  const same = done.filter((s) => s.month.slice(5) === month.slice(5)).sort((a, b) => b.month.localeCompare(a.month)).slice(0, 3);
  const recent = [...done].sort((a, b) => b.month.localeCompare(a.month)).slice(0, 6);
  const out = {};
  for (const it of LIVING_ITEMS) {
    const src = same.length ? same : recent;
    if (it.budget || !src.length) { out[it.key] = { amount: null, basis: it.budget ? '予算' : 'データなし', samples: [] }; continue; }
    const samples = src.map((s) => ({ month: s.month, amount: livingItems(s)[it.key] }));
    out[it.key] = {
      amount: Math.round(sum(samples.map((x) => x.amount)) / samples.length),
      basis: same.length ? `過去${same.length}年の${Number(month.slice(5))}月の平均` : `直近${recent.length}か月の平均`,
      samples,
    };
  }
  return out;
}

// 「○年○月から いくら」の一覧から、その月の値（amount が null の行は「設定なし」に戻す印）
export function valueFrom(list, month) {
  let v = null;
  for (const p of [...(list || [])].sort((a, b) => a.from.localeCompare(b.from))) if (p.from <= month) v = p.amount;
  return v;
}

const SOURCE_LABEL = { month: 'この月だけの見立て', routine: '毎月の見立て', default: '基本の額', excel: 'Excelの予定', budget: '暫定予算の内訳' };

// 見立て（その月の予定額）。優先: この月だけ > 毎月（開始月から）> Excelの予定 > 暫定予算の内訳 > 過去の実績からの予測
//   隔月の項目（水道）は、払わない月は見立てなし
export function livingPlan({ settings, plans, history }, month) {
  const lv = (settings && settings.living) || {};
  const once = (lv.months && lv.months[month]) || {};
  const recs = (plans && plans.months) || [];
  const rec = recs.find((r) => r.month === month);
  const excel = planItems(rec, settings);
  // Excelの予定に暫定予算がない月は、いちばん近い予定の内訳を使う
  let budgetFb = {};
  if (!rec || !rec.budget) {
    const withB = recs.filter((r) => r.budget);
    const near = withB.filter((r) => r.month <= month).pop() || withB[0];
    if (near) budgetFb = planItems({ budget: near.budget, month }, settings);
  }
  const useDefault = month >= ((settings && settings.ledgerStartMonth) || '9999-12');
  const fc = forecastMonth(history, month);
  return livingItemDefs(settings, month).map((it) => {
    const cycle = it.custom ? null : billingCycle(history, it.key, month);
    const off = !isCycleMonth(cycle, month);
    const routine = valueFrom(lv.routines && lv.routines[it.key], month);
    let amount = null;
    let source = null;
    if (once[it.key] != null) { amount = once[it.key]; source = 'month'; }
    else if (off) { amount = null; source = null; }
    else if (routine != null) { amount = routine; source = 'routine'; }
    else if (useDefault && frameDefault(it.key, settings, month) != null) { amount = frameDefault(it.key, settings, month); source = 'default'; }
    else if (excel[it.key] != null) { amount = excel[it.key]; source = 'excel'; }
    else if (budgetFb[it.key] != null) { amount = budgetFb[it.key]; source = 'budget'; }
    else if (fc[it.key] && fc[it.key].amount != null) { amount = fc[it.key].amount; source = 'forecast'; }
    const f = fc[it.key] || { amount: null, basis: '' };
    return { ...it, cycle, off, amount, source, basis: source === 'forecast' ? f.basis : SOURCE_LABEL[source] || '', forecast: f.amount, forecastBasis: f.basis };
  });
}

// 先の月の見立てと、過去の実績からの予測を並べる。予測が見立てより多くなりそうな項目に印
export function livingOutlook({ months, plans, settings }, from, n = 12) {
  const history = months.filter((s) => s.kind !== 'planned' && s.month < from);
  const rows = [];
  for (let i = 0; i < n; i++) {
    const month = addMonths(from, i);
    const items = livingPlan({ settings, plans, history }, month).map((it) => {
      const cmp = it.source && it.source !== 'forecast' && it.forecast != null && it.amount != null;
      const over = cmp && it.forecast - it.amount >= Math.max(3000, it.amount * 0.1);
      return { ...it, cmp, over };
    });
    const cmp = items.filter((x) => x.cmp);
    rows.push({
      month,
      items,
      planTotal: sum(items.map((x) => x.amount || 0)),
      // 見立てとの差は、見立て（予定）が入っている項目だけで比べる
      planDiff: cmp.length ? sum(cmp.map((x) => x.forecast - x.amount)) : null,
      overCount: items.filter((x) => x.over).length,
    });
  }
  return rows;
}

// ---------- 隔月の支払い（水道など） ----------
// 直近24か月の実績で、支払いが奇数月だけ（または偶数月だけ）なら隔月とみなす
export function billingCycle(months, key, before) {
  const done = months.filter((s) => s.kind !== 'planned' && s.hasLiving && s.month < before).slice(-24);
  const par = (s) => Number(s.month.slice(5)) % 2;
  const paid = done.filter((s) => livingItems(s)[key] > 0);
  if (paid.length < 4) return null;
  const p0 = par(paid[0]);
  if (!paid.every((s) => par(s) === p0)) return null;
  if (done.filter((s) => par(s) !== p0).length < 4) return null;
  return p0 === 1 ? 'odd' : 'even';
}

export function isCycleMonth(cycle, month) {
  if (!cycle) return true;
  return Number(month.slice(5)) % 2 === (cycle === 'odd' ? 1 : 0);
}

// ---------- 給料 ----------
// 給料と賞与を分ける。アプリの記録は「給与」「賞与」のカテゴリで分かれている。
// Excelの月は額面が合算なので、内訳の式（=給料+賞与）のうち、前後6か月のふだんの給料に近いものを給料とみなす。
// 判別できない月は mixed（合算）にする。給与明細を取り込んだら、その値で置き換える。
const PAY_TOL = 0.2;

function median(list) {
  if (!list.length) return null;
  const a = [...list].sort((x, y) => x - y);
  const n = a.length;
  return n % 2 ? a[(n - 1) / 2] : (a[n / 2 - 1] + a[n / 2]) / 2;
}

export function splitPay(gross, net, parts, netParts, ref) {
  const plain = { salary: gross, bonus: 0, salaryNet: net ?? null, bonusNet: net == null ? null : 0, mixed: false, estimated: true };
  const mixed = { salary: null, bonus: null, salaryNet: null, bonusNet: null, mixed: true, estimated: true };
  const multi = parts && parts.length > 1;
  if (!ref) return multi ? mixed : plain;
  if (!multi) return gross > ref * 1.5 ? mixed : plain; // 内訳がなくても、ふだんの1.5倍を超えれば賞与を含む
  const d = parts.map((p) => Math.abs(p - ref) / ref);
  const i = d.indexOf(Math.min(...d));
  if (d[i] > PAY_TOL || d.some((x, j) => j !== i && x <= PAY_TOL)) {
    // 大きさで見分けられないとき: 賞与はきりのよい額（100円単位）、給料は端数ありの額で入っている。
    // きりのよい額がちょうど1つなら、それを賞与、残りを給料とする
    const round = parts.map((p, j) => (p % 100 === 0 ? j : -1)).filter((j) => j >= 0);
    if (round.length !== 1) return mixed;
    const bonus = parts[round[0]];
    return { salary: gross - bonus, bonus, salaryNet: null, bonusNet: null, mixed: false, estimated: true };
  }
  const np = netParts && netParts.length === parts.length ? netParts : null;
  return {
    salary: parts[i], bonus: gross - parts[i],
    salaryNet: np ? np[i] : null, bonusNet: np && net != null ? net - np[i] : null,
    mixed: false, estimated: true,
  };
}

export function attachPay(months) {
  const plain = months.filter((s) => s.gross > 0 && !(s.grossParts && s.grossParts.length > 1) && !(s.pay && s.pay.bonus));
  for (const s of months) {
    if (s.pay || !s.gross) continue;
    const ref = median(plain.filter((x) => x !== s && Math.abs(monthsBetween(x.month, s.month)) <= 6).map((x) => x.gross));
    s.pay = splitPay(s.gross, s.net, s.grossParts, s.netParts, ref);
  }
}

const hasBonus = (s) => !!(s.pay && (s.pay.mixed || s.pay.bonus > 0));

// 年ごとの額面・うち賞与・手取・手取率
export function incomeByYear(months) {
  const map = new Map();
  for (const s of months) {
    const y = s.month.slice(0, 4);
    if (!map.has(y)) map.set(y, { year: y, gross: 0, net: 0, bonus: 0, mixedMonths: 0, grossActual: 0, netActual: 0, hasNet: false, plannedMonths: 0, months: [] });
    const t = map.get(y);
    t.months.push(s);
    t.gross += s.gross || 0;
    t.net += s.net || 0;
    if (s.pay && s.pay.mixed) t.mixedMonths++;
    else if (s.pay) t.bonus += s.pay.bonus || 0;
    if (s.net != null) t.hasNet = true;
    if (s.kind === 'planned') t.plannedMonths++;
    else { t.grossActual += s.gross || 0; t.netActual += s.net || 0; }
  }
  const list = [...map.values()].sort((a, b) => a.year.localeCompare(b.year));
  let prev = null;
  for (const t of list) {
    t.rate = t.hasNet && t.gross ? t.net / t.gross : null;
    t.grossDiff = prev && prev.gross ? t.gross - prev.gross : null;
    t.lastMonth = t.months.filter((s) => s.kind !== 'planned' && s.gross).map((s) => s.month).pop() || null;
    prev = t;
  }
  return list.filter((t) => t.gross || t.net);
}

// 今年の、記録済みの月までの合計と、前年の同じ月までの合計（12月分が未記録でも比べられるように）
export function incomeYearToDate(months, year) {
  const act = months.filter((s) => s.month.startsWith(year) && s.kind !== 'planned' && s.gross);
  const upto = act.length ? act[act.length - 1].month : null;
  const sumOf = (list, k) => list.reduce((a, s) => a + (s[k] || 0), 0);
  const prevYear = String(Number(year) - 1);
  const prevList = upto ? months.filter((s) => s.month.startsWith(prevYear) && s.kind !== 'planned' && s.month.slice(5) <= upto.slice(5)) : [];
  const missing = [];
  for (let m = 1; m <= 12; m++) {
    const mm = ym(Number(year), m);
    if (!act.some((s) => s.month === mm)) missing.push(mm);
  }
  return {
    upto,
    gross: sumOf(act, 'gross'),
    net: sumOf(act, 'net'),
    hasNet: act.some((s) => s.net != null),
    bonus: act.reduce((a, s) => a + ((s.pay && !s.pay.mixed && s.pay.bonus) || 0), 0),
    prevGross: prevList.length ? sumOf(prevList, 'gross') : null,
    missing,
  };
}

// 月ごとの手取率。賞与のある月は比べる対象から外し、給料だけの月どうしで「直近12か月の平均」との差を見る（±3ポイントで印）
export function takeHomeRates(months) {
  const rows = [];
  const past = [];
  for (const s of [...months].sort((a, b) => a.month.localeCompare(b.month))) {
    if (!s.gross || s.net == null) continue;
    const rate = s.net / s.gross;
    const bonus = hasBonus(s);
    const base = past.slice(-12);
    const avg = !bonus && base.length >= 3 ? sum(base) / base.length : null;
    const diff = avg == null ? null : rate - avg;
    rows.push({ month: s.month, kind: s.kind, gross: s.gross, net: s.net, rate, avg, diff, bonus, alert: diff != null && Math.abs(diff) >= 0.03 });
    if (s.kind !== 'planned' && !bonus) past.push(rate);
  }
  return rows;
}

// 選んだ年の1〜12月を必ず並べる。status: actual（記録済み）/ planned（予定）/ none（未記録）
//   給料と賞与は別の値で持つ（salary / bonus と、分かれば salaryNet / bonusNet）
export function incomeMonths(months, year) {
  const rates = new Map(takeHomeRates(months).map((r) => [r.month, r]));
  const rows = [];
  for (let m = 1; m <= 12; m++) {
    const month = ym(Number(year), m);
    const s = months.find((x) => x.month === month);
    const r = rates.get(month);
    const status = !s || !s.gross ? 'none' : s.kind === 'planned' ? 'planned' : 'actual';
    const p = (s && s.pay) || null;
    rows.push({
      month, status,
      gross: s && s.gross ? s.gross : null,
      net: s && s.gross ? s.net ?? null : null,
      salary: p ? (p.mixed ? null : p.salary) : s && s.gross ? s.gross : null,
      bonus: p ? (p.mixed ? null : p.bonus) : null,
      salaryNet: p && !p.mixed ? (p.bonus ? p.salaryNet : s.net ?? null) : null,
      bonusNet: p && !p.mixed && p.bonus ? p.bonusNet : null,
      mixed: !!(p && p.mixed),
      rate: r ? r.rate : null, diff: r ? r.diff : null, alert: r ? r.alert : false,
      slips: (s && s.slips) || [], slipFix: (s && s.slipFix) || null,
    });
  }
  return rows;
}

// ---------- 貯蓄 ----------
export function savingAccountIds(settings) {
  const ids = ((settings && settings.accounts) || []).filter((a) => a.inTotal).map((a) => a.id);
  return ids.length ? ids : ['aeon', 'ufj', 'rakuten'];
}

// 毎月の貯金（給料から別の財布に分けておき、ある程度たまったら口座へ入れる）
export const ROUTINE_ACCOUNTS = [{ account: 'aeon', name: '定期貯金' }, { account: 'ufj', name: '積立' }];

// 口座ごとの月々の額。優先: この月だけ > 設定（開始月から）> fallback（Excelの予定）
//   fallback: 数値（イオン銀行の額）または (account, month) => 額
export function routineAmount(settings, account, month, fallback = null) {
  const sv = (settings && settings.savings) || {};
  const once = sv.months && sv.months[month];
  if (once && once[account] != null) return once[account];
  const list = sv.routines && sv.routines[account];
  if (list && list.length) {
    const sorted = [...list].sort((a, b) => a.from.localeCompare(b.from));
    return month < sorted[0].from ? sorted[0].amount : valueFrom(sorted, month);
  }
  if (account === 'aeon') {
    // 以前の設定（monthly・annualTarget）はイオン銀行の額として読む
    if (sv.monthly && sv.monthly.length) {
      const sorted = [...sv.monthly].sort((a, b) => a.from.localeCompare(b.from));
      return month < sorted[0].from ? sorted[0].amount : valueFrom(sorted, month);
    }
    if (sv.annualTarget != null) return Math.round(sv.annualTarget / 12);
  }
  if (typeof fallback === 'function') return fallback(account, month);
  return account === 'aeon' ? fallback : null;
}

// 月々の貯金の合計（全口座）
export function monthlySaving(settings, month, fallback = null) {
  let t = 0;
  let any = false;
  for (const r of ROUTINE_ACCOUNTS) {
    const a = depositAmount(settings, r.account, month, fallback);
    if (a != null) { t += a; any = true; }
  }
  return any ? t : null;
}

// 年間目標 = その年の月々の貯金の合計
export function yearTarget(settings, year, fallback = null) {
  return targetToDate(settings, `${year}-12`, fallback);
}

export function targetToDate(settings, month, fallback = null) {
  const y = Number(month.slice(0, 4));
  let t = 0;
  let any = false;
  for (let m = 1; m <= Number(month.slice(5)); m++) {
    const a = monthlySaving(settings, ym(y, m), fallback);
    if (a != null) { t += a; any = true; }
  }
  return any ? t : null;
}

// 未入金: 給料から分けた月々の貯金のうち、まだ口座に入れていないもの
//   アプリで記録している月（ledgerStartMonth〜今月）の月々の額と、Excel時代で「未入金」にした月（settings.savings.pendingLegacy）
//   「入金済み」にすると ledger に type:'deposit'（forMonth＝何月分か）が入り、ここから消える
export function pendingDeposits({ settings, ledger, legacy }, month, fallback = null) {
  const start = (settings && settings.ledgerStartMonth) || month;
  const sv = (settings && settings.savings) || {};
  const done = new Set((ledger || []).filter((e) => e.type === 'deposit' && (e.status || 'actual') === 'actual').map((e) => `${e.account}|${e.forMonth}`));
  const out = [];
  for (const p of sv.pendingLegacy || []) {
    const rec = ((legacy && legacy.months) || []).find((r) => r.month === p.month);
    const amount = rec && rec[p.account] && rec[p.account].deposit;
    const r = ROUTINE_ACCOUNTS.find((x) => x.account === p.account);
    if (amount > 0 && !done.has(`${p.account}|${p.month}`)) out.push({ month: p.month, account: p.account, amount, name: r ? r.name : '', legacy: true });
  }
  for (let m = start; m <= month; m = addMonths(m, 1)) {
    for (const r of ROUTINE_ACCOUNTS) {
      const a = depositAmount(settings, r.account, m, fallback);
      if (a > 0 && !done.has(`${r.account}|${m}`)) out.push({ month: m, account: r.account, amount: a, name: r.name, legacy: false });
    }
  }
  return out.sort((a, b) => a.month.localeCompare(b.month));
}

// 口座ごとの「実際の残高」（入金済みだけ）と「見込み」（未入金を含む）
export function savingBalances(ctx, month, fallback = null) {
  const { balance } = currentBalances(ctx);
  const list = pendingDeposits(ctx, month, fallback);
  const ids = savingAccountIds(ctx.settings);
  const actual = {};
  const pending = {};
  const book = {};
  for (const id of ids) { actual[id] = balance[id] || 0; pending[id] = 0; }
  for (const p of list) {
    if (!(p.account in pending)) continue;
    pending[p.account] += p.amount;
    if (p.legacy) actual[p.account] -= p.amount; // Excelでは入金した扱いになっているので、実際の残高から除く
  }
  for (const id of ids) book[id] = actual[id] + pending[id];
  return {
    ids, actual, pending, book, list,
    actualTotal: sum(ids.map((k) => actual[k])),
    pendingTotal: sum(ids.map((k) => pending[k])),
    bookTotal: sum(ids.map((k) => book[k])),
  };
}

// 貯蓄口座どうしの移動（イオン→楽天証券など）を、どこから・どこへ・いくらで並べる
//   Excelの分: 楽天証券などへの入金と、ほかの貯蓄口座の同じ額の出金を組にする（savingLines と同じ見分け方）
//   アプリの分: 口座間の移動の記録で、両方が貯蓄口座のもの
export function savingMoves({ legacy, ledger, settings }) {
  const ids = savingAccountIds(settings);
  const start = (settings && settings.ledgerStartMonth) || '9999-12';
  const moves = [];
  for (const r of (legacy && legacy.months) || []) {
    if (r.month >= start) continue;
    const items = summarizeRecord(r, settings).items.filter((i) => ids.includes(i.account)).map((i) => ({ ...i }));
    for (const a of items) {
      if (a.used || a.amount <= 0) continue;
      const b = items.find((x) => !x.used && x !== a && x.account !== a.account && x.amount === -a.amount);
      if (!b) continue;
      a.used = b.used = true;
      moves.push({ month: r.month, from: b.account, to: a.account, amount: a.amount, memo: b.memo || '', legacy: true });
    }
  }
  for (const e of ledger || []) {
    if (e.type !== 'transfer' || e.amount >= 0 || (e.status || 'actual') !== 'actual' || !ids.includes(e.account)) continue;
    const pair = (ledger || []).find((x) => x.transferId === e.transferId && x !== e);
    if (pair && ids.includes(pair.account)) moves.push({ month: e.month, date: e.date, from: e.account, to: pair.account, amount: -e.amount, memo: e.memo || '', legacy: false });
  }
  return moves.sort((a, b) => (a.date || a.month).localeCompare(b.date || b.month));
}

// 口座ごとの「どこへいくら送ったか」「どこからいくら来たか」
export function moveTotals(moves, account) {
  const sent = {};
  const received = {};
  for (const m of moves) {
    if (m.from === account) sent[m.to] = (sent[m.to] || 0) + m.amount;
    if (m.to === account) received[m.from] = (received[m.from] || 0) + m.amount;
  }
  return { sent, received };
}

// 「入金済み」の記録（ledger に入れる1件）
export function makeDeposit({ account, forMonth, amount, date, settings }, now = new Date()) {
  return {
    id: newId(), date, month: accountingMonth(date, (settings && settings.monthStartDay) || 15),
    account, amount: Math.round(amount), category: '貯金の入金', type: 'deposit', forMonth, transferId: null,
    memo: `${Number(forMonth.slice(5))}月分（${forMonth.slice(0, 4)}年）`, status: 'actual', source: 'manual', createdAt: isoLocal(now),
  };
}

// 貯蓄口座の動きを種類分けする
//   deposit: 給与口座からの積立 / interest: 利息 / in: 臨時の入金（賞与・返済・売却など）
//   out: 取り崩し / internal: 貯蓄口座どうしの移動（合計は変わらない）
export const SAVING_KINDS = { deposit: '積立', interest: '利息', in: '臨時の入金', out: '取り崩し', internal: '口座間の移動' };

export function savingLines(s) {
  const lines = [];
  for (const acc of ['aeon', 'ufj']) if (s.saving && s.saving[acc]) lines.push({ account: acc, amount: s.saving[acc], memo: '給与口座から', kind: 'deposit' });
  const items = (s.items || []).map((i) => ({ ...i }));
  for (const it of items) if (!it.kind && /利息/.test(it.memo || '')) it.kind = 'interest';
  // 楽天証券への入金と、同じ金額の出金（ほかの貯蓄口座）は口座間の移動
  for (const a of items) {
    if (a.kind || a.amount <= 0) continue;
    const b = items.find((x) => !x.kind && x !== a && x.account !== a.account && x.amount === -a.amount);
    if (b) { a.kind = 'internal'; b.kind = 'internal'; }
  }
  for (const it of items) if (!it.kind) it.kind = it.amount >= 0 ? 'in' : 'out';
  return lines.concat(items);
}

// その年の実績月（upto まで）の種類別の合計
export function savingsYear(months, year, upto) {
  const out = { deposit: 0, interest: 0, in: 0, out: 0, internal: 0 };
  for (const s of months) {
    if (s.kind === 'planned' || !s.month.startsWith(year) || s.month > upto) continue;
    for (const l of savingLines(s)) out[l.kind] += l.amount;
  }
  out.increase = out.deposit + out.interest + out.in + out.out + out.internal;
  return out;
}

// 今年の目標に対する進み具合
//   nowTotal: 実績の資産合計 / month: 今の会計月 / fallback: 月々の積立が未設定のときの額
export function savingsProgress({ months, settings }, month, nowTotal, fallback = null) {
  const year = month.slice(0, 4);
  const target = yearTarget(settings, year, fallback);
  const expected = targetToDate(settings, month, fallback);
  const lastPrev = months.filter((s) => s.kind !== 'planned' && s.month <= `${Number(year) - 1}-12`).pop();
  const startTotal = lastPrev ? lastPrev.total : 0;
  const increase = nowTotal - startTotal;
  const ys = months.filter((s) => s.month.startsWith(year));
  const yearEndPlan = ys.some((s) => s.kind === 'planned') ? ys[ys.length - 1] : null;
  return {
    year, target, expected, startTotal, increase,
    monthly: monthlySaving(settings, month, fallback),
    ahead: expected == null ? null : increase - expected,
    ratio: target ? increase / target : null,
    flows: savingsYear(months, year, month),
    yearEndPlanTotal: yearEndPlan ? yearEndPlan.total : null,
    yearEndPlanIncrease: yearEndPlan ? yearEndPlan.total - startTotal : null,
  };
}

// 直近12か月（実績）で1か月あたりいくら増えたか
export function actualPace(months) {
  const act = months.filter((s) => s.kind !== 'planned');
  if (act.length < 2) return null;
  const last = act[act.length - 1];
  const base = act[Math.max(0, act.length - 13)];
  const n = monthsBetween(base.month, last.month);
  return n > 0 ? Math.round((last.total - base.total) / n) : null;
}

export function monthsBetween(a, b) {
  const [ya, ma] = a.split('-').map(Number);
  const [yb, mb] = b.split('-').map(Number);
  return (yb * 12 + mb) - (ya * 12 + ma);
}

// 毎月 monthly 円ずつ増やした場合の n か月後（returnPct は年利%。0なら単純な足し算）
export function projectTotal(start, monthly, returnPct, n) {
  const r = (returnPct || 0) / 100 / 12;
  let v = start;
  for (let i = 0; i < n; i++) v = v * (1 + r) + monthly;
  return Math.round(v);
}

// 何年後にいくらになるか。生年月があれば、そのときの年齢も付ける（月単位で数える）
//   paces: [{ label, monthly }]
export function ageAt(birthMonth, month) {
  if (!birthMonth || !/^\d{4}-\d{2}/.test(birthMonth)) return null;
  return Math.floor(monthsBetween(birthMonth.slice(0, 7), month) / 12);
}

export function projectionTable({ start, paces, returnPct = 0, birthMonth, month }) {
  const points = [1, 3, 5, 10, 20, 30].map((y) => {
    const age = ageAt(birthMonth, addMonths(month, y * 12));
    return { label: `${y}年後`, age, months: y * 12 };
  });
  return points.map((p) => ({
    ...p,
    values: paces.map((pc) => (pc.monthly == null ? null : projectTotal(start, pc.monthly, returnPct, p.months))),
  }));
}

// 年末ごとの資産合計（実績）
export function yearEndTotals(months) {
  const out = new Map();
  for (const s of months) if (s.kind !== 'planned') out.set(s.month.slice(0, 4), { year: s.month.slice(0, 4), month: s.month, total: s.total });
  return [...out.values()];
}

// ---------- 設定の補い ----------
// 古い設定にないカテゴリを足す（画面の中だけ。設定を保存したときにドライブにも入る）
const ADD_CATEGORIES = [{ name: '利息', group: 'income' }, { name: '返金・返済', group: 'income' }, { name: '立替精算', group: 'income' }, { name: '立替（仕事）', group: 'reimburse' }];
export function normalizeSettings(settings) {
  const s = JSON.parse(JSON.stringify(settings || {}));
  s.categories = s.categories || [];
  for (const c of ADD_CATEGORIES) if (!s.categories.some((x) => x.name === c.name)) s.categories.push({ ...c });
  s.savings = s.savings || {};
  // 以前の「月々の積立」（イオン銀行の額）を口座ごとの形へ
  if (s.savings.monthly && !s.savings.routines) s.savings.routines = { aeon: s.savings.monthly };
  delete s.savings.monthly;
  s.living = s.living || {};
  // 生活費に追加した項目・名前を変えた項目のカテゴリを、記録画面のボタンにも出す
  const names = [...((s.living.custom || []).map((c) => c.name)), ...Object.values(s.living.items || {}).map((o) => o.name)].filter(Boolean);
  for (const n of names) if (!s.categories.some((x) => x.name === n)) s.categories.push({ name: n, group: 'living' });
  return s;
}

// =====================================================================
// 給与明細（段階2）
// =====================================================================
// 明細から読んだ値を、保存する形にする。key が同じ明細は同じもの（二重に取り込まない）
export function payslipRecord(slip, { file = '', source = 'gmail' } = {}, now = new Date()) {
  const key = `${slip.kind}-${slip.titleMonth}-${slip.gross}-${slip.net}`;
  return {
    key, kind: slip.kind, titleMonth: slip.titleMonth, workMonth: slip.workMonth, payMonth: slip.payMonth,
    payDate: `${slip.payMonth}-15`,
    gross: slip.gross, deductTotal: slip.deductTotal, net: slip.net, bank: slip.bank ?? null, cash: slip.cash ?? null,
    pay: slip.pay, deduct: slip.deduct, work: slip.work || {},
    reimburse: slipReimburse(slip),
    checks: slip.checks, file, source, importedAt: isoLocal(now),
  };
}

// 立替経費精算は、立て替えたお金が戻ってきただけなので給料（額面・手取）に入れない（Excelは2026年4・5・10月だけ額面に含めていた）
export const REIMBURSE_ITEMS = ['立替経費精算'];
export function slipReimburse(slip) {
  return sum((slip.pay || []).filter((p) => REIMBURSE_ITEMS.includes(p.name)).map((p) => p.amount));
}
// 給料としての額面・手取（立替経費精算を除く）
export function slipIncome(slip) {
  const r = slipReimburse(slip);
  return { gross: slip.gross - r, net: slip.net - r, reimburse: r };
}

// 明細 → 給与・賞与の入金（アプリで記録している月だけ）。
//   同じ明細の入金があれば何もしない。手で入れた同じ月の「給与／賞与」があれば、その記録を明細の値に直す
export function payslipEntries(rec, ledger, settings, now = new Date()) {
  const start = (settings && settings.ledgerStartMonth) || '9999-12';
  if (rec.payMonth < start) return { upsert: [], note: 'Excelの期間（入金は記録しない）' };
  const category = rec.kind === 'bonus' ? '賞与' : '給与';
  const list = (ledger || []).filter((e) => e.type === 'income' && e.category === category && e.month === rec.payMonth);
  if (list.some((e) => e.payslipKey === rec.key)) return { upsert: [], note: '入金は記録済み' };
  const inc = slipIncome(rec);
  // 立替経費精算は「立替精算」の入金として別に記録（給料には入れない）
  const extra = [];
  if (inc.reimburse > 0) {
    const [r] = makeEntries({ type: 'income', amount: inc.reimburse, date: rec.payDate, month: rec.payMonth, account: 'salary', category: '立替精算', memo: '立替経費精算（明細）', source: 'payslip' }, settings, now);
    r.payslipKey = rec.key;
    extra.push(r);
  }
  const manual = list.find((e) => !e.payslipKey);
  if (manual) {
    return {
      upsert: [{ ...manual, amount: inc.net, gross: inc.gross, payslipKey: rec.key, updatedAt: isoLocal(now) }, ...extra],
      note: manual.amount === inc.net ? '手入力の入金に明細をつないだ' : `手入力の入金 ${yen(manual.amount)} を明細の ${yen(inc.net)} に直した`,
    };
  }
  const [e] = makeEntries({ type: 'income', amount: inc.net, date: rec.payDate, month: rec.payMonth, account: 'salary', category, gross: inc.gross, memo: rec.kind === 'bonus' ? '賞与明細' : `${Number(rec.workMonth.slice(5))}月分の給料（明細）`, source: 'payslip' }, settings, now);
  e.payslipKey = rec.key;
  return { upsert: [e, ...extra], note: inc.reimburse ? `入金を記録（立替経費精算 ${yen(inc.reimburse)} は別に記録）` : '入金を記録' };
}

// 月次に明細の値を当てる: 給料と賞与は明細どおり（賞与は賞与明細だけ）。Excelの月も額面・手取を明細の値にする
export function applyPayslips(months, payslips, start = '9999-12') {
  const slips = (payslips && payslips.slips) || [];
  if (!slips.length) return;
  const by = new Map();
  for (const sl of slips) (by.get(sl.payMonth) || by.set(sl.payMonth, []).get(sl.payMonth)).push(sl);
  for (const s of months) {
    const list = by.get(s.month);
    if (!list || s.kind === 'planned') continue;
    const part = (k, f) => sum(list.filter((x) => x.kind === k).map((x) => slipIncome(x)[f]));
    const pay = { salary: part('salary', 'gross'), bonus: part('bonus', 'gross'), salaryNet: part('salary', 'net'), bonusNet: part('bonus', 'net'), mixed: false, fromSlip: true };
    const g = sum(list.map((x) => slipIncome(x).gross));
    const n = sum(list.map((x) => slipIncome(x).net));
    if (s.month < start && s.gross != null) {
      // 明細がある月は明細だけを正とする。賞与は賞与明細の分だけ。
      // Excelとの差を賞与や給料とみなさない（Excelが立替経費精算を額面に含めた月に、差が賞与になっていた）
      if (g !== s.gross || n !== s.net) {
        const re = sum(list.map((x) => slipReimburse(x)));
        s.slipFix = { gross: s.gross, net: s.net, reimburse: re > 0 && s.gross - g === re && s.net - n === re ? re : 0 };
      }
      s.gross = g;
      s.net = n;
    }
    s.pay = pay;
    s.slips = list;
  }
}

// =====================================================================
// クレカの請求額（Gmail）
//   GAS（gas/bills_gmail.gs）が「お支払い予定金額のご案内」メールから支払日と金額を読み、inbox/bill/ に置く。
//   アプリは data/bills.json に残し、アプリで記録する月は「クレカ（TF）」の支出として記録する。
// =====================================================================
export const BILL_CARDS = { tf: { name: 'トヨタファイナンス', category: 'クレカ（TF）', account: 'salary' } };

// メール本文から支払日と金額を読む（GAS にも同じ関数がある）
//   旧: 「お支払い日：2025年12月2日 お支払い予定金額：32442円」 新: 「お支払い日 2027年1月4日 お支払い予定金額 43,387円」
export function parseTfBill(text) {
  const t = String(text || '').replace(/[\s\u3000]+/g, ' ');
  const m = t.match(/お支払い日 ?[：:]? ?(\d{4})年 ?(\d{1,2})月 ?(\d{1,2})日.{0,80}?お支払い予定金額 ?[：:]? ?([\d,，]+) ?円/);
  if (!m) return null;
  const amount = Number(m[4].replace(/[,，]/g, ''));
  if (!Number.isInteger(amount)) return null;
  return { payDate: `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`, amount };
}

// inbox のファイルの中身 → bills.json の1件（形が違うものは null）
export function billRecord(raw, settings) {
  if (!raw || !BILL_CARDS[raw.card]) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw.payDate || '')) return null;
  if (!Number.isInteger(raw.amount) || raw.amount < 0 || raw.amount > 10000000) return null;
  return {
    key: `${raw.card}-${raw.payDate}`,
    card: raw.card,
    payDate: raw.payDate,
    month: accountingMonth(raw.payDate, (settings && settings.monthStartDay) || 15),
    amount: raw.amount,
    mailDate: raw.mailDate || '',
    msgId: raw.msgId || '',
  };
}

// 同じ支払日の請求が2通あれば、新しいメールの値を使う（入れておいた立替の額は引き継ぐ）
export function mergeBills(old, add) {
  const by = new Map((old || []).map((b) => [b.key, b]));
  for (const b of add) {
    const o = by.get(b.key);
    if (!o) by.set(b.key, b);
    else if ((b.mailDate || '') >= (o.mailDate || '')) by.set(b.key, b.reimburse == null && o.reimburse != null ? { ...b, reimburse: o.reimburse } : b);
  }
  return [...by.values()].sort((a, b) => a.payDate.localeCompare(b.payDate) || a.card.localeCompare(b.card));
}

// カードで立て替えた仕事の分（給与明細の立替経費精算で戻る）。生活費にも特別支出にも数えない
export const REIMBURSE_CATEGORY = '立替（仕事）';

// 請求額のうち生活費の分と立替の分
export function billSplit(bill) {
  const r = Math.min(Math.max(Math.round(bill.reimburse || 0), 0), bill.amount);
  return { living: bill.amount - r, reimburse: r };
}

// 請求額 → 取引（アプリで記録する月だけ）。生活費の分は「クレカ（TF）」、立替の分は「立替（仕事）」
export function billEntries(bill, ledger, settings, now = new Date()) {
  const start = (settings && settings.ledgerStartMonth) || '9999-12';
  if (bill.month < start) return { upsert: [], remove: [], note: 'Excelの期間（記録しない）' };
  const card = BILL_CARDS[bill.card];
  const sp = billSplit(bill);
  const [, m, d] = bill.payDate.split('-').map(Number);
  const upsert = [];
  const remove = [];
  const notes = [];
  for (const [category, amount] of [[card.category, sp.living], [REIMBURSE_CATEGORY, sp.reimburse]]) {
    const list = (ledger || []).filter((e) => e.type === 'expense' && e.category === category && e.month === bill.month);
    // 生活費の分は、手入力の同じ項目があればそれをメールの値に直す
    const cur = list.find((e) => e.billKey === bill.key) || (category === card.category ? list.find((e) => !e.billKey) : null);
    const label = category === card.category ? '' : '立替 ';
    if (amount <= 0) {
      if (cur && cur.billKey) { remove.push(cur); notes.push(`${label}${yen(-cur.amount)} を外した`); }
      continue;
    }
    if (cur) {
      if (-cur.amount === amount && cur.billKey === bill.key) continue;
      upsert.push({ ...cur, amount: -amount, billKey: bill.key, updatedAt: isoLocal(now) });
      notes.push(!cur.billKey ? (-cur.amount === amount ? '手入力の記録にメールをつないだ' : `手入力の ${yen(-cur.amount)} をメールの ${yen(amount)} に直した`) : `${label}${yen(-cur.amount)} を ${yen(amount)} に直した`);
      continue;
    }
    const [e] = makeEntries({ type: 'expense', amount, date: bill.payDate, month: bill.month, account: card.account, category, memo: `${m}月${d}日払い（メール${category === card.category ? '' : '・TFの立替分'}）`, source: 'gmail' }, settings, now);
    e.billKey = bill.key;
    upsert.push(e);
    notes.push(`${label}記録した`);
  }
  if (!upsert.length && !remove.length) return { upsert, remove, note: bill.amount <= 0 ? '請求なし' : '記録済み' };
  return { upsert, remove, note: notes.join('、') };
}

// ---------- 給料の内訳（明細の控除を「社会保険」と「税金」に分ける） ----------
// 社会保険＝健康保険・介護保険・厚生年金・雇用保険・子ども子育て支援金（名前に「保険」「年金」「子ども」「支援金」）
// 税金＝所得税・住民税・源泉調整（名前に「税」、または源泉調整）
// 現物＝支給にある「商品券」を控除の「商品券相殺」で引いたもの。お金では受け取っていないが額面（年収）には入る
export function slipDeductions(slips) {
  const out = { social: 0, tax: 0, other: 0, inKind: {}, slips: 0 };
  for (const s of slips || []) {
    out.slips++;
    const payNames = new Set((s.pay || []).map((p) => p.name));
    for (const d of s.deduct || []) {
      const a = Number(d.amount) || 0;
      const kind = d.name.endsWith('相殺') ? d.name.slice(0, -2) : null;
      if (/保険|年金|子ども|支援金/.test(d.name)) out.social += a;
      else if (/税/.test(d.name) || d.name === '源泉調整') out.tax += a;
      else if (kind && payNames.has(kind)) out.inKind[kind] = (out.inKind[kind] || 0) + a;
      else out.other += a;
    }
  }
  return out;
}

// ---------- 生活費の「必ず払うもの」（画面案 第2版） ----------
// 支払日の決まり。next: 会計月の翌月の日。hand: 金額は手入力（メールなどから取れない）
export const FIXED_ITEMS = [
  // 並びは支払日の順（会計月は15日から）: 16日 → 26日 → 翌2日 → 翌10日 → 翌12日（2026-12-20 決定。水道の26日はExcelの支払日の行）
  { key: 'mortgage', day: 16, next: false, rule: '16日・給与口座' },
  { key: 'water', day: 26, next: false, rule: '26日', hand: true },
  { key: 'cardTF', day: 2, next: true, rule: '翌2日・メールの請求額', fetch: 'mail' },
  { key: 'gasElec', day: 10, next: true, rule: '翌10日', fetch: 'mail-image' },
  { key: 'cardOKB', day: 12, next: true, rule: '翌12日', hand: true },
  { key: 'cardUF', day: 12, next: true, rule: '翌12日', hand: true },
];

// その月（会計月）の支払日。day がない項目は null
export function payDue(rule, month) {
  if (!rule || !rule.day) return null;
  const m = rule.next ? addMonths(month, 1) : month;
  return `${m}-${String(rule.day).padStart(2, '0')}`;
}

// 状態と、出す金額を決める
//   none＝今月なし／done＝支払い済み／fixed＝確定／alert＝要確認／plan＝見立て／empty＝未入力
//   result: その月の記録の合計、plan: 見立て、userSet: 見立てを自分で入れた、due: 支払日（YYYY-MM-DD）
export function fixedStatus({ result, plan, off, hand, userSet, due, today }) {
  if (result > 0) return { status: due && due <= today ? 'done' : 'fixed', amount: result };
  if (off) return { status: 'none', amount: 0 };
  if (hand && !userSet) return { status: 'empty', amount: null };
  // 手入力の項目は、入れた額がその月の請求額（0なら今月なし）
  if (hand && userSet) return plan ? { status: due && due <= today ? 'done' : 'fixed', amount: plan } : { status: 'none', amount: 0 };
  if (due && due < today) return { status: 'alert', amount: plan };
  return { status: 'plan', amount: plan };
}

// その月に貯金へ回す額（月々の貯金＋Excelの予定にある臨時の入金。例: 賞与→イオン）
export function savingsOut({ settings }, month, fallback = null) {
  const out = [];
  for (const r of ROUTINE_ACCOUNTS) {
    const a = depositAmount(settings, r.account, month, fallback);
    if (a) out.push({ account: r.account, name: r.name, amount: a, extra: bonusExtra(settings, r.account, month) });
  }
  return out;
}

// ---------- 生活費枠の初期値（2026-12-20 決定） ----------
// 生活費（人＋猫） 55,000／タバコ＝1箱の値段（なければ520円）×1日の箱数×その月の日数（15日〜翌14日）／平日のお小遣い 24,000（Excelの暫定予算の小遣い）
// アプリで記録している月（ledgerStartMonth から）だけに使う。Excelの頃の月はExcelの値のまま
export const FRAME_DEFAULTS = { living: 55000, tobacco: 'tobacco', pocket: 24000 };
export function frameDefault(key, settings, month) {
  const d = FRAME_DEFAULTS[key];
  if (d == null) return null;
  if (d !== 'tobacco') return d;
  const price = tobaccoPrice(settings, month) || 520;
  const packs = (settings && settings.tobacco && settings.tobacco.packsPerDay) || 1;
  return Math.round(price * packs * daysInAccountingMonth(month));
}

// 生活費枠から外した項目（settings.living.hidden[key] = [{ from, to }]、to が null ならその月からずっと）
export function isHidden(settings, key, month) {
  const list = (settings && settings.living && settings.living.hidden && settings.living.hidden[key]) || [];
  return list.some((h) => h.from <= month && (!h.to || h.to >= month));
}

// ---------- 貯金: 定例＋賞与の月の上乗せ（2026-12-20 決定） ----------
// 定期貯金（イオン）は毎月11万＋賞与の月（6月・12月）に20万。settings.savings.bonusExtra で変えられる
export const BONUS_EXTRA = { account: 'aeon', amount: 200000, months: [6, 12] };
export function bonusExtra(settings, account, month) {
  const b = (settings && settings.savings && settings.savings.bonusExtra) || BONUS_EXTRA;
  return b.account === account && b.months.includes(Number(month.slice(5))) ? b.amount : 0;
}
// その月に口座へ入れる額。「この月だけ」の額を入れた月はその額（上乗せ込みとみなす）
export function depositAmount(settings, account, month, fallback = null) {
  const once = settings && settings.savings && settings.savings.months && settings.savings.months[month];
  if (once && once[account] != null) return once[account];
  const base = routineAmount(settings, account, month, fallback);
  if (base == null) return null;
  return base + bonusExtra(settings, account, month);
}

// その月に口座へ入れる額を、定期貯金と賞与の上乗せに分ける（「この月だけ」の額を入れた月は分けない）
export function depositParts(settings, account, month, fallback = null) {
  const total = depositAmount(settings, account, month, fallback) || 0;
  const once = settings && settings.savings && settings.savings.months && settings.savings.months[month];
  const bonus = once && once[account] != null ? 0 : bonusExtra(settings, account, month);
  return [{ label: '定期貯金', amount: total - bonus }, { label: '賞与', amount: bonus }].filter((p) => p.amount);
}
// Excelの頃の月の「賞与」の入金（イオンのその他収入の列。備考が「賞与」で始まるもの）
export const isBonusItem = (account, it) => account === 'aeon' && it.amount > 0 && /^賞与/.test(it.memo || '');

// ---------- ガス・電気（東邦ガス）のスクショから請求額を読む ----------
// ドライブのOCRの文字から読む。OCRは見出しと数字の行がずれることがあるので、
//   1) 「ご請求金額・請求額・お支払い金額・合計」の行か、その下3行までにある「○円」
//   2) なければ、いちばん大きい「○円」
// kind は画面に「電気」「ガス」のどちらが出ているか（両方・不明は null）。2枚読んだときの内訳に使う
export function parseUtilityBill(text) {
  const norm = String(text || '')
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[，､]/g, ',').replace(/[．]/g, '.').replace(/[￥¥]/g, '');
  const lines = norm.split(/\r?\n/).map((l) => l.replace(/[\s\u3000]+/g, ''));
  const yenIn = (l) => [...l.matchAll(/(\d{1,3}(?:,\d{3})+|\d+)円/g)].map((m) => Number(m[1].replace(/,/g, ''))).filter((n) => n > 0 && n < 1000000);
  const KEY = /ご?請求(金)?額|お支払(い)?(予定)?金額|合計(金額)?/;
  let amount = null;
  let how = null;
  for (let i = 0; i < lines.length && amount == null; i++) {
    if (!KEY.test(lines[i])) continue;
    for (let j = i; j <= i + 3 && j < lines.length; j++) {
      const v = yenIn(lines[j]);
      if (v.length) { amount = v[0]; how = 'label'; break; }
    }
  }
  if (amount == null) {
    const all = lines.flatMap(yenIn);
    if (all.length) { amount = Math.max(...all); how = 'max'; }
  }
  const elec = /電気/.test(norm);
  const gas = /ガス(料金|代|ご使用|使用量)|都市ガス|ガス(\s|$)/.test(norm.replace(/東邦ガス/g, ''));
  return { amount, how, kind: elec && !gas ? 'elec' : gas && !elec ? 'gas' : null };
}

// 外した項目を、その月から戻す（それより前の月は外したまま）
export function unhide(hiddenList, month) {
  const out = [];
  for (const h of hiddenList || []) {
    if (h.from >= month) continue; // その月から先の「外す」は消す
    if (h.to && h.to < month) { out.push(h); continue; }
    out.push({ from: h.from, to: addMonths(month, -1) });
  }
  return out;
}

// ---------- 画面案 第3版（2026-12-20 決定） ----------
// 必ず払うものの見え方。状態は日付で決める: 今月なし／支払済（支払日が今日より前）／支払予定（今日から）
// 金額の色: 黒＝確定（記録がある・手で入れた・Excelの予定の額）、青＝未定（過去からの見立てなど）
export function fixedView({ st, due, today, source }) {
  if (st.status === 'none') return { label: '今月なし', cls: 'none', blue: false, amount: 0 };
  const recorded = st.status === 'done' || st.status === 'fixed';
  const paid = due ? due < today : recorded;
  const confirmed = recorded || ['month', 'routine', 'excel'].includes(source);
  return { label: paid ? '支払済' : '支払予定', cls: paid ? 'paid' : 'due', blue: !confirmed, amount: st.amount };
}

// 未精算＝必ず払うもののうち、まだ払っていない（支払予定の）額の合計
export function unsettledTotal(views) {
  return sum(views.filter((v) => v.label === '支払予定').map((v) => v.amount || 0));
}

// Excelの頃の月の、口座ごとの入金・出金（Excelの列のとおり）
export function legacyAccountLines(rec, account) {
  if (!rec) return [];
  const out = [];
  const a = rec[account] || {};
  if (account === 'aeon' && a.deposit) out.push({ name: '定期貯金（給料から）', amount: a.deposit });
  if (account === 'ufj' && a.deposit) out.push({ name: '積立（給料から）', amount: a.deposit });
  for (const i of a.items || []) out.push({ name: i.memo || 'その他', amount: i.amount });
  if (account === 'rakuten') {
    const rk = rec.rakuten || {};
    if (rk.deposit1) out.push({ name: '入金', amount: rk.deposit1 });
    if (rk.deposit2) out.push({ name: '入金', amount: rk.deposit2 });
    if (rk.profit) out.push({ name: '利益確定', amount: rk.profit });
  }
  return out;
}

// その年（会計月の年）に貯金へ入れる額。Excelの頃の月はExcelの定期貯金・積立の列、アプリの月は月々の額（賞与の月の上乗せ込み）
export function yearSaving({ settings, legacy }, year, fallback = null) {
  const start = (settings && settings.ledgerStartMonth) || '9999-12';
  let total = 0;
  for (let i = 1; i <= 12; i++) {
    const m = ym(Number(year), i);
    if (m < start) {
      const rec = ((legacy && legacy.months) || []).find((r) => r.month === m);
      if (rec) total += ((rec.aeon && rec.aeon.deposit) || 0) + ((rec.ufj && rec.ufj.deposit) || 0);
    } else {
      for (const r of ROUTINE_ACCOUNTS) total += depositAmount(settings, r.account, m, fallback) || 0;
    }
  }
  return total;
}

// 今のペースでの貯金の目標: 年ごとに「1年で貯める額」と「年末の資産」
//   nowTotal: 今の資産（未入金の貯金を含む）。そこへ来月から年末までの月々の額を足していく。取り崩しと運用の増減は入れない
export function savingTargets({ settings, legacy }, month, nowTotal, years = 5, fallback = null) {
  const rows = [];
  let bal = nowTotal;
  const y0 = Number(month.slice(0, 4));
  for (let y = y0; y < y0 + years; y++) {
    for (let i = 1; i <= 12; i++) {
      const m = ym(y, i);
      if (m <= month) continue;
      for (const r of ROUTINE_ACCOUNTS) bal += depositAmount(settings, r.account, m, fallback) || 0;
    }
    rows.push({ year: String(y), saving: yearSaving({ settings, legacy }, y, fallback), end: bal });
  }
  return rows;
}

// 締め作業: 持ち越しをどうするか（settings.living.closes[month] = { carry, choice, date, transferId }）
export const CLOSE_CHOICES = { hold: '保留', misc: '雑費で消化', ufj: 'UFJに追加', aeon: 'イオン銀行に追加' };
export function heldCarries(settings) {
  const cl = (settings && settings.living && settings.living.closes) || {};
  return Object.entries(cl).filter(([, c]) => c && c.choice === 'hold').map(([month, c]) => ({ month, carry: c.carry })).sort((a, b) => a.month.localeCompare(b.month));
}

// ---------- 画面案 第4版（2026-12-20 決定） ----------
// 生活費（人＋猫）の週の予算: 月の額 ÷ その月の日数 × 7日。会計月の初日から7日ずつ区切り、最後の週は残りの日数
//   最後の週は「月の額 − ほかの週の合計」にして、合計がちょうど月の額になるようにする
export function weekBudgets(month, total, startDay = 15) {
  const days = daysInAccountingMonth(month);
  const first = new Date(Number(month.slice(0, 4)), Number(month.slice(5)) - 1, startDay);
  const iso = (d) => isoLocal(d).slice(0, 10);
  const out = [];
  let used = 0;
  for (let i = 0; i < days; i += 7) {
    const n = Math.min(7, days - i);
    const from = new Date(first); from.setDate(first.getDate() + i);
    const to = new Date(first); to.setDate(first.getDate() + i + n - 1);
    const last = i + 7 >= days;
    const budget = last ? total - used : Math.round((total / days) * n);
    used += budget;
    out.push({ from: iso(from), to: iso(to), days: n, budget });
  }
  return out;
}

// その年の口座ごとの貯金: 見込み（入れる予定の額）と実績（実際に口座へ入れた額）
//   Excelの頃の月: どちらもExcelの定期貯金・積立の列／アプリの月: 見込み＝月々の額（賞与の月の上乗せ込み）、実績＝「確保済み」の記録
export function yearSavingByAccount({ settings, legacy, ledger }, year, fallback = null) {
  const start = (settings && settings.ledgerStartMonth) || '9999-12';
  const out = {};
  for (const r of ROUTINE_ACCOUNTS) out[r.account] = { plan: 0, actual: 0, parts: [] };
  // parts: 見込みの内訳（同じ額が続く月をまとめる。例: 月110,000×12、賞与200,000×2）
  const part = (o, label, amount) => {
    if (!amount) return;
    const p = o.parts.find((x) => x.label === label && x.amount === amount);
    if (p) p.count++; else o.parts.push({ label, amount, count: 1 });
  };
  for (let i = 1; i <= 12; i++) {
    const m = ym(Number(year), i);
    for (const r of ROUTINE_ACCOUNTS) {
      const o = out[r.account];
      if (m < start) {
        const rec = ((legacy && legacy.months) || []).find((x) => x.month === m);
        const a = (rec && rec[r.account]) || {};
        const bonus = (a.items || []).filter((it) => isBonusItem(r.account, it));
        const v = (a.deposit || 0) + sum(bonus.map((it) => it.amount));
        o.plan += v;
        o.actual += v;
        part(o, '定期貯金', a.deposit);
        for (const it of bonus) part(o, '賞与', it.amount);
      } else {
        for (const p of depositParts(settings, r.account, m, fallback)) part(o, p.label, p.amount);
        o.plan += depositAmount(settings, r.account, m, fallback) || 0;
        o.actual += sum((ledger || []).filter((e) => e.type === 'deposit' && e.account === r.account && e.forMonth === m && (e.status || 'actual') === 'actual').map((e) => e.amount));
      }
    }
  }
  return out;
}

// 口座ごとのシミュレーション: 今の残高（未入金の貯金を含む）に、来月から年末までの月々の額を足していく
//   start = { aeon, ufj, rakuten, ... }。楽天証券など月々の額がない口座はそのまま。取り崩し・運用の増減は入れない
export function simulateAccounts({ settings }, month, start, toYear, fallback = null) {
  const bal = { ...start };
  const rows = [];
  const y0 = Number(month.slice(0, 4));
  for (let y = y0; y <= toYear; y++) {
    const saving = {};
    for (const r of ROUTINE_ACCOUNTS) saving[r.account] = 0;
    for (let i = 1; i <= 12; i++) {
      const m = ym(y, i);
      for (const r of ROUTINE_ACCOUNTS) {
        const a = depositAmount(settings, r.account, m, fallback) || 0;
        saving[r.account] += a;
        if (m > month) bal[r.account] = (bal[r.account] || 0) + a;
      }
    }
    rows.push({ year: String(y), saving, balance: { ...bal }, total: sum(Object.values(bal)) });
  }
  return rows;
}

// 口座のページの1年分（イオン・UFJ・楽天証券）: 1月〜12月の口座残高と出し入れ、年間目標、今年の貯金
//   年間目標＝その年の各月に決めた定期貯金の合計（イオンは賞与の上乗せも足す）
//   今年の貯金＝定期（定期貯金・賞与。reg）＋イレギュラー（そのほか）。楽天証券へ移した分と「含めない」（exclude）は数えない
//   cur（今月）までは確定、来月から先は見込み（予定どおりの定期貯金）
export function accountYear({ months, legacy, ledger, settings, moves }, year, account, cur, fallback = null) {
  const start = (settings && settings.ledgerStartMonth) || '9999-12';
  const act = (ledger || []).filter((e) => (e.status || 'actual') === 'actual');
  const done = new Set(act.filter((e) => e.type === 'deposit' && e.account === account).map((e) => e.forMonth));
  const byMonth = new Map((months || []).map((s) => [s.month, s]));
  const rows = [];
  let bal = 0;
  let carry = 0; // 今月までの、まだ口座に入れていない定期貯金（見込みの残高には足す）
  const first = months && months.length ? months[0].month : `${year}-01`;
  const from = first < `${year}-01` ? first : `${year}-01`;
  for (let m = from; m <= `${year}-12`; m = addMonths(m, 1)) {
    const s = byMonth.get(m);
    const lines = [];
    const dep = m >= start && !done.has(m) ? depositAmount(settings, account, m, fallback) || 0 : 0;
    const depLines = dep ? depositParts(settings, account, m, fallback).map((p) => ({ month: m, account, label: p.label, amount: p.amount, dep: true, reg: true, plan: true })) : [];
    if (m <= cur) {
      if (s && s.kind !== 'planned') bal += s.flow[account] || 0;
      if (m < start) {
        const rec = ((legacy && legacy.months) || []).find((x) => x.month === m);
        const a = (rec && rec[account]) || {};
        const sent = (moves || []).filter((x) => x.month === m && x.from === account && x.to === 'rakuten').map((x) => -x.amount);
        if (a.deposit) lines.push({ src: 'legacy', account, month: m, idx: 'deposit', label: '定期貯金', amount: a.deposit, dep: true, reg: true, date: a.depositDate || '' });
        if (account === 'rakuten') lines.push(...rakutenLegacyLines(a, m, moves));
        (a.items || []).forEach((it, i) => {
          const k = sent.indexOf(it.amount);
          if (k >= 0) sent.splice(k, 1);
          const toRakuten = it.amount < 0 && (k >= 0 || /楽天証券/.test(it.memo || ''));
          lines.push({ src: 'legacy', account, month: m, idx: i, label: it.memo || '', amount: it.amount, toRakuten, reg: isBonusItem(account, it), exclude: toRakuten || !!it.exclude, canExclude: !toRakuten && !isBonusItem(account, it), added: !!it.added, date: it.date || '' });
        });
      } else {
        lines.push(...accountLedgerLines(act, m, account));
        if (dep) { lines.unshift(...depLines.map((l) => ({ ...l, pending: true }))); carry += dep; }
      }
    } else {
      bal += carry; carry = 0;
      const own = accountLedgerLines(act, m, account);
      const plans = s && s.kind === 'planned' ? (s.items || []).filter((i) => i.account === account).map((i) => ({ month: m, account, label: i.memo || '', amount: i.amount, plan: true })) : [];
      lines.push(...depLines);
      lines.push(...own, ...plans);
      bal += sum(lines.map((l) => l.amount));
    }
    if (m >= `${year}-01`) rows.push({ month: m, plan: m > cur, balance: bal, lines });
  }
  const fixed = rows.filter((r) => !r.plan).flatMap((r) => r.lines).filter((l) => !l.plan);
  const y = yearSavingByAccount({ settings, legacy, ledger }, year, fallback)[account] || { plan: 0, parts: [] };
  const counted = fixed.filter((l) => !l.exclude);
  const regular = sum(counted.filter((l) => l.reg).map((l) => l.amount));
  const irregular = sum(counted.filter((l) => !l.reg).map((l) => l.amount));
  return {
    year: Number(year), rows,
    goal: y.plan, goalParts: y.parts,
    regular, irregular, actual: regular + irregular,
    excluded: fixed.filter((l) => l.exclude),
  };
}

// 楽天証券のExcelの頃の月: 入金1・入金2（どの銀行からかは、同じ月の同じ額の移動から）と利益確定
function rakutenLegacyLines(a, month, moves) {
  const names = { aeon: 'イオン', ufj: 'UFJ' };
  const got = (moves || []).filter((x) => x.month === month && x.to === 'rakuten' && x.legacy).map((x) => ({ ...x }));
  const lines = [];
  for (const idx of ['deposit1', 'deposit2']) {
    if (!a[idx]) continue;
    const k = got.findIndex((x) => x.amount === a[idx]);
    const from = k >= 0 ? got.splice(k, 1)[0].from : null;
    lines.push({ src: 'legacy', account: 'rakuten', month, idx, from, label: from ? `${names[from] || from}から` : '入金', amount: a[idx], noMemo: true, date: a[`${idx}Date`] || '' });
  }
  if (a.profit) lines.push({ src: 'legacy', account: 'rakuten', month, idx: 'profit', label: PROFIT, amount: a.profit, noMemo: true, date: a.profitDate || '' });
  return lines;
}

// 会計月の初日と最後の日（例: 6月 → 6/15〜7/14）
export function monthDays(month, startDay = 15) {
  const p = (n) => String(n).padStart(2, '0');
  const y = Number(month.slice(0, 4));
  const m = Number(month.slice(5));
  const end = new Date(y, m, startDay - 1);
  return { from: `${month}-${p(startDay)}`, to: `${end.getFullYear()}-${p(end.getMonth() + 1)}-${p(end.getDate())}` };
}

// 楽天証券の利確・損切り（手で入れる。＋／−）の記録
export const PROFIT = '利確・損切り';
export function makeProfit({ month, amount, date }, now = new Date()) {
  return { id: newId(), date, month, account: 'rakuten', amount: Math.round(amount), category: PROFIT, type: 'income', transferId: null, memo: '', status: 'actual', source: 'manual', createdAt: isoLocal(now) };
}

function accountLedgerLines(act, month, account) {
  const names = { aeon: 'イオン', ufj: 'UFJ', rakuten: '楽天証券', salary: '給与口座' };
  const lines = act.filter((e) => e.account === account && e.month === month).map((e) => {
    const dep = e.type === 'deposit';
    const pair = e.transferId ? act.find((x) => x.transferId === e.transferId && x !== e) : null;
    const toRakuten = !dep && e.amount < 0 && !!pair && pair.account === 'rakuten';
    const auto = pair && names[pair.account] ? `${names[pair.account]}${e.amount < 0 ? 'へ' : 'から'}` : e.category || '';
    const label = dep ? (/賞与/.test(e.memo || '') ? '賞与' : '定期貯金') : account === 'rakuten' && pair ? auto + (e.memo ? `（${e.memo}）` : '') : e.memo || auto;
    return { src: 'ledger', account, id: e.id, month, date: e.date || '', label, memo: e.memo || '', amount: e.amount, dep, reg: dep, noMemo: account === 'rakuten', toRakuten, exclude: toRakuten || !!e.exclude, canExclude: !dep && !toRakuten && account !== 'rakuten' };
  });
  return [...lines.filter((l) => l.dep), ...lines.filter((l) => !l.dep)];
}
