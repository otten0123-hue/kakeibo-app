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

// =====================================================================
// 3つのセクション（生活費・給料・貯蓄）用の計算
// =====================================================================

// ---------- 生活費 ----------
// Excelの「家計簿管理（支払）」の列と同じ項目。暫定予算はタバコ・小遣い・猫・食費の合計
export const LIVING_ITEMS = [
  { key: 'budget', name: '暫定予算', cats: ['タバコ', '小遣い', '猫', '食費'], col: null, note: 'タバコ・小遣い・猫・食費' },
  { key: 'hairBody', name: '髪・整体', cats: ['髪・整体'], col: 'hairBody' },
  { key: 'water', name: '水道', cats: ['水道'], col: 'water' },
  { key: 'gasElec', name: 'ガス・電気', cats: ['ガス・電気'], col: 'gasElec' },
  { key: 'cardTF', name: 'クレカ（TF）', cats: ['クレカ（TF）'], col: 'cardTF' },
  { key: 'cardUF', name: 'クレカ（UF）', cats: ['クレカ（UF）'], col: 'cardUF' },
  { key: 'cardOKB', name: 'クレカ（OKB）', cats: ['クレカ（OKB）'], col: 'cardOKB' },
  { key: 'mortgage', name: '住宅ローン', cats: ['住宅ローン'], col: 'mortgage' },
];

// 月次サマリ（summarizeRecord / summarizeLedger の結果）→ 項目ごとの金額
export function livingItems(s) {
  const out = {};
  for (const it of LIVING_ITEMS) out[it.key] = sum(it.cats.map((c) => (s && s.byCat && s.byCat[c]) || 0));
  return out;
}

// 予定（plans.json の1か月）に入っている項目だけを返す（入っていない項目は undefined）
export function planItems(rec) {
  if (!rec) return {};
  const out = {};
  if (rec.budget && rec.budget.total != null) out.budget = rec.budget.total;
  for (const it of LIVING_ITEMS) if (it.col && rec[it.col] != null) out[it.key] = rec[it.col];
  return out;
}

// 予測: 過去の同じ月の実績（直近3年）の平均。なければ直近6か月の平均。暫定予算は設定の金額
//   history: buildMonthly の結果のうち実績（legacy / actual）で、対象月より前のもの
export function forecastMonth(history, month, settings) {
  const done = history.filter((s) => s.kind !== 'planned' && s.hasLiving && s.month < month);
  const same = done.filter((s) => s.month.slice(5) === month.slice(5)).sort((a, b) => b.month.localeCompare(a.month)).slice(0, 3);
  const recent = [...done].sort((a, b) => b.month.localeCompare(a.month)).slice(0, 6);
  const out = {};
  for (const it of LIVING_ITEMS) {
    if (it.key === 'budget') {
      const t = (settings && settings.budget && settings.budget.total) || 0;
      out.budget = { amount: t, basis: '設定の暫定予算', samples: [] };
      continue;
    }
    const src = same.length ? same : recent;
    if (!src.length) { out[it.key] = { amount: null, basis: 'データなし', samples: [] }; continue; }
    const samples = src.map((s) => ({ month: s.month, amount: livingItems(s)[it.key] }));
    out[it.key] = {
      amount: Math.round(sum(samples.map((x) => x.amount)) / samples.length),
      basis: same.length ? `過去${same.length}年の${Number(month.slice(5))}月の平均` : `直近${recent.length}か月の平均`,
      samples,
    };
  }
  return out;
}

// 先の月の「予定」と「予測」を並べる。予測が予定より多くなりそうな項目に印を付ける
export function livingOutlook({ months, plans, settings }, from, n = 12) {
  const history = months.filter((s) => s.kind !== 'planned' && s.month < from);
  const planMap = new Map(((plans && plans.months) || []).map((r) => [r.month, r]));
  const rows = [];
  for (let i = 0; i < n; i++) {
    const month = addMonths(from, i);
    const plan = planItems(planMap.get(month));
    const fc = forecastMonth(history, month, settings);
    const items = LIVING_ITEMS.map((it) => {
      const p = plan[it.key];
      const f = fc[it.key];
      const over = p != null && f.amount != null && f.amount - p >= Math.max(3000, p * 0.1);
      return { ...it, plan: p ?? null, forecast: f.amount, basis: f.basis, samples: f.samples, over, noPlan: p == null };
    });
    const planned = items.filter((x) => x.plan != null && x.forecast != null);
    rows.push({
      month,
      items,
      // 予定との差は「予定が入っている項目」だけで比べる（予定がない項目を予測で埋めると差が消えてしまうため）
      planDiff: planned.length ? sum(planned.map((x) => x.forecast - x.plan)) : null,
      plannedCount: planned.length,
      planTotal: sum(items.map((x) => x.plan ?? x.forecast ?? 0)),
      forecastTotal: sum(items.map((x) => x.forecast ?? 0)),
      overCount: items.filter((x) => x.over).length,
    });
  }
  return rows;
}

