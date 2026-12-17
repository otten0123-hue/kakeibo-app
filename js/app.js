// 画面の制御。計算は calc.js、ドライブの読み書きは store.js / drive.js。
// 画面は Excel のセクションに合わせて「給料・生活費・貯蓄」＋設定。
// 色の決まり: 黒＝確定・プラス／赤＝マイナス・赤字／青＝見込み・予定・未記録（未確定）
import * as C from './calc.js?v=7';
import * as D from './drive.js?v=7';
import { state, load, isSetUp, saveEntries, saveSettings, importFile, importTargets } from './store.js?v=7';

const $ = (id) => document.getElementById(id);
const yen = (n) => (n == null ? '—' : C.yen(n));
const VIEWS = { income: '給料', living: '生活費', saving: '貯蓄', settings: '設定' };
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
  wallet: ['M4 7h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7z', 'M4 7V6.5A2.5 2.5 0 0 1 6.5 4H16', 'M16 13.5h.01'],
  home: ['M4 11l8-6.5 8 6.5', 'M6 9.5V20h12V9.5', 'M10 20v-5h4v5'],
  bank: ['M3.5 9L12 4.5 20.5 9', 'M5.5 10.5v6.5', 'M10 10.5v6.5', 'M14 10.5v6.5', 'M18.5 10.5v6.5', 'M3.5 20h17'],
  sliders: ['M4 7h10', 'M18 7h2', 'M16 5a2 2 0 1 0 0 4a2 2 0 1 0 0-4', 'M4 17h4', 'M12 17h8', 'M10 15a2 2 0 1 0 0 4a2 2 0 1 0 0-4'],
  alert: ['M12 3.5a8.5 8.5 0 1 0 0 17a8.5 8.5 0 1 0 0-17', 'M12 8v5', 'M12 16h.01'],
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
// 「要確認」の印
const checkChip = (text = '要確認') => h('span', { class: 'chip' }, icon('alert'), text);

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
const signCls = (n) => (n < 0 ? 'ng' : '');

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

// 表の1行
function row(cls, ...cells) {
  return h('div', { class: `tr ${cls || ''}` }, ...cells);
}
const td = (v, cls) => h('span', { class: cls || '' }, v);
const tn = (v, cls) => h('span', { class: `num ${cls || ''}` }, v);
const kv = (k, v, cls = '', vcls = '') => h('div', { class: `kv ${cls}` }, h('span', {}, k), h('span', { class: `num ${vcls}` }, v));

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
  state.settings = C.normalizeSettings(state.settings);
  show('app');
  $('banner').hidden = !state.shared;
  $('banner').textContent = state.shared ? '「家計簿アプリ」フォルダが共有されています。ドライブで共有を解除してください。' : '';
  ui.lvMonth = ui.lvMonth || thisMonth();
  ui.svMonth = ui.svMonth || thisMonth();
  ui.inYear = ui.inYear || thisMonth().slice(0, 4);
  renderAll();
  setView(ui.view);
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

