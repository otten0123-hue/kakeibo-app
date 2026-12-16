// 画面の制御。計算は calc.js、ドライブの読み書きは store.js / drive.js。
// 画面は Excel のセクションに合わせて「生活費・給料・貯蓄」＋設定。
import * as C from './calc.js?v=6';
import * as D from './drive.js?v=6';
import { state, load, isSetUp, saveEntries, saveSettings, importFile, importTargets } from './store.js?v=6';

const $ = (id) => document.getElementById(id);
const yen = (n) => (n == null ? '—' : C.yen(n));
const VIEWS = { living: '生活費', income: '給料', saving: '貯蓄', settings: '設定' };
const ui = { view: 'living', lvMonth: null, inYear: null, svMonth: null, inMode: 'table', svMode: 'table' };

// 表 ⇔ グラフ の切り替え
function setMode(prefix, mode) {
  $(`${prefix}-table`).hidden = mode !== 'table';
  $(`${prefix}-chart-wrap`).hidden = mode !== 'chart';
  for (const b of $(`${prefix}-mode`).querySelectorAll('button')) b.classList.toggle('active', b.dataset.mode === mode);
}

// 要素を組み立てる（データは textContent で入れるので HTML として解釈されない）
function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style') el.style.cssText = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

// 線のアイコン（24×24、塗りなし）
const ICONS = {
  'chevron-left': ['M15 6l-6 6 6 6'],
  'chevron-right': ['M9 6l6 6-6 6'],
  plus: ['M12 5v14', 'M5 12h14'],
  refresh: ['M20 11a8 8 0 1 0-2.3 5.7', 'M20 5v6h-6'],
  x: ['M6 6l12 12', 'M18 6L6 18'],
};
function icon(name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'ico');
  svg.setAttribute('aria-hidden', 'true');
  for (const d of ICONS[name] || []) {
    const p = document.createElementNS(ns, 'path');
    p.setAttribute('d', d);
    svg.append(p);
  }
  return svg;
}

function show(screen) {
  for (const id of ['screen-login', 'screen-loading', 'screen-error', 'screen-setup', 'app']) $(id).hidden = id !== screen;
}

function accountName(id) {
  const a = ((state.settings && state.settings.accounts) || []).find((x) => x.id === id);
  return a ? a.name : id;
}

function monthLabel(m) {
  const [y, mm] = m.split('-');
  return `${y}年${Number(mm)}月`;
}
const mShort = (m) => `${Number(m.slice(5))}月`;
const pct = (r) => (r == null ? '—' : (r * 100).toFixed(1) + '%');
const signed = (n) => (n == null ? '' : n === 0 ? '±0' : (n > 0 ? '+' : '−') + C.yen(Math.abs(n)));

function today() {
  return C.todayLocal();
}
function startDay() {
  return (state.settings && state.settings.monthStartDay) || 15;
}
function thisMonth() {
  return C.accountingMonth(today(), startDay());
}
// 会計月の期間（例: 12/15〜1/14）
function periodText(month) {
  const next = C.addMonths(month, 1);
  return `${Number(month.slice(5))}/${startDay()}〜${Number(next.slice(5))}/${startDay() - 1}`;
}
function accountingMonthEnd(month) {
  return `${C.addMonths(month, 1)}-${String(startDay() - 1).padStart(2, '0')}`;
}

// 表の1行（列数は cols で指定）
function row(cls, ...cells) {
  return h('div', { class: `tr ${cls || ''}` }, ...cells);
}
const td = (v, cls) => h('span', { class: cls || '' }, v);
const tn = (v, cls) => h('span', { class: `num ${cls || ''}` }, v);

// ---------- 起動 ----------
async function start() {
  const r = D.handleRedirect();
  if (!D.loadToken()) {
    if (r && r.error) {
      const msg = {
        state_mismatch: 'ログインの確認に失敗しました。もう一度ログインしてください。',
        scope_missing: 'ドライブへのアクセスが許可されませんでした。チェックを入れて許可してください。',
        access_denied: 'ログインがキャンセルされました。',
      }[r.error] || '';
      $('login-msg').textContent = msg;
      show('screen-login');
      return;
    }
    if (D.signedInBefore()) {
      show('screen-loading');
      D.login({ silent: true });
      return;
    }
    show('screen-login');
    return;
  }
  await reload();
}

async function reload() {
  show('screen-loading');
  try {
    await load();
  } catch (e) {
    return handleError(e);
  }
  if (!isSetUp()) {
    show('screen-setup');
    return;
  }
  show('app');
  $('banner').hidden = !state.shared;
  $('banner').textContent = state.shared ? '「家計簿アプリ」フォルダが共有されています。ドライブで共有を解除してください。' : '';
  ui.lvMonth = ui.lvMonth || thisMonth();
  ui.svMonth = ui.svMonth || thisMonth();
  ui.inYear = ui.inYear || thisMonth().slice(0, 4);
  renderAll();
}

function handleError(e) {
  if (e instanceof D.AuthError) {
    if (D.signedInBefore()) {
      D.login({ silent: true });
      return;
    }
    show('screen-login');
    return;
  }
  console.error(e);
  $('error-msg').textContent = e.message;
  show('screen-error');
}

// ---------- 画面切り替え ----------
function setView(v) {
  ui.view = v;
  for (const k of Object.keys(VIEWS)) $('view-' + k).hidden = k !== v;
  for (const b of document.querySelectorAll('.tabs button')) b.classList.toggle('active', b.dataset.view === v);
  $('view-title').textContent = VIEWS[v];
  $('fab').hidden = v === 'settings';
  window.scrollTo(0, 0);
}