// ---------- 給料 ----------
// 年ごとの額面・手取・手取率。実績だけの合計と、予定を含めた見込みを分けて持つ
export function incomeByYear(months) {
  const map = new Map();
  for (const s of months) {
    const y = s.month.slice(0, 4);
    if (!map.has(y)) map.set(y, { year: y, gross: 0, net: 0, grossActual: 0, netActual: 0, hasNet: false, plannedMonths: 0, months: [] });
    const t = map.get(y);
    t.months.push(s);
    t.gross += s.gross || 0;
    t.net += s.net || 0;
    if (s.net != null) t.hasNet = true;
    if (s.kind === 'planned') t.plannedMonths++;
    else { t.grossActual += s.gross || 0; t.netActual += s.net || 0; }
  }
  const list = [...map.values()].sort((a, b) => a.year.localeCompare(b.year));
  let prev = null;
  for (const t of list) {
    t.rate = t.hasNet && t.gross ? t.net / t.gross : null;
    t.grossDiff = prev && prev.gross ? t.gross - prev.gross : null;
    prev = t;
  }
  return list.filter((t) => t.gross || t.net);
}

// 月ごとの手取率と、直近12か月（額面・手取がそろう実績月）の平均との差。3ポイント以上ずれたら印
export function takeHomeRates(months) {
  const rows = [];
  const past = [];
  for (const s of [...months].sort((a, b) => a.month.localeCompare(b.month))) {
    if (!s.gross || s.net == null) continue;
    const rate = s.net / s.gross;
    const base = past.slice(-12);
    const avg = base.length >= 3 ? sum(base) / base.length : null;
    const diff = avg == null ? null : rate - avg;
    rows.push({ month: s.month, kind: s.kind, gross: s.gross, net: s.net, rate, avg, diff, alert: diff != null && Math.abs(diff) >= 0.03 });
    if (s.kind !== 'planned') past.push(rate);
  }
  return rows;
}

// ---------- 貯蓄 ----------
// 年間目標に対する進み具合
//   now: 実績の資産合計（currentBalances から）/ month: 今の会計月
export function savingsProgress({ months, settings }, month, nowTotal) {
  const year = month.slice(0, 4);
  const target = annualTarget(settings, null);
  const lastPrev = months.filter((s) => s.kind !== 'planned' && s.month <= `${Number(year) - 1}-12`).pop();
  const startTotal = lastPrev ? lastPrev.total : 0;
  const elapsed = Number(month.slice(5)); // 今年に入って何か月目か（会計月）
  const increase = nowTotal - startTotal;
  const expected = target == null ? null : Math.round((target * elapsed) / 12);
  // 予定の月が残っているときだけ「予定どおりの年末」を出す
  const ys = months.filter((s) => s.month.startsWith(year));
  const yearEndPlan = ys.some((s) => s.kind === 'planned') ? ys.pop() : null;
  return {
    year, target, startTotal, increase, elapsed, expected,
    ahead: expected == null ? null : increase - expected,
    ratio: target ? increase / target : null,
    yearEndPlanTotal: yearEndPlan ? yearEndPlan.total : null,
    yearEndPlanIncrease: yearEndPlan ? yearEndPlan.total - startTotal : null,
  };
}

export function annualTarget(settings, fallback) {
  const t = settings && settings.savings && settings.savings.annualTarget;
  return t != null ? t : fallback;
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

// 毎月 monthly 円ずつ増やし、年利 returnPct% で増えた場合の n か月後
export function projectTotal(start, monthly, returnPct, n) {
  const r = (returnPct || 0) / 100 / 12;
  let v = start;
  for (let i = 0; i < n; i++) v = v * (1 + r) + monthly;
  return Math.round(v);
}

// 何歳でいくらになるか（生年月が未設定なら「何年後」）
//   paces: [{ label, monthly }]
export function projectionTable({ start, paces, returnPct, birthMonth, month }) {
  const points = [];
  if (birthMonth && /^\d{4}-\d{2}$/.test(birthMonth)) {
    const ageMonths = monthsBetween(birthMonth, month);
    const age = Math.floor(ageMonths / 12);
    const ages = [];
    for (let a = Math.ceil((age + 1) / 5) * 5; a <= 70; a += 5) ages.push(a);
    for (const a of ages) points.push({ label: `${a}歳`, months: a * 12 - ageMonths });
  } else {
    for (const y of [1, 3, 5, 10, 20, 30]) points.push({ label: `${y}年後`, months: y * 12 });
  }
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