// 月々の積立が設定にないときは、Excelの予定の「定期貯金」を使う
function defaultMonthly() {
  const ms = ((state.plans && state.plans.months) || []).filter((r) => r.month >= thisMonth() && r.aeon && r.aeon.deposit);
  return ms.length ? ms[0].aeon.deposit : null;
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

    // この月の貯金（給与口座 → 貯蓄口座）。記録すると貯蓄の画面にもそのまま入る
    const sm = C.summarizeLedger(state.ledger, m, s);
    const done = (sm.saving.aeon || 0) + (sm.saving.ufj || 0);
    const plan = C.monthlySaving(s, m, defaultMonthly());
    $('lv-saving').replaceChildren(done
      ? kv('貯金（給与口座から）', `済 ${C.yen(done)}`)
      : kv('貯金（給与口座から）', plan ? `未　予定 ${C.yen(plan)}` : '未', '', 'fc'));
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
    const cycle = C.billingCycle(cache.months, it.key, m);
    const offMonth = !C.isCycleMonth(cycle, m);
    const isFc = plan[it.key] == null;
    const p = offMonth ? null : isFc ? fc[it.key].amount : plan[it.key];
    // 今月は、まだ記録がない項目を空欄にする（0と「未記録」を区別するため）
    const raw = result ? result[it.key] : null;
    const r = m === cur && !raw ? null : raw;
    tp += p || 0;
    tr += r || 0;
    const diff = r != null && p != null && m < cur ? r - p : null; // 差は締まった月だけ
    const subs = [];
    if (it.key === 'budget' && summary) {
      const parts = it.cats.filter((c) => summary.byCat[c]).map((c) => `${c} ${C.yen(summary.byCat[c])}`);
      if (parts.length) subs.push(parts.join('　'));
    }
    if (cycle) subs.push(`隔月（${cycle === 'odd' ? '奇数' : '偶数'}月）`);
    // 隔月の支払いがある月なのに記録がなければ「要確認」
    const needCheck = !!cycle && !offMonth && !raw && m <= cur && (m >= start || !!result);
    let resultCell;
    if (needCheck) resultCell = h('span', { class: 'num' }, checkChip());
    else if (offMonth && !raw) resultCell = tn('なし', 'muted');
    else resultCell = tn(r == null ? '' : C.yen(r));
    rows.push(row('', h('span', {}, it.name, subs.length ? h('div', { class: 'sub' }, subs.join('　')) : null),
      withPlan ? h('span', { class: `num fc${isFc ? ' guess' : ''}`, title: isFc ? `予測（${fc[it.key].basis}）` : '予定' }, offMonth ? '' : p == null ? '—' : C.yen(p)) : null,
      resultCell,
      withPlan ? tn(signed(diff), diff > 0 ? 'ng' : '') : null));
  }
  const showResult = !!result && (m < cur || tr > 0);
  rows.push(row('sum', td('合計'),
    withPlan ? tn(C.yen(tp), 'fc') : null,
    tn(showResult ? C.yen(tr) : ''),
    withPlan ? tn(showResult && m < cur ? signed(tr - tp) : '', tr - tp > 0 ? 'ng' : '') : null));
  box.replaceChildren(...rows);
  $('lv-plan-note').replaceChildren(withPlan
    ? h('span', {}, h('span', { class: 'fc' }, '青'), '＝想定（Excelの予定。斜体は過去の実績からの予測）　黒＝結果　', h('span', { class: 'ng' }, '赤'), '＝想定より多い')
    : 'Excelからの移行分（実績のみ）');
}