let cache = null; // 1回の描画で使う集計（毎回計算し直す。保存はしない）
function compute() {
  const s = state.settings;
  const months = C.buildMonthly({ legacy: state.legacy, plans: state.plans, ledger: state.ledger, settings: s });
  const ctx = { legacy: state.legacy, ledger: state.ledger, settings: s };
  const { balance } = C.currentBalances(ctx);
  cache = { months, ctx, balance, total: C.assetTotal(balance, s) };
}

function renderAll() {
  compute();
  renderLiving();
  renderIncome();
  renderSaving();
  renderSettings();
}

function monthRange() {
  const ms = cache.months.map((m) => m.month);
  const last = ms[ms.length - 1];
  return { min: ms[0], max: last > thisMonth() ? last : thisMonth() };
}

// =====================================================================
// 生活費
// =====================================================================
function renderLiving() {
  const s = state.settings;
  const m = ui.lvMonth;
  const cur = thisMonth();
  const start = s.ledgerStartMonth || '9999-12';
  const { min, max } = monthRange();
  $('lv-month').textContent = `${monthLabel(m)}分`;
  $('lv-period').textContent = periodText(m) + (m === cur ? '（今月）' : '');
  $('lv-prev').disabled = m <= min;
  $('lv-next').disabled = m >= max;

  // 確認待ち（段階3で確認画面を作る）
  $('home-inbox').hidden = !state.inboxCount;
  $('home-inbox').textContent = `確認待ち ${state.inboxCount}件`;

  // あと使えるお金（アプリで記録している月だけ）
  const showBudget = m >= start && m <= cur;
  $('lv-budget-card').hidden = !showBudget;
  if (showBudget) {
    const b = C.budgetStatus(s, state.ledger, m);
    $('lv-budget-label').textContent = m === cur ? '今月あと使えるお金' : 'この月の残り';
    $('home-budget').textContent = yen(b.remaining);
    $('home-budget').classList.toggle('ng', b.remaining < 0);
    const ratio = b.total > 0 ? Math.max(0, Math.min(1, b.remaining / b.total)) : 0;
    $('home-budget-meter').style.width = (ratio * 100).toFixed(1) + '%';
    $('home-budget-meter-wrap').setAttribute('aria-label', `残り ${Math.round(ratio * 100)}%`);
    let tail = '';
    if (m === cur) {
      const end = accountingMonthEnd(m);
      const daysLeft = Math.max(0, Math.round((new Date(end) - new Date(today())) / 86400000) + 1);
      tail = ` ／ 残り${daysLeft}日`;
    }
    $('home-budget-sub').textContent = `暫定予算 ${yen(b.total)} − 使用 ${yen(b.spent)}${tail}`;
  }

  renderLivingItems(m, cur, start);
  renderOutlook(cur);
  renderRecords(m);
}

// 想定（予定。なければ予測）と結果（実績）を項目ごとに並べる
function renderLivingItems(m, cur, start) {
  const s = state.settings;
  const planRec = ((state.plans && state.plans.months) || []).find((r) => r.month === m);
  const plan = C.planItems(planRec);
  const history = cache.months.filter((x) => x.kind !== 'planned' && x.month < m);
  const fc = C.forecastMonth(history, m, s);
  let result = null;
  let summary = null;
  if (m < start) {
    const rec = ((state.legacy && state.legacy.months) || []).find((r) => r.month === m);
    if (rec) {
      summary = C.summarizeRecord(rec, s);
      if (summary.hasLiving) result = C.livingItems(summary);
    }
  } else if (m <= cur) {
    summary = C.summarizeLedger(state.ledger, m, s);
    result = C.livingItems(summary);
  }
  const withPlan = m >= start;
  const box = $('lv-items');
  box.className = `tbl ${withPlan ? 'c4' : 'c2'}`;
  const rows = [row('th', td('項目'), withPlan ? tn('想定') : null, tn('結果'), withPlan ? tn('差') : null)];
  let tp = 0;
  let tr = 0;
  for (const it of C.LIVING_ITEMS) {
    const isFc = plan[it.key] == null;
    const p = isFc ? fc[it.key].amount : plan[it.key];
    // 今月は、まだ記録がない項目を空欄にする（0と「未記録」を区別するため）。差は記録がある項目だけ
    const raw = result ? result[it.key] : null;
    const r = m === cur && !raw ? null : raw;
    tp += p || 0;
    tr += r || 0;
    const diff = r != null && p != null && m < cur ? r - p : null; // 差は締まった月だけ（途中の月は暫定予算などが大きなマイナスに見えるため）
    let sub = null;
    if (it.key === 'budget' && summary) {
      const parts = it.cats.filter((c) => summary.byCat[c]).map((c) => `${c} ${C.yen(summary.byCat[c])}`);
      if (parts.length) sub = h('div', { class: 'sub' }, parts.join('　'));
    }
    rows.push(row('', h('span', {}, it.name, sub),
      withPlan ? h('span', { class: `num${isFc ? ' fc' : ''}`, title: isFc ? `予測（${fc[it.key].basis}）` : '予定' }, p == null ? '—' : C.yen(p)) : null,
      tn(r == null ? '' : C.yen(r)),
      withPlan ? tn(signed(diff), diff > 0 ? 'ng' : '') : null));
  }
  const showResult = !!result && (m < cur || tr > 0);
  rows.push(row('sum', td('合計'),
    withPlan ? tn(C.yen(tp)) : null,
    tn(showResult ? C.yen(tr) : ''),
    withPlan ? tn(showResult && m < cur ? signed(tr - tp) : '', tr - tp > 0 ? 'ng' : '') : null));
  box.replaceChildren(...rows);
  $('lv-plan-note').textContent = withPlan ? '想定: Excelの予定。斜体は予定がないため過去の実績から出した予測。' : 'Excelからの移行分（実績のみ）';
}