function renderOutlook(cur) {
  const rows = C.livingOutlook({ months: cache.months, plans: state.plans, settings: state.settings }, cur, 12);
  $('lv-outlook').replaceChildren(
    row('th', td('月'), tn('予測'), tn('予定比')),
    ...rows.map((r) => {
      const basis = r.items.find((x) => x.key !== 'budget' && x.forecast != null);
      return h('details', { class: 'ol' },
        h('summary', { class: `tr${r.overCount ? ' warn' : ''}` },
          td(mShort(r.month) + (r.month.slice(0, 4) !== cur.slice(0, 4) ? `（${r.month.slice(0, 4)}）` : '')),
          tn(C.yen(r.forecastTotal), 'fc'), tn(r.planDiff == null ? '—' : signed(r.planDiff), r.planDiff > 0 ? 'ng' : 'fc')),
        h('div', { class: 'ol-body' },
          basis ? h('div', { class: 'sub' }, `予測: ${basis.basis}`) : null,
          h('div', { class: 'tbl c4' }, row('th', td('項目'), tn('予定'), tn('予測'), tn('差')),
            ...r.items.map((it) => row(it.over ? 'warn' : '',
              td(it.name),
              tn(it.plan == null ? '予定なし' : C.yen(it.plan), it.plan == null ? 'muted' : 'fc'),
              tn(it.forecast == null ? '—' : C.yen(it.forecast), 'fc'),
              tn(it.plan != null && it.forecast != null ? signed(it.forecast - it.plan) : '', it.over ? 'ng' : 'fc'))))));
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
  const ytd = C.incomeYearToDate(cache.months, cy);
  const upto = ytd.upto ? Number(ytd.upto.slice(5)) : 0;
  $('in-year-label').textContent = `${cy}年 年収（額面）${upto && upto < 12 ? `　${upto}月分まで` : ''}`;
  $('in-year-gross').textContent = yen(ytd.gross);
  const lines = [
    kv('うち賞与', yen(ytd.bonus)),
    kv('手取', ytd.hasNet ? yen(ytd.net) : '—'),
    kv('手取率', ytd.hasNet && ytd.gross ? pct(ytd.net / ytd.gross) : '—'),
  ];
  if (ytd.prevGross != null) {
    const d = ytd.gross - ytd.prevGross;
    lines.push(kv(`前年同期比（1〜${upto}月）`, signed(d), '', signCls(d)));
  }
  const missing = ytd.missing.map(mShort);
  if (missing.length) lines.push(kv('未記録の月', missing.join('・'), '', 'fc'));
  if (t && t.gross > ytd.gross) lines.push(kv('予定を含む見込み', yen(t.gross), '', 'fc'));
  $('in-year-sub').replaceChildren(...lines);

  // 年ごと。表とグラフを切り替える
  setMode('in', ui.inMode);
  const pick = (y) => () => { ui.inYear = y.year; renderIncome(); };
  const partial = (y) => y.year === cy && upto < 12;
  const yearCell = (y) => h('span', { class: partial(y) ? 'fc' : '' }, y.year, partial(y) ? h('div', { class: 'sub fc' }, `〜${upto}月`) : null);
  // 今年は記録済みの月だけで出す（予定の月を混ぜない）
  const view = (y) => (y.year === cy ? { gross: ytd.gross, net: ytd.net, bonus: ytd.bonus, rate: ytd.hasNet && ytd.gross ? ytd.net / ytd.gross : null, hasNet: ytd.hasNet } : y);
  const list = years.filter((y) => y.year <= cy).reverse();
  $('in-table').replaceChildren(
    row('th', td('年'), tn('額面'), tn('うち賞与'), tn('手取'), tn('手取率')),
    ...list.map((y) => {
      const v = view(y);
      return h('button', { type: 'button', class: `tr${y.year === ui.inYear ? ' sel' : ''}`, onclick: pick(y) },
        yearCell(y), tn(C.yen(v.gross)), tn((v.bonus ? C.yen(v.bonus) : '0') + (y.mixedMonths ? '※' : '')),
        tn(v.hasNet ? C.yen(v.net) : '—'), tn(v.hasNet ? pct(v.rate) : '—'));
    }));
  const max = Math.max(...list.map((y) => view(y).gross), 1);
  $('in-chart').replaceChildren(...list.map((y) => {
    const v = view(y);
    const sal = ((v.gross - v.bonus) / max) * 100;
    return h('button', { type: 'button', class: `ybar${y.year === ui.inYear ? ' sel' : ''}`, title: `${y.year}年 額面 ${yen(v.gross)}（うち賞与 ${yen(v.bonus)}）`, onclick: pick(y) },
      yearCell(y),
      h('span', { class: 'track' },
        h('span', { class: 'fill salary', style: `width:${sal.toFixed(1)}%` }),
        h('span', { class: 'fill bonus', style: `left:${sal.toFixed(1)}%;width:${((v.bonus / max) * 100).toFixed(1)}%` })),
      h('span', { class: 'num' }, C.yen(v.gross)));
  }));
  $('in-year-note').textContent = `${years.some((y) => y.mixedMonths) ? '※ 給料と賞与を分けられない月あり（その月の賞与は「うち賞与」に入っていない）。' : ''}年を押すと下の月別が切り替わる。`;

  // 選んだ年の1〜12月（未記録の月も並べる）
  const yr = ui.inYear;
  const ys = list.map((y) => y.year);
  $('in-year').textContent = `${yr}年`;
  $('in-prev').disabled = yr <= ys[ys.length - 1];
  $('in-next').disabled = yr >= ys[0];
  const rows = C.incomeMonths(cache.months, yr);
  $('in-months').replaceChildren(
    row('th', td('月'), tn('額面'), tn('うち賞与'), tn('手取'), tn('手取率')),
    ...rows.map((r) => {
      if (r.status === 'none') return row('pend', td(mShort(r.month), 'fc'), tn('未記録', 'fc'), tn(''), tn(''), tn(''));
      const c = r.status === 'planned' ? 'fc' : '';
      return row(r.status === 'planned' ? 'pend' : '',
        td(mShort(r.month) + (r.status === 'planned' ? ' 予定' : ''), c),
        tn(C.yen(r.gross), c),
        tn(r.mixed ? '合算' : r.bonus ? C.yen(r.bonus) : '', r.mixed ? 'muted' : c),
        tn(r.net == null ? '—' : C.yen(r.net), c),
        tn(pct(r.rate), r.alert ? 'ng' : c));
    }));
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
  const d = total - prevTotal;
  $('home-total-diff').replaceChildren('前月末比 ', h('span', { class: signCls(d) }, signed(d)));
  $('home-accounts').replaceChildren(
    ...s.accounts.filter((a) => a.inTotal).map((a) => kv(a.name, yen(balance[a.id] || 0))),
  );

  // 今年の目標（月々の積立の合計）
  const fb = defaultMonthly();
  const g = C.savingsProgress({ months: cache.months, settings: s }, month, total, fb);
  $('sv-goal-title').textContent = `${g.year}年の目標`;
  if (!g.target) {
    $('sv-goal').replaceChildren(h('p', { class: 'muted small' }, '設定で月々の積立を入れると表示します'));
  } else {
    const ratio = Math.max(0, Math.min(1, g.increase / g.target));
    const f = g.flows;
    const flowRows = [
      ['deposit', '積立（給与口座から）'], ['interest', '利息'], ['in', '臨時の入金'], ['out', '取り崩し'],
    ].map(([k, label]) => row('', td(label), tn(f[k] ? signed(f[k]) : '0', signCls(f[k]))));
    $('sv-goal').replaceChildren(...[
      kv('目標（月々の積立の合計）', yen(g.target)),
      h('div', { class: 'sub' }, `月々 ${yen(g.monthly)}${(s.savings.monthly || []).length ? '' : '（Excelの予定から）'}`),
      h('div', { class: 'meter', role: 'img', 'aria-label': `目標の${Math.round(ratio * 100)}%` }, h('div', { style: `width:${(ratio * 100).toFixed(1)}%` })),
      kv(`${mShort(month)}分までの目標`, yen(g.expected)),
      kv('今年の増加', signed(g.increase), '', signCls(g.increase)),
      kv('目標との差', signed(g.ahead), 'strong', signCls(g.ahead)),
      h('div', { class: 'sub list-head' }, `今年の増加の内訳（${g.year - 1}年末 ${yen(g.startTotal)} から）`),
      h('div', { class: 'tbl c2' }, ...flowRows, f.internal ? row('', td('口座間の移動', 'muted'), tn(signed(f.internal), 'muted')) : null),
      g.yearEndPlanTotal != null ? kv(`予定どおりなら${g.year}年末`, `${yen(g.yearEndPlanTotal)}（${signed(g.yearEndPlanIncrease)}）`, '', 'fc') : null,
    ].filter(Boolean)); // null を渡すと「null」と表示されるため除く
  }

  // この先いくらになるか
  const actual = cache.months.filter((x) => x.kind !== 'planned' && x.month <= month);
  const pace = C.actualPace(actual);
  // 積立どおり = 来月以降の月々の額（設定で引き上げていれば、その額）
  const nextMonthly = C.monthlySaving(s, C.addMonths(month, 1), fb);
  const paces = [{ label: '積立どおり', monthly: nextMonthly }, { label: '実績ペース', monthly: pace }];
  $('sv-proj-note').textContent = `今の合計 ${yen(total)} から。積立どおり＝月${yen(nextMonthly)}、実績ペース＝直近12か月の平均 月${yen(pace)}（取り崩しも含む）。利回りは入れていない。`;
  const tbl = C.projectionTable({ start: total, paces, birthMonth: s.savings && s.savings.birthMonth, month });
  $('sv-proj').replaceChildren(
    row('th', td(''), ...paces.map((p) => tn(p.label))),
    ...tbl.map((r) => row('', td(r.label), ...r.values.map((v) => tn(v == null ? '—' : C.yen(v), 'fc')))),
  );

  // 年末の推移（表とグラフを切り替える）
  setMode('sv', ui.svMode);
  const ye = C.yearEndTotals(cache.months).filter((y) => y.total > 0);
  const label = (y) => y.year + (y.month.endsWith('-12') ? '' : `（${mShort(y.month)}まで）`);
  $('sv-table').replaceChildren(
    row('th', td('年'), tn('年末の合計'), tn('増減')),
    ...[...ye].reverse().map((y, i, arr) => {
      const dd = arr[i + 1] ? y.total - arr[i + 1].total : null;
      return row('', td(label(y)), tn(C.yen(y.total)), tn(signed(dd), signCls(dd)));
    }));
  const max = Math.max(...ye.map((y) => y.total), 1);
  $('sv-chart').replaceChildren(...[...ye].reverse().map((y, i, arr) => {
    const before = arr[i + 1];
    const dd = before ? y.total - before.total : null;
    return h('div', { class: 'hbar', title: `${label(y)} ${yen(y.total)}` },
      h('span', { class: 'cat' }, y.year),
      h('span', { class: 'track' }, h('span', { class: 'fill', style: `width:${Math.max(1, (y.total / max) * 100).toFixed(1)}%` })),
      h('span', { class: 'num' }, C.yen(y.total)),
      h('span', { class: `num ${signCls(dd)}` }, signed(dd)));
  }));

  renderMoves();
}

// 月ごとの口座の動き。積立・利息・臨時の入金・取り崩し・口座間の移動に分けて出す
function renderMoves() {
  const m = ui.svMonth;
  const { min, max } = monthRange();
  const sm = cache.months.find((x) => x.month === m);
  const planned = !!sm && sm.kind === 'planned';
  $('sv-month').textContent = `${monthLabel(m)}分${planned ? '（予定）' : ''}`;
  $('sv-prev').disabled = m <= min;
  $('sv-next').disabled = m >= max;
  const box = $('sv-moves');
  if (!sm) {
    box.replaceChildren(h('p', { class: 'muted small' }, 'データなし'));
    return;
  }
  const src = planned ? state.plans : state.legacy;
  const rec = ((src && src.months) || []).find((r) => r.month === m);
  const lines = C.savingLines(sm);
  const c = planned ? 'fc' : '';
  const rows = [row('th', td('口座・内容'), tn('金額'))];
  for (const acc of C.savingAccountIds(state.settings)) {
    rows.push(row('grp', td(accountName(acc)), tn(`月末 ${yen(sm.balance[acc])}`, planned ? 'fc' : 'muted')));
    const ls = lines.filter((l) => l.account === acc);
    if (!ls.length) rows.push(row('', td('—', 'muted'), tn('')));
    for (const l of ls) {
      rows.push(row('', h('span', { class: c }, h('span', { class: `tag k-${l.kind}` }, C.SAVING_KINDS[l.kind]), l.memo || ''),
        tn(signed(l.amount), l.kind === 'internal' ? 'muted' : l.amount < 0 ? 'ng' : c)));
    }
  }
  rows.push(row('sum', td('合計'), tn(yen(sm.total), c)));
  const notes = rec && rec.notes && rec.notes.length
    ? h('div', { class: 'notes' }, h('div', { class: 'sub' }, 'Excelのセルのメモ'), ...rec.notes.map((n) => h('p', {}, n.text)))
    : null;
  box.replaceChildren(...[h('div', { class: 'tbl c2' }, ...rows), notes].filter(Boolean));
}

// =====================================================================
// 記録・修正
// =====================================================================
const form = { type: 'expense', editing: null };
const SALARY_CATS = ['水道', 'ガス・電気', '住宅ローン', 'クレカ（TF）', 'クレカ（UF）', 'クレカ（OKB）'];
const DEPOSIT = '__deposit'; // 「貯金」ボタン（給与口座 → イオン銀行 の移動として記録）
const INCOME_ACCOUNT = { 給与: 'salary', 賞与: 'salary', 利息: 'aeon', '返金・返済': 'aeon' };

function groupOf(name) {
  if (name === DEPOSIT) return 'saving';
  const c = state.settings.categories.find((x) => x.name === name);
  return c ? c.group : null;
}

function fillSelect(sel, options, value) {
  sel.replaceChildren(...options.map(([v, label]) => h('option', { value: v }, label)));
  if (value != null && options.some(([v]) => v === value)) sel.value = value;
}

function isDepositForm() {
  return form.type === 'transfer' && $('e-account').value === 'salary' && ['aeon', 'ufj'].includes($('e-to').value);
}

// 項目ボタン（生活費・特別支出・貯蓄・収入をまとめて並べる。押した項目で支出／収入／移動が決まる）
function renderCatButtons() {
  const cats = state.settings.categories;
  const sel = $('e-category');
  sel.replaceChildren(h('option', { value: '' }, ''), ...cats.map((c) => h('option', { value: c.name }, c.name)));
  const groups = [
    ['生活費', cats.filter((c) => c.group === 'living').map((c) => c.name)],
    ['特別支出', cats.filter((c) => c.group === 'special').map((c) => c.name)],
    ['貯蓄', [DEPOSIT]],
    ['収入', cats.filter((c) => c.group === 'income').map((c) => c.name)],
  ];
  $('e-cats').replaceChildren(...groups.map(([label, names]) => h('div', { class: 'catgroup' },
    h('div', { class: 'sub' }, label),
    h('div', { class: 'cats' }, ...names.map((n) =>
      h('button', { type: 'button', class: 'cat', 'data-cat': n, onclick: () => pickCategory(n) }, n === DEPOSIT ? '貯金' : n))))));
  markCategory();
}

function markCategory() {
  const v = form.type === 'transfer' ? (isDepositForm() ? DEPOSIT : '') : $('e-category').value;
  for (const b of $('e-cats').querySelectorAll('button.cat')) b.classList.toggle('active', b.dataset.cat === v);
}

function pickCategory(name) {
  const g = groupOf(name);
  const fresh = !form.editing && !$('e-account').dataset.touched;
  if (name === DEPOSIT) {
    setType('transfer');
    $('e-account').value = 'salary';
    if (!['aeon', 'ufj'].includes($('e-to').value)) $('e-to').value = 'aeon';
    if (!$('e-memo').value) $('e-memo').value = '定期貯金';
  } else {
    setType(g === 'income' ? 'income' : 'expense');
    $('e-category').value = name;
    if (fresh) {
      if (g === 'income') $('e-account').value = INCOME_ACCOUNT[name] || 'salary';
      else $('e-account').value = SALARY_CATS.includes(name) ? 'salary' : 'cash';
    }
  }
  markCategory();
  updateGross();
  updateRoute();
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
  if (type === 'transfer') {
    fillSelect($('e-to'), accounts, $('e-to').value || 'aeon');
    $('e-category').value = '';
  } else {
    // 支出なのに収入の項目（またはその逆）が選ばれていたら外す
    const g = groupOf($('e-category').value);
    if (g && (g === 'income') !== (type === 'income')) $('e-category').value = '';
  }
  markCategory();
  updateGross();
  updateRoute();
}

// 金額の下に、どの口座から（へ）かを出す（詳細を開かなくても分かるように）
function updateRoute() {
  const a = accountName($('e-account').value);
  $('e-route').textContent = form.type === 'transfer'
    ? `${a} → ${accountName($('e-to').value)}${isDepositForm() ? '（貯蓄に反映）' : ''}`
    : form.type === 'income' ? `入金: ${a}` : `支払い: ${a}`;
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
  $('e-more').open = false;
  renderCatButtons();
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
    else $('e-category').value = entry.category;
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
    $('e-memo').value = '';
    setType('expense');
    $('e-amount').value = '';
    $('e-date').value = today();
    $('e-gross').value = '';
  }
  markCategory();
  updateGross();
  updateRoute();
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
let draftMonthly = [];

function renderSettings() {
  const s = state.settings;
  const items = (s.budget && s.budget.items) || [];
  $('s-budget-total').value = (s.budget && s.budget.total) || 0;
  $('s-budget-cat').value = (items.find((i) => i.category === '猫') || {}).amount || 0;
  $('s-budget-food').value = (items.find((i) => i.category === '食費') || {}).amount || 0;
  $('s-tobacco-name').textContent = (s.tobacco && s.tobacco.name) || 'タバコ';
  $('s-packs').value = (s.tobacco && s.tobacco.packsPerDay) || 1;
  draftPrices = [...((s.tobacco && s.tobacco.prices) || [])];
  $('s-price-from').value = thisMonth();
  const sv = s.savings || {};
  // 月々の積立。未設定なら今の額（旧設定の年間目標÷12、またはExcelの予定）を最初の行として出す
  draftMonthly = [...(sv.monthly || [])];
  if (!draftMonthly.length) {
    const amt = C.monthlySaving(s, thisMonth(), defaultMonthly());
    if (amt != null) draftMonthly = [{ from: `${thisMonth().slice(0, 4)}-01`, amount: amt }];
  }
  $('s-monthly-from').value = C.addMonths(thisMonth(), 1);
  $('s-birth').value = sv.birthMonth || '';
  renderPrices();
  renderMonthly();
  $('s-files').textContent = `記録 ${state.ledger.length}件／Excel移行 ${state.legacy.months.length}か月／予定 ${(state.plans && state.plans.months.length) || 0}か月／アプリでの記録は${monthLabel(s.ledgerStartMonth)}分から`;
}

// 「○年○月から いくら」の一覧（タバコの値段・月々の積立で共通）
function renderFromList(id, list, key, unit, onRemove) {
  const sorted = [...list].sort((a, b) => a.from.localeCompare(b.from));
  $(id).replaceChildren(
    ...(sorted.length ? sorted.map((p) => h('li', { class: 'tr' },
      h('span', {}, `${monthLabel(p.from)}から`),
      h('span', { class: 'num' }, `${C.yen(p[key])}${unit}`),
      h('button', { type: 'button', class: 'link', onclick: () => onRemove(p) }, '削除'))) : [h('li', { class: 'muted small' }, '未設定')]),
  );
}

function renderPrices() {
  renderFromList('s-prices', draftPrices, 'price', '円', (p) => { draftPrices = draftPrices.filter((x) => x !== p); renderPrices(); });
  // 今月の内訳（タバコ・小遣いは自動）
  const month = thisMonth();
  const s = { ...state.settings, tobacco: { ...state.settings.tobacco, packsPerDay: Number($('s-packs').value) || 1, prices: draftPrices } };
  const total = Number($('s-budget-total').value) || 0;
  const sp = C.splitBudget({ total, parts: [0, 0, Number($('s-budget-cat').value) || 0, Number($('s-budget-food').value) || 0] }, month, s);
  const price = C.tobaccoPrice(s, month);
  $('s-auto-tobacco').textContent = price ? yen(sp['タバコ']) : '値段が未設定';
  $('s-auto-tobacco').classList.toggle('fc', !price);
  // 値段が未設定のあいだは、タバコと小遣いを合わせた額を出す
  $('s-auto-pocket').textContent = price ? yen(sp['小遣い']) : `${yen((sp['タバコ'] || 0) + (sp['小遣い'] || 0))}（タバコ込み）`;
  $('s-auto-pocket').classList.toggle('ng', (sp['小遣い'] || 0) < 0);
  $('s-budget-month').textContent = `${monthLabel(month)}分（${C.daysInAccountingMonth(month)}日）で計算`;
}

function renderMonthly() {
  renderFromList('s-monthly', draftMonthly, 'amount', '円／月', (p) => { draftMonthly = draftMonthly.filter((x) => x !== p); renderMonthly(); });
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
  s.budget.total = total;
  for (const i of s.budget.items) {
    if (i.category === '猫') i.amount = cat;
    if (i.category === '食費') i.amount = food;
  }
  s.tobacco.packsPerDay = Number($('s-packs').value) || 1;
  s.tobacco.prices = [...draftPrices].sort((a, b) => a.from.localeCompare(b.from));
  // 年間目標は月々の積立から出すので、古い年間目標・利回りは持たない
  s.savings = {
    monthly: [...draftMonthly].sort((a, b) => a.from.localeCompare(b.from)),
    birthMonth: $('s-birth').value || null,
  };
  $('s-save').disabled = true;
  try {
    await saveSettings(s);
    state.settings = C.normalizeSettings(state.settings);
    renderAll();
    $('s-msg').textContent = '保存しました';
  } catch (e) {
    $('s-msg').textContent = e.message;
  } finally {
    $('s-save').disabled = false;
  }
}

// 「開始月・金額」の入力から一覧に足す（同じ開始月は置き換え）
function addFromRow(fromId, valueId, list, key, errText) {
  const from = $(fromId).value;
  const v = Math.round(Number($(valueId).value));
  if (!from || !(v > 0)) {
    $('s-msg').textContent = errText;
    return null;
  }
  $(valueId).value = '';
  $('s-msg').textContent = '';
  return list.filter((p) => p.from !== from).concat({ from, [key]: v });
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
  $('e-account').addEventListener('change', () => { $('e-account').dataset.touched = '1'; markCategory(); updateRoute(); });
  $('e-to').addEventListener('change', () => { markCategory(); updateRoute(); });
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
    const next = addFromRow('s-price-from', 's-price', draftPrices, 'price', '開始月と1箱の値段を入れてください');
    if (next) { draftPrices = next; renderPrices(); }
  });
  $('s-monthly-add').addEventListener('click', () => {
    const next = addFromRow('s-monthly-from', 's-monthly-amount', draftMonthly, 'amount', '開始月と月々の額を入れてください');
    if (next) { draftMonthly = next; renderMonthly(); }
  });
  $('s-save').addEventListener('click', saveSettingsForm);
  $('setup-files').addEventListener('change', importSetup);
  $('s-reimport').addEventListener('change', reimport);

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
}

bind();
start().catch(handleError);