function renderOutlook(cur) {
  const rows = C.livingOutlook({ months: cache.months, plans: state.plans, settings: state.settings }, cur, 12);
  $('lv-outlook').replaceChildren(
    row('th', td('月'), tn('予測'), tn('予定比')),
    ...rows.map((r) => {
      const basis = r.items.find((x) => x.key !== 'budget' && x.forecast != null);
      const det = h('details', { class: 'ol' },
        h('summary', { class: `tr${r.overCount ? ' warn' : ''}` },
          td(mShort(r.month) + (r.month.slice(0, 4) !== cur.slice(0, 4) ? `（${r.month.slice(0, 4)}）` : '')),
          tn(C.yen(r.forecastTotal)), tn(r.planDiff == null ? '—' : signed(r.planDiff), r.planDiff > 0 ? 'ng' : '')),
        h('div', { class: 'ol-body' },
          basis ? h('div', { class: 'sub' }, `予測: ${basis.basis}`) : null,
          h('div', { class: 'tbl c4' }, row('th', td('項目'), tn('予定'), tn('予測'), tn('差')),
          ...r.items.map((it) => row(it.over ? 'warn' : '',
            td(it.name),
            tn(it.plan == null ? '予定なし' : C.yen(it.plan), it.plan == null ? 'muted' : ''),
            tn(it.forecast == null ? '—' : C.yen(it.forecast)),
            tn(it.plan != null && it.forecast != null ? signed(it.forecast - it.plan) : '', it.over ? 'ng' : ''))))));
      return det;
    }));
}

function renderRecords(m) {
  const isPairIn = (e) => e.transferId && e.amount > 0 && state.ledger.some((x) => x.transferId === e.transferId && x !== e);
  const list = state.ledger.filter((e) => e.month === m && !isPairIn(e))
    .sort((a, b) => (b.date + b.createdAt).localeCompare(a.date + a.createdAt));
  $('lv-records-title').textContent = `記録（${list.length}件）`;
  const ul = $('list');
  if (!list.length) {
    ul.replaceChildren(h('li', { class: 'empty muted' }, m < (state.settings.ledgerStartMonth || '') ? 'Excelからの移行分のため明細なし' : 'なし'));
    return;
  }
  ul.replaceChildren(...list.map((e) => {
    let title = e.memo ? `${e.category}　${e.memo}` : e.category;
    let sub = accountName(e.account);
    if (e.type === 'transfer') {
      const pair = state.ledger.find((x) => x.transferId === e.transferId && x !== e);
      title = e.memo || '口座の移動';
      sub = `${accountName(e.account)} → ${accountName(pair && pair.account)}`;
    }
    return h('li', { tabindex: '0', onclick: () => openEntry(e), onkeydown: (ev) => { if (ev.key === 'Enter') openEntry(e); } },
      h('div', { class: 'date' }, `${Number(e.date.slice(5, 7))}/${Number(e.date.slice(8))}`),
      h('div', { class: 'main' }, h('div', {}, title), h('div', { class: 'sub' }, sub)),
      h('div', { class: `num ${e.type === 'expense' ? 'ng' : e.type === 'transfer' ? 'muted' : ''}` }, e.type === 'transfer' ? C.yen(Math.abs(e.amount)) : (e.amount > 0 ? '+' : '−') + C.yen(Math.abs(e.amount))));
  }));
}

// =====================================================================
// 給料
// =====================================================================
function renderIncome() {
  const years = C.incomeByYear(cache.months);
  const cy = thisMonth().slice(0, 4);
  const t = years.find((y) => y.year === cy);
  const prev = years.find((y) => y.year === String(Number(cy) - 1));
  if (t) {
    // 予定の月のうち額面が入っていない月 = まだ給料が記録されていない月（年収が少なく出る）
    const missing = t.months.filter((s) => s.kind === 'planned' && !s.gross).map((s) => mShort(s.month));
    const plannedGross = t.gross - t.grossActual;
    $('in-year-label').textContent = `${cy}年 年収（額面）${missing.length ? '' : t.plannedMonths ? ' 見込み' : ''}`;
    $('in-year-gross').textContent = yen(t.gross);
    const kv = [
      ['手取', yen(t.net)],
      ['手取率', pct(t.rate)],
      prev ? ['前年比', signed(t.gross - prev.gross)] : null,
      plannedGross ? ['うち予定', yen(plannedGross)] : null,
      missing.length ? ['給料が未記録の月', missing.join('・')] : null,
    ].filter(Boolean);
    $('in-year-sub').replaceChildren(...kv.map(([k, v]) => h('div', { class: 'kv' }, h('span', {}, k), h('span', { class: 'num' }, v))));
  }

  // 年ごとの額面・手取。表とグラフを切り替える
  setMode('in', ui.inMode);
  const pick = (y) => () => { ui.inYear = y.year; renderIncome(); };
  $('in-table').replaceChildren(
    row('th', td('年'), tn('額面'), tn('手取'), tn('手取率'), tn('前年比')),
    ...[...years].reverse().map((y) => h('button', { type: 'button', class: `tr${y.year === ui.inYear ? ' sel' : ''}`, onclick: pick(y) },
      h('span', {}, y.year, y.plannedMonths ? h('div', { class: 'sub' }, '予定含む') : null), tn(C.yen(y.gross)), tn(y.hasNet ? C.yen(y.net) : '—'), tn(pct(y.rate)),
      tn(signed(y.grossDiff), y.grossDiff < 0 ? 'ng' : 'muted'))));
  const max = Math.max(...years.map((y) => y.gross || y.net));
  $('in-chart').replaceChildren(...[...years].reverse().map((y) =>
    h('button', { type: 'button', class: `ybar${y.year === ui.inYear ? ' sel' : ''}`, title: `${y.year}年 額面 ${yen(y.gross)} ／ 手取 ${y.hasNet ? yen(y.net) : '—'} ／ 手取率 ${pct(y.rate)}`, onclick: () => { ui.inYear = y.year; renderIncome(); } },
      h('span', { class: 'cat' }, y.year),
      h('span', { class: 'track' },
        h('span', { class: 'fill gross', style: `width:${((y.gross / max) * 100).toFixed(1)}%` }),
        y.hasNet ? h('span', { class: 'fill net', style: `width:${((y.net / max) * 100).toFixed(1)}%` }) : null),
      h('span', { class: 'num' }, C.yen(y.gross)),
      h('span', { class: 'num muted' }, y.hasNet ? pct(y.rate) : '—'))));

  // 選んだ年の月ごと
  const yr = ui.inYear;
  const ys = years.map((y) => y.year);
  $('in-year').textContent = `${yr}年`;
  $('in-prev').disabled = yr <= ys[0];
  $('in-next').disabled = yr >= ys[ys.length - 1];
  const rates = C.takeHomeRates(cache.months).filter((r) => r.month.startsWith(yr));
  const box = $('in-months');
  const grossOnly = cache.months.filter((s) => s.month.startsWith(yr) && s.gross && s.net == null);
  if (!rates.length) {
    box.className = 'tbl c2';
    box.replaceChildren(row('th', td('月'), tn('額面')), ...grossOnly.map((s) => row('', td(mShort(s.month)), tn(C.yen(s.gross)))),
      h('p', { class: 'muted small' }, grossOnly.length ? '手取の記録がない年のため手取率なし' : '記録なし'));
    return;
  }
  box.className = 'tbl c5';
  box.replaceChildren(
    row('th', td('月'), tn('額面'), tn('手取'), tn('手取率'), tn('平均差')),
    ...rates.map((r) => row(`${r.kind === 'planned' ? 'planned' : ''}${r.alert ? ' warn' : ''}`,
      td(mShort(r.month) + (r.kind === 'planned' ? ' 予定' : '')),
      tn(C.yen(r.gross)), tn(C.yen(r.net)), tn(pct(r.rate)),
      tn(r.diff == null ? '' : `${r.diff >= 0 ? '+' : '−'}${Math.abs(r.diff * 100).toFixed(1)}`, r.alert ? 'ng' : 'muted'))));
}

// =====================================================================
// 貯蓄
// =====================================================================
function renderSaving() {
  const s = state.settings;
  const month = thisMonth();
  const { balance, total, ctx } = cache;
  const prevTotal = C.assetTotal(C.balancesAtMonthEnd(ctx, C.addMonths(month, -1)), s);
  $('home-total').textContent = yen(total);
  $('home-total-diff').textContent = `前月末比 ${signed(total - prevTotal)}`;
  $('home-accounts').replaceChildren(
    ...s.accounts.filter((a) => a.inTotal).map((a) => h('div', { class: 'kv' }, h('span', {}, a.name), h('span', { class: 'num' }, yen(balance[a.id] || 0)))),
  );

  // 今年の目標
  const target = C.annualTarget(s, defaultTarget());
  const g = C.savingsProgress({ months: cache.months, settings: { ...s, savings: { ...(s.savings || {}), annualTarget: target } } }, month, total);
  $('sv-goal-title').textContent = `${g.year}年 目標の進み具合`;
  if (!target) {
    $('sv-goal').replaceChildren(h('p', { class: 'muted small' }, '設定で年間目標を入れると表示します'));
  } else {
    const ratio = Math.max(0, Math.min(1, g.increase / target));
    $('sv-goal').replaceChildren(
      h('div', { class: 'kv' }, h('span', {}, '年間目標'), h('span', { class: 'num' }, yen(target))),
      h('div', { class: 'kv' }, h('span', {}, `今年の増加`, h('div', { class: 'sub' }, `${g.year - 1}年末 ${yen(g.startTotal)} から`)), h('span', { class: `num ${g.increase < 0 ? 'ng' : ''}` }, signed(g.increase))),
      h('div', { class: 'meter', role: 'img', 'aria-label': `目標の${Math.round(ratio * 100)}%` }, h('div', { style: `width:${(ratio * 100).toFixed(1)}%` })),
      h('div', { class: 'kv' }, h('span', {}, `${mShort(month)}分までの目標`), h('span', { class: 'num' }, yen(g.expected))),
      h('div', { class: 'kv strong' }, h('span', {}, '目標との差'), h('span', { class: `num ${g.ahead < 0 ? 'ng' : ''}` }, signed(g.ahead))),
      g.yearEndPlanTotal != null ? h('div', { class: 'kv muted' }, h('span', {}, `予定どおりの${g.year}年末`), h('span', { class: 'num' }, `${yen(g.yearEndPlanTotal)}（${signed(g.yearEndPlanIncrease)}）`)) : null,
    );
  }

  // この先いくらになるか
  const actual = cache.months.filter((x) => x.kind !== 'planned' && x.month <= month);
  const pace = C.actualPace(actual);
  const ret = (s.savings && s.savings.annualReturnPct) || 0;
  const paces = [{ label: '目標ペース', monthly: target ? Math.round(target / 12) : null }, { label: '実績ペース', monthly: pace }];
  $('sv-proj-note').textContent = `起点 ${yen(total)}／目標ペース 月${yen(paces[0].monthly)}／実績ペース（直近12か月）月${yen(pace)}／利回り 年${ret}%`;
  const tbl = C.projectionTable({ start: total, paces, returnPct: ret, birthMonth: s.savings && s.savings.birthMonth, month });
  $('sv-proj').replaceChildren(
    row('th', td(''), ...paces.map((p) => tn(p.label))),
    ...tbl.map((r) => row('', td(r.label), ...r.values.map((v) => tn(v == null ? '—' : C.yen(v))))),
  );

  // 年末の推移（表とグラフを切り替える）
  setMode('sv', ui.svMode);
  const ye = C.yearEndTotals(cache.months).filter((y) => y.total > 0);
  $('sv-table').replaceChildren(
    row('th', td('年'), tn('年末の合計'), tn('増減')),
    ...[...ye].reverse().map((y, i, arr) => {
      const d = arr[i + 1] ? y.total - arr[i + 1].total : null;
      return row('', td(y.year + (y.month.endsWith('-12') ? '' : `（${mShort(y.month)}まで）`)), tn(C.yen(y.total)), tn(signed(d), d < 0 ? 'ng' : ''));
    }));
  const max = Math.max(...ye.map((y) => y.total), 1);
  $('sv-chart').replaceChildren(...[...ye].reverse().map((y, i, arr) => {
    const before = arr[i + 1];
    return h('div', { class: 'hbar', title: `${y.year}年（${mShort(y.month)}分まで） ${yen(y.total)}${before ? ` ／ 前年比 ${signed(y.total - before.total)}` : ''}` },
      h('span', { class: 'cat' }, y.year),
      h('span', { class: 'track' }, h('span', { class: 'fill', style: `width:${Math.max(1, (y.total / max) * 100).toFixed(1)}%` })),
      h('span', { class: 'num' }, C.yen(y.total)),
      h('span', { class: 'num muted' }, before ? signed(y.total - before.total) : ''));
  }));

  renderMoves();
}

// 月ごとの口座の動き（Excelの イオン銀行・UFJ・楽天 の列）
function renderMoves() {
  const m = ui.svMonth;
  const { min, max } = monthRange();
  const sm = cache.months.find((x) => x.month === m);
  $('sv-month').textContent = `${monthLabel(m)}分${sm && sm.kind === 'planned' ? '（予定）' : ''}`;
  $('sv-prev').disabled = m <= min;
  $('sv-next').disabled = m >= max;
  const box = $('sv-moves');
  if (!sm) {
    box.replaceChildren(h('p', { class: 'muted small' }, 'データなし'));
    return;
  }
  const src = sm.kind === 'planned' ? state.plans : state.legacy;
  const rec = ((src && src.months) || []).find((r) => r.month === m);
  const rows = [row('th', td('口座・内容'), tn('金額'))];
  for (const acc of ['aeon', 'ufj', 'rakuten']) {
    rows.push(row('grp', td(accountName(acc)), tn(`月末 ${yen(sm.balance[acc])}`, 'muted')));
    const lines = [];
    if (sm.saving[acc]) lines.push(['給与口座から', sm.saving[acc]]);
    for (const it of sm.items.filter((i) => i.account === acc)) lines.push([it.memo || '（備考なし）', it.amount]);
    if (!lines.length) rows.push(row('', td('—', 'muted'), tn('')));
    for (const [k, v] of lines) rows.push(row('', td(k), tn(signed(v), v < 0 ? 'ng' : '')));
  }
  rows.push(row('sum', td('合計'), tn(yen(sm.total))));
  const notes = rec && rec.notes && rec.notes.length
    ? h('div', { class: 'notes' }, h('div', { class: 'sub' }, 'Excelのセルのメモ'), ...rec.notes.map((n) => h('p', {}, n.text)))
    : null;
  box.replaceChildren(...[h('div', { class: 'tbl c2' }, ...rows), notes].filter(Boolean));
}

// 年間目標が未設定のときは、来年の予定の「定期貯金」の合計を使う
function defaultTarget() {
  const y = String(Number(thisMonth().slice(0, 4)) + 1);
  const ms = ((state.plans && state.plans.months) || []).filter((r) => r.month.startsWith(y));
  const t = ms.reduce((a, r) => a + ((r.aeon && r.aeon.deposit) || 0), 0);
  return t || null;
}

// =====================================================================
// 記録・修正
// =====================================================================
const form = { type: 'expense', editing: null };
const SALARY_CATS = ['水道', 'ガス・電気', '住宅ローン', 'クレカ（TF）', 'クレカ（UF）', 'クレカ（OKB）'];

function categoriesFor(type) {
  const cats = state.settings.categories;
  if (type === 'income') return cats.filter((c) => c.group === 'income');
  return [...cats.filter((c) => c.group === 'living'), ...cats.filter((c) => c.group === 'special')];
}

function fillSelect(sel, options, value) {
  sel.replaceChildren(...options.map(([v, label]) => h('option', { value: v }, label)));
  if (value != null && options.some(([v]) => v === value)) sel.value = value;
}

function renderCatButtons() {
  const cats = categoriesFor(form.type);
  const sel = $('e-category');
  const keep = sel.value;
  sel.replaceChildren(h('option', { value: '' }, ''), ...cats.map((c) => h('option', { value: c.name }, c.name)));
  sel.value = cats.some((c) => c.name === keep) ? keep : '';
  const groupLabel = { living: '生活費', special: '特別支出', income: '収入' };
  const groups = [...new Set(cats.map((c) => c.group))];
  $('e-cats').replaceChildren(...groups.map((g) => h('div', { class: 'catgroup' },
    h('div', { class: 'sub' }, groupLabel[g]),
    h('div', { class: 'cats' }, ...cats.filter((c) => c.group === g).map((c) =>
      h('button', { type: 'button', class: `cat${sel.value === c.name ? ' active' : ''}`, 'data-cat': c.name, onclick: () => pickCategory(c.name) }, c.name))))));
}

function pickCategory(name) {
  $('e-category').value = name;
  for (const b of $('e-cats').querySelectorAll('button.cat')) b.classList.toggle('active', b.dataset.cat === name);
  if (form.type === 'expense' && !form.editing && !$('e-account').dataset.touched) {
    $('e-account').value = SALARY_CATS.includes(name) ? 'salary' : 'cash';
  }
  updateGross();
  $('e-error').textContent = '';
}

function setType(type) {
  form.type = type;
  for (const b of $('e-type').querySelectorAll('button')) b.classList.toggle('active', b.dataset.type === type);
  const accounts = state.settings.accounts.map((a) => [a.id, a.name]);
  const defAcc = { expense: 'cash', income: 'salary', transfer: 'salary' }[type];
  fillSelect($('e-account'), accounts, $('e-account').value || defAcc);
  if (!form.editing && !$('e-account').dataset.touched) $('e-account').value = defAcc;
  $('e-account-label').textContent = type === 'transfer' ? '出金口座' : type === 'income' ? '入金口座' : '支払い';
  $('e-to-row').hidden = type !== 'transfer';
  $('e-cat-row').hidden = type === 'transfer';
  if (type === 'transfer') fillSelect($('e-to'), accounts, $('e-to').value || 'aeon');
  else renderCatButtons();
  updateGross();
}

function updateGross() {
  $('e-gross-row').hidden = !(form.type === 'income' && ['給与', '賞与'].includes($('e-category').value));
}

function updateMonthText() {
  const d = $('e-date').value;
  if (!d) {
    $('e-month-text').textContent = '';
    return;
  }
  const auto = C.accountingMonth(d, startDay());
  const m = $('e-month').hidden ? auto : ($('e-month').value || auto);
  $('e-month-text').textContent = `${monthLabel(m)}分${m !== auto ? '（変更）' : ''}`;
}

function openEntry(entry) {
  form.editing = entry || null;
  $('e-error').textContent = '';
  $('e-account').dataset.touched = '';
  $('e-month').hidden = true;
  $('e-month-edit').hidden = false;
  $('e-delete').hidden = !entry;
  $('e-title').textContent = entry ? '記録の修正' : '記録';
  $('e-save').textContent = entry ? '保存' : '記録';
  $('e-more').open = !!entry;
  if (entry) {
    const pair = entry.transferId ? state.ledger.find((x) => x.transferId === entry.transferId && x !== entry) : null;
    const from = entry.transferId && entry.amount > 0 && pair ? pair : entry;
    $('e-account').value = '';
    $('e-category').value = entry.type === 'transfer' ? '' : entry.category;
    setType(entry.type);
    $('e-amount').value = String(Math.abs(entry.amount));
    $('e-date').value = entry.date;
    $('e-account').value = from.account;
    if (entry.type === 'transfer') $('e-to').value = (from === entry ? pair : entry)?.account || '';
    else pickCategory(entry.category);
    $('e-memo').value = entry.memo || '';
    $('e-gross').value = entry.gross != null ? String(entry.gross) : '';
    if (entry.monthOverridden) {
      $('e-month').hidden = false;
      $('e-month-edit').hidden = true;
      $('e-month').value = entry.month;
    }
  } else {
    $('e-account').value = '';
    $('e-to').value = '';
    $('e-category').value = '';
    setType('expense');
    $('e-amount').value = '';
    $('e-date').value = today();
    $('e-memo').value = '';
    $('e-gross').value = '';
  }
  updateGross();
  updateMonthText();
  $('entry-dialog').showModal();
  if (!entry) setTimeout(() => $('e-amount').focus(), 50);
}

function parseYen(s) {
  return Number(String(s).replace(/[,，¥￥\s円]/g, '').replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)));
}

async function submitEntry(ev) {
  ev.preventDefault();
  $('e-error').textContent = '';
  if (form.type !== 'transfer' && !$('e-category').value) {
    $('e-error').textContent = '項目を選んでください';
    return;
  }
  const auto = C.accountingMonth($('e-date').value || today(), startDay());
  const manualMonth = !$('e-month').hidden && $('e-month').value && $('e-month').value !== auto;
  let entries;
  try {
    entries = C.makeEntries({
      type: form.type,
      amount: parseYen($('e-amount').value),
      date: $('e-date').value,
      month: manualMonth ? $('e-month').value : undefined,
      monthOverridden: manualMonth,
      account: $('e-account').value,
      toAccount: $('e-to').value,
      category: $('e-category').value,
      memo: $('e-memo').value,
      gross: $('e-gross-row').hidden ? null : parseYen($('e-gross').value) || null,
    }, state.settings);
  } catch (e) {
    $('e-error').textContent = e.message.replace('振替先', '入金先');
    return;
  }
  const remove = [];
  if (form.editing) {
    const old = form.editing;
    const olds = old.transferId ? state.ledger.filter((x) => x.transferId === old.transferId) : [old];
    // 1件どうしなら id と作成日時を引き継ぐ
    if (olds.length === 1 && entries.length === 1) {
      entries[0].id = old.id;
      entries[0].createdAt = old.createdAt;
      entries[0].updatedAt = C.isoLocal(new Date());
      if (old.source) entries[0].source = old.source;
    }
    for (const o of olds) if (!entries.some((n) => n.id === o.id) || C.ledgerYear(o) !== C.ledgerYear(entries[0])) remove.push(o);
  }
  $('e-save').disabled = true;
  try {
    await saveEntries({ upsert: entries, remove });
    $('entry-dialog').close();
    renderAll();
  } catch (e) {
    $('e-error').textContent = e instanceof D.AuthError ? 'ログインの有効期限切れ。右上の再読み込みのあと、もう一度記録してください。' : e.message;
  } finally {
    $('e-save').disabled = false;
  }
}

async function deleteEntry() {
  const old = form.editing;
  if (!old) return;
  if (!confirm('この記録を削除しますか？')) return;
  const olds = old.transferId ? state.ledger.filter((x) => x.transferId === old.transferId) : [old];
  try {
    await saveEntries({ remove: olds });
    $('entry-dialog').close();
    renderAll();
  } catch (e) {
    $('e-error').textContent = e.message;
  }
}

// =====================================================================
// 設定
// =====================================================================
let draftPrices = [];

function renderSettings() {
  const s = state.settings;
  const items = (s.budget && s.budget.items) || [];
  $('s-budget-total').value = (s.budget && s.budget.total) || 0;
  $('s-budget-cat').value = (items.find((i) => i.category === '猫') || {}).amount || 0;
  $('s-budget-food').value = (items.find((i) => i.category === '食費') || {}).amount || 0;
  $('s-tobacco-name').textContent = (s.tobacco && s.tobacco.name) || 'タバコ';
  $('s-packs').value = (s.tobacco && s.tobacco.packsPerDay) || 1;
  draftPrices = [...((s.tobacco && s.tobacco.prices) || [])];
  renderPrices();
  $('s-price-from').value = thisMonth();
  const sv = s.savings || {};
  $('s-target').value = C.annualTarget(s, defaultTarget()) ?? '';
  $('s-birth').value = sv.birthMonth || '';
  $('s-return').value = sv.annualReturnPct || 0;
  $('s-files').textContent = `記録 ${state.ledger.length}件／Excel移行 ${state.legacy.months.length}か月／予定 ${(state.plans && state.plans.months.length) || 0}か月／アプリでの記録は${monthLabel(s.ledgerStartMonth)}分から`;
}

function renderPrices() {
  const list = [...draftPrices].sort((a, b) => a.from.localeCompare(b.from));
  const month = thisMonth();
  $('s-prices').replaceChildren(
    ...(list.length ? list.map((p) => h('li', { class: 'kv' },
      h('span', {}, `${monthLabel(p.from)}〜　${yen(p.price)}円`),
      h('button', { type: 'button', class: 'link', onclick: () => { draftPrices = draftPrices.filter((x) => x !== p); renderPrices(); } }, '削除'))) : [h('li', { class: 'muted small' }, '未設定')]),
  );
  const s = { ...state.settings, tobacco: { ...state.settings.tobacco, packsPerDay: Number($('s-packs').value) || 1, prices: draftPrices } };
  const sp = C.splitBudget({ total: Number($('s-budget-total').value), parts: [0, 0, Number($('s-budget-cat').value), Number($('s-budget-food').value)] }, month, s);
  const price = C.tobaccoPrice(s, month);
  $('s-msg').textContent = price ? `${monthLabel(month)}分: タバコ ${yen(sp['タバコ'])}（${C.daysInAccountingMonth(month)}日分）／小遣い ${yen(sp['小遣い'])}` : '';
}

async function saveSettingsForm() {
  const s = JSON.parse(JSON.stringify(state.settings));
  const total = Math.round(Number($('s-budget-total').value));
  const cat = Math.round(Number($('s-budget-cat').value));
  const food = Math.round(Number($('s-budget-food').value));
  if (!(total >= 0) || cat + food > total) {
    $('s-msg').textContent = '猫と食費の合計が、予算の合計を超えています';
    return;
  }
  const target = $('s-target').value === '' ? null : Math.round(Number($('s-target').value));
  const ret = Number($('s-return').value) || 0;
  if ((target != null && !(target >= 0)) || ret < 0 || ret > 20) {
    $('s-msg').textContent = '年間目標・利回りの数字を確認してください';
    return;
  }
  s.budget.total = total;
  for (const i of s.budget.items) {
    if (i.category === '猫') i.amount = cat;
    if (i.category === '食費') i.amount = food;
  }
  s.tobacco.packsPerDay = Number($('s-packs').value) || 1;
  s.tobacco.prices = [...draftPrices].sort((a, b) => a.from.localeCompare(b.from));
  s.savings = { ...(s.savings || {}), annualTarget: target, birthMonth: $('s-birth').value || null, annualReturnPct: ret };
  $('s-save').disabled = true;
  try {
    await saveSettings(s);
    renderAll();
    $('s-msg').textContent = '保存しました';
  } catch (e) {
    $('s-msg').textContent = e.message;
  } finally {
    $('s-save').disabled = false;
  }
}

// ---------- 移行データの取り込み ----------
async function importFiles(files, overwrite, log) {
  const allowed = overwrite ? ['legacy-monthly.json', 'plans.json'] : importTargets();
  for (const f of files) {
    try {
      if (!allowed.includes(f.name)) throw new Error('対象外のファイルです');
      const obj = JSON.parse(await f.text());
      await importFile(f.name, obj, overwrite);
      log.append(h('li', { class: 'ok' }, `${f.name} 保存済み`));
    } catch (e) {
      log.append(h('li', { class: 'error' }, `${f.name}: ${e.message}`));
    }
  }
}

async function importSetup(ev) {
  const files = [...ev.target.files];
  ev.target.value = '';
  const log = $('setup-log');
  await importFiles(files, false, log);
  const missing = importTargets().filter((n) => !state.files[n]);
  if (missing.length) {
    log.append(h('li', { class: 'muted' }, `残り: ${missing.join('、')}`));
  } else {
    log.append(h('li', { class: 'ok' }, 'そろいました。読み込み直します'));
    setTimeout(reload, 800);
  }
}

async function reimport(ev) {
  const files = [...ev.target.files];
  ev.target.value = '';
  const log = $('s-reimport-log');
  log.replaceChildren();
  await importFiles(files, true, log);
  setTimeout(reload, 800);
}

// ---------- イベント ----------
function bind() {
  for (const el of document.querySelectorAll('[data-icon]')) el.replaceChildren(icon(el.dataset.icon));
  $('btn-login').addEventListener('click', () => D.login());
  $('btn-retry').addEventListener('click', reload);
  $('btn-reload').addEventListener('click', () => (D.loadToken() ? reload() : D.login({ silent: D.signedInBefore() })));
  $('btn-logout').addEventListener('click', () => { D.logout(); show('screen-login'); });
  for (const b of document.querySelectorAll('.tabs button')) b.addEventListener('click', () => setView(b.dataset.view));
  $('fab').addEventListener('click', () => openEntry(null));
  $('home-inbox').addEventListener('click', () => alert('確認待ちの画面は段階3で作ります'));

  const step = (key, n, render) => () => { ui[key] = C.addMonths(ui[key], n); render(); };
  $('lv-prev').addEventListener('click', step('lvMonth', -1, renderLiving));
  $('lv-next').addEventListener('click', step('lvMonth', 1, renderLiving));
  $('sv-prev').addEventListener('click', step('svMonth', -1, renderMoves));
  $('sv-next').addEventListener('click', step('svMonth', 1, renderMoves));
  for (const p of ['in', 'sv']) {
    for (const b of $(`${p}-mode`).querySelectorAll('button')) b.addEventListener('click', () => { ui[`${p}Mode`] = b.dataset.mode; setMode(p, b.dataset.mode); });
  }
  $('in-prev').addEventListener('click', () => { ui.inYear = String(Number(ui.inYear) - 1); renderIncome(); });
  $('in-next').addEventListener('click', () => { ui.inYear = String(Number(ui.inYear) + 1); renderIncome(); });

  for (const b of $('e-type').querySelectorAll('button')) b.addEventListener('click', () => setType(b.dataset.type));
  $('e-account').addEventListener('change', () => { $('e-account').dataset.touched = '1'; });
  $('e-date').addEventListener('change', updateMonthText);
  $('e-month').addEventListener('change', updateMonthText);
  $('e-month-edit').addEventListener('click', () => {
    $('e-month').hidden = false;
    $('e-month-edit').hidden = true;
    $('e-month').value = C.accountingMonth($('e-date').value || today(), startDay());
    updateMonthText();
  });
  $('entry-form').addEventListener('submit', submitEntry);
  $('e-cancel').addEventListener('click', () => $('entry-dialog').close());
  $('e-delete').addEventListener('click', deleteEntry);

  for (const id of ['s-budget-total', 's-budget-cat', 's-budget-food', 's-packs']) $(id).addEventListener('input', renderPrices);
  $('s-price-add').addEventListener('click', () => {
    const from = $('s-price-from').value;
    const price = Math.round(Number($('s-price').value));
    if (!from || !(price > 0)) {
      $('s-msg').textContent = '開始月と1箱の値段を入れてください';
      return;
    }
    draftPrices = draftPrices.filter((p) => p.from !== from).concat({ from, price });
    $('s-price').value = '';
    renderPrices();
  });
  $('s-save').addEventListener('click', saveSettingsForm);
  $('setup-files').addEventListener('change', importSetup);
  $('s-reimport').addEventListener('change', reimport);

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
}

bind();
start().catch(handleError);
