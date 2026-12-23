// 画面の制御。計算は calc.js、ドライブの読み書きは store.js / drive.js。
// 画面は Excel のセクションに合わせて「給料・生活費・貯蓄」＋設定。
// 色の決まり: 黒＝確定／青＝見立て・予定・未確定・未入金／赤＝マイナス・赤字・要対応
import * as C from './calc.js?v=55';
import * as D from './drive.js?v=55';
import { state, load, isSetUp, saveEntries, saveSettings, importFile, importTargets, savePayslips, saveBills, saveLegacyItem, saveLegacyAdd } from './store.js?v=55';
import * as P from './payslip.js?v=55';
import * as XL from './xlsx.js?v=55';

const $ = (id) => document.getElementById(id);
const yen = (n) => (n == null ? '—' : C.yen(n));
const VIEWS = { income: '給料', living: '生活費', saving: '貯蓄', history: '資産の推移', bank: '銀行', acct: '口座', settings: '設定' };
const TAB_OF = { history: 'saving', bank: 'saving', acct: 'saving' };
const ui = { view: 'living', lvMonth: null, inYear: null, inView: 'year', inMode: 'chart', };
const clone = (o) => JSON.parse(JSON.stringify(o));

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
// null を除いて中身を入れ替える（null をそのまま渡すと「null」と表示されるため）
const fill = (el, ...kids) => el.replaceChildren(...kids.flat().filter((x) => x != null && x !== false));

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
  calendar: ['M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z', 'M3 10h18', 'M8 3v4', 'M16 3v4'],
  bars: ['M6 20V10', 'M12 20V4', 'M18 20v-7'],
  line: ['M3 20h18', 'M5 16l4-5 4 3 6-8'],
  receipt: ['M6 3h12v18l-3-2-3 2-3-2-3 2z', 'M9 8h6', 'M9 12h6'],
  basket: ['M4 9h16l-2 11H6z', 'M9 9l3-5 3 5'],
  download: ['M12 4v11', 'M7 10l5 5 5-5', 'M5 20h14'],
  pencil: ['M4 20h4L19 9l-4-4L4 16z', 'M13.5 6.5l4 4'],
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
function ledgerStart() {
  return (state.settings && state.settings.ledgerStartMonth) || '9999-12';
}
// 会計月の期間（例: 12/15〜1/14）
function periodText(month) {
  const next = C.addMonths(month, 1);
  return `${Number(month.slice(5))}/${startDay()}〜${Number(next.slice(5))}/${startDay() - 1}`;
}

// 表の1行
function row(cls, ...cells) {
  return h('div', { class: `tr ${cls || ''}` }, ...cells);
}
const td = (v, cls) => h('span', { class: cls || '' }, v);
const tn = (v, cls) => h('span', { class: `num ${cls || ''}` }, v);
const kv = (k, v, cls = '', vcls = '') => h('div', { class: `kv ${cls}` }, h('span', {}, k), h('span', { class: `num ${vcls}` }, v));
// 要約カードの小さな数字（ラベルと値）
const stat = (k, v, vcls = '') => h('div', { class: 'stat' }, h('div', { class: 'k' }, k), h('div', { class: `v num ${vcls}` }, v));
const stats = (list, cls = '') => h('div', { class: `stats ${cls}` }, ...list.filter(Boolean));

function parseYen(s) {
  return Number(String(s).replace(/[,，¥￥\s円]/g, '').replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)));
}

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
  ui.inYear = ui.inYear || thisMonth().slice(0, 4);
  renderAll();
  setView(ui.view);
  try {
    if (await importBills()) renderAll();
  } catch (e) {
    billLog.push([`クレカの請求額の取り込みに失敗しました: ${e.message}`, 'error']);
    renderSettings();
  }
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
  for (const b of document.querySelectorAll('.tabs button')) b.classList.toggle('active', b.dataset.view === (TAB_OF[v] || v));
  $('fab').hidden = true; // 画面案どおり、＋はカードの「追加」と記録の「記録する」に分けた
  $('fab').setAttribute('aria-label', v === 'living' ? '項目を追加' : '記録する');
  $('fab').classList.toggle('labeled', v === 'living');
  window.scrollTo(0, 0);
}

// 月々の貯金が設定にないときは、Excelの予定（なければExcelの実績）の額を使う
function planDeposit(acc, m) {
  const find = (src) => ((src && src.months) || []).find((r) => r.month === m);
  const r = find(state.plans) || find(state.legacy);
  if (r) return (r[acc] && r[acc].deposit) || 0;
  const ps = ((state.plans && state.plans.months) || []).filter((x) => x[acc] && x[acc].deposit);
  return ps.length ? ps[ps.length - 1][acc].deposit : null;
}

let cache = null; // 1回の描画で使う集計（毎回計算し直す。保存はしない）
function compute() {
  const s = state.settings;
  const months = C.buildMonthly({ legacy: state.legacy, plans: state.plans, ledger: state.ledger, settings: s, payslips: state.payslips });
  const ctx = { legacy: state.legacy, ledger: state.ledger, settings: s };
  cache = { months, ctx, sb: C.savingBalances(ctx, thisMonth(), planDeposit), moves: C.savingMoves(ctx) };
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

async function saveSettingsAndRender(s, msgEl) {
  await saveSettings(s);
  state.settings = C.normalizeSettings(state.settings);
  renderAll();
  if (msgEl) msgEl.textContent = '保存しました';
}

// =====================================================================
// 生活費
// =====================================================================
function renderLiving() {
  const m = ui.lvMonth;
  const cur = thisMonth();
  const start = ledgerStart();
  const { min, max } = monthRange();
  $('lv-month').textContent = monthLabel(m);
  $('lv-period').textContent = periodText(m);
  $('lv-prev').disabled = m <= min;
  $('lv-next').disabled = m >= max;

  // 確認待ち（段階3で確認画面を作る）
  $('home-inbox').hidden = !state.inboxCount;
  $('home-inbox').textContent = `確認待ち ${state.inboxCount}件`;

  const legacy = m < start;
  $('lv-hero').hidden = legacy;
  $('lv-table-card').hidden = legacy;
  $('lv-close').hidden = legacy;
  $('lv-legacy-card').hidden = !legacy;
  if (legacy) renderLegacyItems(m);
  else renderLivingMonth(m);
  renderHeld();
  if (legacy) $('lv-weeks-card').hidden = true;
  renderOutlook(cur);
}

// 生活費枠に出す項目: 自分で足したもの・基本の額があるもの（猫様の生活費・食費・タバコ）・見立てを自分で入れたもの。外した月は出さない
const inFrame = (x, m) => x.group !== 'fixed' && x.group !== 'cash' && !C.isHidden(state.settings, x.key, m) && (x.custom || ['month', 'routine', 'default'].includes(x.source));
const frameSub = (it, m) => {
  if (it.custom) return it.to ? '今月だけ' : '毎月';
  if (it.source === 'month') return '今月だけの額';
  if (it.source === 'routine') return '毎月の額';
  if (it.key === 'tobacco') return `${C.yen(C.tobaccoPrice(state.settings, m) || 520)}円×${C.daysInAccountingMonth(m)}日`;
  return '毎月の基本';
};
const ST_LABEL = { none: '今月なし', done: '支払い済み', fixed: '確定', alert: '要確認', plan: '見立て', empty: '未入力' };
const ST_CLS = { none: 'done', done: 'done', fixed: 'fixed', alert: 'alert', plan: 'plan', empty: 'plan' };
const dShort = (d) => (d ? `${Number(d.slice(5, 7))}/${Number(d.slice(8))}` : '—');

// アプリで記録している月: 今月の手取・出ていく額（貯金を含む）・必ず払うもの・生活費枠
// その月の生活費の中身（画面とバックアップの出力で同じ計算を使う）
function livingData(m) {
  const s = state.settings;
  const now = today();
  const history = cache.months.filter((x) => x.kind !== 'planned' && x.month < m);
  const items = C.livingPlan({ settings: s, plans: state.plans, history }, m);
  const sumL = C.summarizeLedger(state.ledger, m, s);
  const result = C.livingItems(sumL, items);
  const bills = billsOf(m);

  // 必ず払うもの（決まった6項目＋自分で足したもの）
  const fixedRows = [];
  for (const rule of C.FIXED_ITEMS) {
    const it = items.find((x) => x.key === rule.key);
    if (!it) continue;
    const billCat = it.cats.find((c) => c in bills);
    const bill = billCat ? billOfItem(it, m) : null;
    const due = bill ? bill.payDate : C.payDue(rule, m);
    const userSet = it.source === 'month' || it.source === 'routine';
    const st = C.fixedStatus({ result: result[it.key], plan: it.amount, off: it.off, hand: rule.hand, userSet, due, today: now });
    const sub = it.cycle ? `${it.cycle === 'odd' ? '奇数' : '偶数'}月だけ` : rule.key === 'gasElec' ? `${rule.rule}・${it.basis || '見立てなし'}` : rule.rule;
    fixedRows.push({ it, rule, st, due, sub, v: C.fixedView({ st, due, today: now, source: it.source }) });
  }
  for (const it of items.filter((x) => x.custom && x.group === 'fixed')) {
    const st = C.fixedStatus({ result: result[it.key], plan: it.amount, today: now });
    fixedRows.push({ it, rule: {}, st, due: null, sub: it.to ? 'この月だけ' : '毎月', v: C.fixedView({ st, due: null, today: now, source: 'month' }) });
  }

  // 生活費枠（猫様の生活費・食費・タバコ・自分で足した項目）。記録が予定を超えたら記録の額
  const frameRows = items.filter((x) => inFrame(x, m)).map((it) => {
    const r = result[it.key] || 0;
    return { it, used: r, amount: Math.max(r, it.amount || 0), recorded: r > 0 && r >= (it.amount || 0) };
  });
  // (D) 現金枠: 使ったときに都度追加した項目
  const cashRows = items.filter((x) => x.group === 'cash' && !C.isHidden(s, x.key, m)).map((it) => {
    const r = result[it.key] || 0;
    return { it, used: r, amount: Math.max(r, it.amount || 0) };
  });
  // どの項目にも入らない生活費の記録
  const known = new Set([...fixedRows, ...frameRows, ...cashRows].flatMap((x) => x.it.cats));
  const livingCats = new Set(((s.categories || []).filter((c) => c.group === 'living')).map((c) => c.name));
  const otherRec = Object.entries(sumL.byCat || {}).filter(([c, v]) => livingCats.has(c) && !known.has(c) && v > 0).reduce((t, [, v]) => t + v, 0);

  // 貯金（給料から口座へ分ける額）
  const sv = C.savingsOut({ settings: s, plans: state.plans }, m, planDeposit);
  const save = sv.reduce((t, x) => t + x.amount, 0);
  const sumB = fixedRows.reduce((t, r) => t + (r.v.amount || 0), 0);
  const sumC = frameRows.reduce((t, f) => t + f.amount, 0) + otherRec;
  const sumD = cashRows.reduce((t, f) => t + f.amount, 0);
  const outTotal = save + sumB + sumC + sumD;
  return { s, now, items, sumL, result, fixedRows, frameRows, cashRows, otherRec, sv, save, sumB, sumC, sumD, outTotal };
}

function renderLivingMonth(m) {
  const { s, now, fixedRows, frameRows, cashRows, otherRec, sv, save, sumB, sumC, sumD, outTotal } = livingData(m);
  const frameBlue = frameRows.some((f) => !f.recorded);
  const unsettled = C.unsettledTotal(fixedRows.map((r) => r.v));
  const inc = cache.months.find((x) => x.month === m);
  const net = inc && inc.net != null ? inc.net : null;
  const left = net == null ? null : net - outTotal;
  const end = periodText(m).split('〜')[1];
  liveMonth = { month: m, net, outTotal, left };
  const badge = (l) => h('span', { class: 'abcd' }, l);
  // 払った・使った: A＝確保済みの貯金、B＝支払予定でない分、C＝記入した額、D＝追加した額（追加＝払った）
  const paidDep = new Map(state.ledger.filter((e) => e.type === 'deposit' && (e.status || 'actual') === 'actual' && e.forMonth === m).map((e) => [e.account, e.amount]));
  const doneA = sv.reduce((t, x) => t + (paidDep.has(x.account) ? x.amount : 0), 0);
  const doneB = sumB - unsettled;
  const doneC = frameRows.reduce((t, f) => t + f.used, 0) + otherRec;
  const lefts = [save - doneA, unsettled, Math.max(0, sumC - doneC), 0];
  const hx = (l, name, v, done, rest, vcls = '') => h('div', { class: 'tr hx' },
    h('span', {}, h('span', { class: 'mi' }, '−'), badge(l), name), tn(C.yen(v), vcls), tn(C.yen(done), 'okc'), tn(C.yen(rest), rest ? 'ng' : 'muted'));
  const restAll = lefts.reduce((t, v) => t + v, 0);
  fill($('lv-hero'),
    h('div', { class: 'kv hk net' }, h('span', {}, '今月の手取'), h('span', { class: `num ${inc && inc.kind === 'planned' ? 'fc' : ''}` }, net == null ? '—' : C.yen(net))),
    h('div', { class: 'bar2' }),
    h('div', { class: 'tbl hxw' },
      h('div', { class: 'tr hx th' }, h('span', {}), tn('金額'), tn('払った・使った'), tn('まだ')),
      hx('A', '貯金', save, doneA, lefts[0]),
      hx('B', '必ず払うもの', sumB, doneB, lefts[1], fixedRows.some((r) => r.v.blue) ? 'fc' : ''),
      hx('C', '生活費枠', sumC, doneC, lefts[2], frameBlue ? 'fc' : ''),
      hx('D', '現金枠', sumD, sumD, 0)),
    h('div', { class: 'bar2' }),
    h('div', { class: 'kv hk last' }, h('span', {}, '最終的に残る見込み', h('span', { class: 'sub' }, '手取 − A − B − C − D')), h('span', { class: `num ${left != null && left < 0 ? 'ng' : ''}` }, left == null ? '—' : signed(left).replace('+', ''))),
    kv('まだ払っていない分（「まだ」の合計）', C.yen(restAll), 'hk', restAll ? 'ng' : ''));

  // 1枚の表（項目｜日付｜状態｜金額）。(A) 貯金 → (B) 必ず払うもの（支払日の順）→ (C) 生活費枠（PayPay）→ (D) 現金枠
  const paid = new Map(state.ledger.filter((e) => e.type === 'deposit' && (e.status || 'actual') === 'actual').map((e) => [`${e.account}|${e.forMonth}`, e]));
  const line = (name, date, st, amt, blue, open, sub = '') => h('div', open ? { class: 'tr lvr', role: 'button', tabindex: '0', onclick: open, onkeydown: (ev) => { if (ev.key === 'Enter') open(); } } : { class: 'tr lvr' },
    h('span', {}, name, sub ? h('span', { class: 'sub lsub' }, sub) : null), h('span', { class: 'num dt' }, date), h('span', {}, st), h('span', { class: `num${blue ? ' fc' : ''}` }, amt));
  const group = (l, name, add) => h('div', { class: 'tr lvg' }, h('span', {}, badge(l), name),
    add ? h('button', { type: 'button', class: 'add', onclick: add }, icon('plus'), '追加') : h('span', {}));
  const rows = [h('div', { class: 'tr th lvr' }, h('span', {}, '項目'), h('span', { class: 'num dt' }, '日付'), h('span', {}, '状態'), h('span', { class: 'num' }, '金額'))];
  rows.push(group('A', '貯金'));
  for (const x of sv) {
    const dep = paid.get(`${x.account}|${m}`);
    const tag = h('button', { type: 'button', class: `tg${dep ? ' ok' : ''}`, onclick: (ev) => { ev.stopPropagation(); toggleSecured(x, m, dep); } }, dep ? '確保済み' : '未確保');
    rows.push(line(x.account === 'aeon' ? '定期貯金（イオン）' : x.account === 'ufj' ? '積立貯金（UFJ）' : x.name, '', tag, C.yen(x.amount), false, () => openBank(x.account)));
  }
  rows.push(group('B', '必ず払うもの', () => openItem(null, m, 'fixed')));
  for (const r of fixedRows) {
    const note = [r.sub, r.due ? `支払日 ${dShort(r.due)}` : ''].filter(Boolean).join('・');
    rows.push(line(r.it.name, r.due ? dShort(r.due) : '', h('span', { class: `st ${r.v.cls}` }, r.v.label),
      r.v.amount == null ? '—' : C.yen(r.v.amount), r.v.blue, () => openItem(r.it, m, null, note ? `${note}。` : '')));
  }
  rows.push(group('C', '生活費枠（PayPay）', () => openItem(null, m, 'other')));
  const weeks = C.weekBudgets(m, (frameRows.find((f) => f.it.key === 'living') || {}).amount || 0, startDay());
  for (const f of frameRows) {
    const plan = f.it.amount || 0;
    const rest = plan - f.used;
    let sub = f.it.key === 'tobacco' ? frameSub(f.it, m) : f.it.key === 'pocket' ? '外食など' : '';
    if (f.it.key === 'living' && weeks.length) {
      const w = weeks.find((x) => x.from <= now && now <= x.to);
      sub = w ? `今週の残り ${signed(w.budget - weekUsed(m, w, f.it.cats)).replace('+', '')}（1週間 ${C.yen(weeks[0].budget)}）` : `1週間 ${C.yen(weeks[0].budget)}`;
    }
    const open = () => openItem(f.it, m, null, `${frameSub(f.it, m)}${f.used ? `・使った ${C.yen(f.used)}` : ''}。`);
    const pct = plan > 0 ? Math.min(100, Math.round((f.used / plan) * 100)) : 0;
    rows.push(h('div', { class: 'tr cr', role: 'button', tabindex: '0', onclick: open, onkeydown: (ev) => { if (ev.key === 'Enter') open(); } },
      h('div', { class: 'ct' }, h('span', {}, f.it.name, sub ? h('span', { class: 'sub lsub' }, sub) : null), h('span', { class: `num${f.recorded ? '' : ' fc'}` }, C.yen(f.amount))),
      h('div', { class: 'cb' },
        h('span', { class: `pb${rest < 0 ? ' over' : ''}` }, h('i', { style: `width:${pct}%` })),
        h('span', { class: 'sub' }, '使った ', h('b', {}, C.yen(f.used)), '・残り ', h('b', { class: rest < 0 ? 'ng' : '' }, signed(rest).replace('+', ''))),
        h('button', { type: 'button', class: 'rec', onclick: (ev) => { ev.stopPropagation(); openUse(f.it, m); } }, icon('plus'), '記入'))));
  }
  if (otherRec) rows.push(line('そのほかの記録', '', h('span', {}), C.yen(otherRec), false, null));
  rows.push(group('D', '現金枠', () => openItem(null, m, 'cash')));
  for (const f of cashRows) rows.push(line(f.it.name, '', h('span', { class: 'tg ok' }, '支払済'), C.yen(f.amount), false, () => openItem(f.it, m, null, '現金で払った分。')));
  if (!cashRows.length) rows.push(h('div', { class: 'tr lvnote' }, h('span', { class: 'sub' }, '現金で払ったときに「追加」（歯医者・病院など）。追加したものは支払済')));
  rows.push(h('div', { class: 'tr sum lvr' }, h('span', {}, '合計（A〜D）'), h('span', {}), h('span', {}), h('span', { class: 'num' }, C.yen(outTotal))));
  $('lv-table').replaceChildren(...rows);
  renderWeeks(m, weeks, frameRows.find((f) => f.it.key === 'living'));

  // 締め作業のボタンと、保留にした持ち越し
  const cl = closeOf(m);
  $('lv-close').textContent = cl ? `締め作業（済み：${C.CLOSE_CHOICES[cl.choice]} ${C.yen(cl.carry)}）` : '締め作業';
  $('lv-close').classList.toggle('done', !!cl);
}

// その週に使った額（項目のカテゴリの支出の記録）
function weekUsed(m, w, cats) {
  const set = new Set(cats);
  return state.ledger.filter((e) => e.month === m && (e.status || 'actual') === 'actual' && e.type === 'expense' && set.has(e.category) && e.date >= w.from && e.date <= w.to)
    .reduce((t, e) => t - e.amount, 0);
}

// ---------- 生活費枠の「記入」（使った額を入れる） ----------
const useForm = { item: null, month: null, account: 'paypay' };
const USE_ACCOUNTS = [['paypay', 'PayPay'], ['cash', '現金'], ['card-tf', 'クレカ']];
function openUse(it, m) {
  useForm.item = it;
  useForm.month = m;
  useForm.account = 'paypay';
  $('u-title').textContent = `${it.name}に記入`;
  $('u-amount').value = '';
  $('u-memo').value = '';
  $('u-date').value = m === thisMonth() ? today() : `${C.addMonths(m, 1)}-${String(startDay() - 1).padStart(2, '0')}`;
  $('u-error').textContent = '';
  renderUse();
  $('use-dialog').showModal();
  setTimeout(() => $('u-amount').focus(), 50);
}
function renderUse() {
  const { item: it, month: m } = useForm;
  const plan = (C.livingPlan({ settings: state.settings, plans: state.plans, history: cache.months.filter((x) => x.kind !== 'planned' && x.month < m) }, m).find((x) => x.key === it.key) || {}).amount || 0;
  const list = state.ledger.filter((e) => e.month === m && e.type === 'expense' && (e.status || 'actual') === 'actual' && it.cats.includes(e.category))
    .sort((a, b) => (a.date + (a.createdAt || '')).localeCompare(b.date + (b.createdAt || '')));
  const used = list.reduce((t, e) => t - e.amount, 0);
  const info = [kv('今月の予算', C.yen(plan)), kv('使った・残り', `${C.yen(used)}・${signed(plan - used).replace('+', '')}`, '', plan - used < 0 ? 'ng' : '')];
  if (it.key === 'living') {
    const now = today();
    const w = C.weekBudgets(m, plan, startDay()).find((x) => x.from <= now && now <= x.to);
    if (w) { const r = w.budget - weekUsed(m, w, it.cats); info.push(kv(`今週（${dShort(w.from)}〜${dShort(w.to)}）の残り`, signed(r).replace('+', ''), '', r < 0 ? 'ng' : '')); }
  }
  fill($('u-info'), info);
  fill($('u-acc'), USE_ACCOUNTS.map(([id, name]) => h('button', { type: 'button', class: `pill${useForm.account === id ? ' on' : ''}`, onclick: () => { useForm.account = id; renderUse(); } }, name)));
  fill($('u-list'), list.length ? [
    ...list.map((e) => h('div', { class: 'tr ur' },
      h('span', {}, dShort(e.date)), h('span', {}, accountName(e.account), e.memo ? h('span', { class: 'sub lsub' }, e.memo) : null), tn(C.yen(-e.amount)),
      h('button', { type: 'button', class: 'link', 'aria-label': '取り消し', onclick: async () => {
        if (!confirm(`${dShort(e.date)} ${C.yen(-e.amount)}円の記録を取り消しますか？`)) return;
        await saveEntries({ remove: [e] });
        renderAll();
        renderUse();
      } }, '×'))),
    h('div', { class: 'tr ur sum' }, h('span', {}, '合計'), h('span', {}), tn(C.yen(used)), h('span', {}))] : [h('p', { class: 'sub' }, 'まだ記録はありません')]);
}
async function saveUse(ev) {
  ev.preventDefault();
  const { item: it, month: m } = useForm;
  $('u-error').textContent = '';
  const cat = itemCategory(it);
  let entries;
  try {
    entries = C.makeEntries({ type: 'expense', amount: parseYen($('u-amount').value), date: $('u-date').value, account: useForm.account, category: cat, memo: $('u-memo').value.trim() }, state.settings);
  } catch (e) {
    $('u-error').textContent = e.message;
    return;
  }
  for (const e of entries) if (e.month !== m) { e.month = m; e.monthOverridden = true; }
  $('u-save').disabled = true;
  try {
    // 記録のカテゴリ（生活費（人＋猫）など）が生活費のカテゴリになければ足す
    if (!state.settings.categories.some((c) => c.name === cat && c.group === 'living' && !c.hidden)) {
      const s = clone(state.settings);
      ensureCategory(s, cat);
      await saveSettingsAndRender(s);
    }
    await saveEntries({ upsert: entries });
    $('u-amount').value = '';
    $('u-memo').value = '';
    renderAll();
    renderUse();
  } catch (e) {
    $('u-error').textContent = e.message;
  } finally {
    $('u-save').disabled = false;
  }
}

// 生活費（人＋猫）の週の予算（買い物の目安）。使った額は、その項目のカテゴリ（食費・猫）の記録から
function renderWeeks(m, weeks, f) {
  const card = $('lv-weeks-card');
  card.hidden = !f || !weeks.length;
  if (card.hidden) return;
  const now = today();
  const days = C.daysInAccountingMonth(m);
  $('lv-weeks-title').textContent = `${f.it.name}の週の予算`;
  $('lv-weeks-note').textContent = `${C.yen(f.amount)} ÷ ${days}日 × 7日 ＝ 1週間 ${C.yen(weeks[0].budget)}（買い物の目安）`;
  const rows = [row('th', td('週'), tn('予算'), tn('使った'), tn('残り'))];
  for (const w of weeks) {
    const started = w.from <= now;
    const cur = w.from <= now && now <= w.to;
    const used = weekUsed(m, w, f.it.cats);
    const rest = w.budget - used;
    rows.push(row(cur ? 'on' : '',
      h('span', {}, h('b', {}, `${dShort(w.from)}〜${dShort(w.to)}`), cur ? h('span', { class: 'sub wk-now' }, '今週') : w.days < 7 ? h('span', { class: 'sub' }, `${w.days}日`) : null),
      tn(C.yen(w.budget)),
      tn(started || used ? C.yen(used) : '—', started || used ? '' : 'muted'),
      tn(started || used ? signed(rest).replace('+', '') : '—', rest < 0 ? 'ng' : started || used ? '' : 'muted')));
  }
  $('lv-weeks').replaceChildren(...rows);
}

// 貯金の「未確保 ⇔ 確保済み」（確保済み＝その月の分を口座へ入れた記録）
async function toggleSecured(x, m, dep) {
  try {
    if (dep) {
      if (!confirm(`${monthLabel(m)}の${x.name}を「未確保」に戻しますか？`)) return;
      await saveEntries({ remove: [dep] });
    } else {
      await saveEntries({ upsert: [C.makeDeposit({ account: x.account, forMonth: m, amount: x.amount, date: today(), settings: state.settings })] });
    }
    renderAll();
  } catch (e) {
    alert(e.message);
  }
}

// ---------- 締め作業 ----------
let liveMonth = null; // 生活費の画面に出している月の数字（締め作業で使う）
const closeOf = (m) => ((state.settings.living || {}).closes || {})[m] || null;
const closeForm = { month: null, choice: 'hold' };

function openClose(m) {
  const cl = closeOf(m);
  closeForm.month = m;
  closeForm.choice = cl ? cl.choice : 'hold';
  $('c-title').textContent = `締め作業（${monthLabel(m)}）`;
  const lm = liveMonth && liveMonth.month === m ? liveMonth : null;
  fill($('c-sum'),
    kv('今月の手取', lm && lm.net != null ? C.yen(lm.net) : '—'),
    kv('出ていったお金', lm ? `−${C.yen(lm.outTotal)}` : '—'));
  $('c-carry').value = String(cl ? cl.carry : lm && lm.left != null ? Math.max(0, lm.left) : 0);
  $('c-error').textContent = '';
  $('c-save').textContent = `${mShort(m)}を締める`;
  $('c-undo').hidden = !cl;
  renderCloseChoices();
  $('close-dialog').showModal();
}

function renderCloseChoices() {
  fill($('c-choices'), Object.entries(C.CLOSE_CHOICES).map(([k, t]) => h('button', { type: 'button', class: `opt${closeForm.choice === k ? ' on' : ''}`, onclick: () => { closeForm.choice = k; renderCloseChoices(); } },
    h('i', {}), t, k === 'hold' ? h('span', { class: 'sub' }, 'あとで決める（額は画面に残す）') : null)));
}

// 前の締めでUFJ・イオンへ移した記録（あれば）
const closeEntries = (cl) => (cl && cl.transferId ? state.ledger.filter((e) => e.transferId === cl.transferId) : []);

async function saveClose() {
  const m = closeForm.month;
  const carry = parseYen($('c-carry').value);
  if (!(carry >= 0)) { $('c-error').textContent = '持ち越しの額を入れてください'; return; }
  const old = closeOf(m);
  const s = clone(state.settings);
  s.living = s.living || {};
  s.living.closes = s.living.closes || {};
  const rec = { carry: Math.round(carry), choice: closeForm.choice, date: today(), transferId: null };
  let add = [];
  if ((closeForm.choice === 'ufj' || closeForm.choice === 'aeon') && carry > 0) {
    add = C.makeEntries({ type: 'transfer', amount: carry, date: today(), month: m, account: 'salary', toAccount: closeForm.choice, memo: `${monthLabel(m)}の持ち越し` }, state.settings);
    rec.transferId = add[0].transferId;
  }
  s.living.closes[m] = rec;
  $('c-save').disabled = true;
  try {
    const remove = closeEntries(old);
    if (remove.length || add.length) await saveEntries({ remove, upsert: add });
    await saveSettingsAndRender(s);
    $('close-dialog').close();
  } catch (e) {
    $('c-error').textContent = e.message;
  } finally {
    $('c-save').disabled = false;
  }
}

async function undoClose() {
  const m = closeForm.month;
  if (!confirm(`${monthLabel(m)}の締めを取り消しますか？`)) return;
  const old = closeOf(m);
  const s = clone(state.settings);
  delete s.living.closes[m];
  try {
    const remove = closeEntries(old);
    if (remove.length) await saveEntries({ remove });
    await saveSettingsAndRender(s);
    $('close-dialog').close();
  } catch (e) {
    $('c-error').textContent = e.message;
  }
}

// 保留にした持ち越し（金額を忘れないように、生活費の画面に出す）
function renderHeld() {
  const list = C.heldCarries(state.settings);
  fill($('lv-hold'), list.map((x) => h('button', { type: 'button', class: 'hold', onclick: () => { ui.lvMonth = x.month; renderLiving(); openClose(x.month); } },
    h('span', {}, `保留中の持ち越し（${monthLabel(x.month)}）`), h('b', { class: 'num' }, C.yen(x.carry)))));
}

// Excelの頃の月: 項目ごとの結果だけを出す
function renderLegacyItems(m) {
  const s = state.settings;
  const history = cache.months.filter((x) => x.kind !== 'planned' && x.month < m);
  const items = C.livingPlan({ settings: s, plans: state.plans, history }, m);
  const rec = ((state.legacy && state.legacy.months) || []).find((r) => r.month === m);
  const sm = rec ? C.summarizeRecord(rec, s) : null;
  const result = sm && sm.hasLiving ? C.livingItems(sm, items) : null;
  const rows = [row('th', td('項目'), tn('結果'))];
  let tr = 0;
  for (const it of items) {
    const raw = result ? result[it.key] : null;
    if (raw == null && !it.cats.length) continue;
    tr += raw || 0;
    rows.push(row('', td(it.name), tn(raw == null ? '' : C.yen(raw))));
  }
  rows.push(row('sum', td('合計'), tn(result ? C.yen(tr) : '')));
  // Excelの貯金の列（S: 定期貯金＝イオン、AD: 積立＝UFJ）と、その他収入・支出（備考つき）をそのまま出す
  if (rec) {
    const acc = [['aeon', '定期貯金（イオン）'], ['ufj', '積立貯金（UFJ）']];
    if (acc.some(([k]) => rec[k] && rec[k].deposit != null)) {
      rows.push(row('grp', td('貯金'), td('')));
      for (const [k, name] of acc) if (rec[k] && rec[k].deposit != null) rows.push(row('', td(name), tn(C.yen(rec[k].deposit))));
    }
    const others = acc.flatMap(([k, name]) => ((rec[k] && rec[k].items) || []).map((x) => [`${x.memo || 'その他'}（${name.replace(/^.*（|）$/g, '')}）`, x.amount]));
    if (others.length) {
      rows.push(row('grp', td('その他の収入・支出'), td('')));
      for (const [name, v] of others) rows.push(row('', td(name), tn(`${v > 0 ? '+' : ''}${C.yen(v)}`, v < 0 ? 'ng' : '')));
    }
  }
  $('lv-items').replaceChildren(...rows);
}

function renderOutlook(cur) {
  const rows = C.livingOutlook({ months: cache.months, plans: state.plans, settings: state.settings }, cur, 12);
  fill($('lv-outlook'),
    row('th', td('月'), tn('見立て'), tn('過去より')),
    rows.map((r) => h('details', { class: 'ol' },
      h('summary', { class: `tr${r.overCount ? ' warn' : ''}` },
        td(mShort(r.month) + (r.month.slice(0, 4) !== cur.slice(0, 4) ? `（${r.month.slice(0, 4)}）` : '')),
        tn(C.yen(r.planTotal), 'fc'), tn(r.planDiff == null ? '—' : signed(r.planDiff), r.planDiff > 0 ? 'ng' : 'fc')),
      h('div', { class: 'ol-body' },
        h('div', { class: 'tbl c3' }, row('th', td('項目'), tn('見立て'), tn('過去の平均')),
          ...r.items.filter((it) => !it.off).map((it) => row(it.over ? 'warn' : '',
            td(it.name),
            tn(it.amount == null ? '—' : C.yen(it.amount), 'fc'),
            tn(it.forecast == null ? '' : C.yen(it.forecast), it.over ? 'ng' : 'muted'))))))));
}

// ---------- 生活費の項目（見立ての変更・項目の追加・名前の変更） ----------
const itemForm = { item: null, month: null, scope: 'once' };

function setScope(scope) {
  itemForm.scope = scope;
  for (const b of $('i-scope').querySelectorAll('button')) b.classList.toggle('active', b.dataset.scope === scope);
}

function openItem(it, month, group = null, note = '') {
  const s = state.settings;
  itemForm.item = it;
  itemForm.month = month;
  itemForm.group = group || 'other';
  const adding = !it;
  const tobacco = it && it.key === 'tobacco';
  $('i-title').textContent = adding ? (itemForm.group === 'cash' ? `現金枠に追加（${monthLabel(month)}）` : `${itemForm.group === 'fixed' ? '必ず払うもの' : '生活費枠'}に追加（${monthLabel(month)}から）`) : `${it.name}（${monthLabel(month)}）`;
  $('i-name-row').hidden = !(adding || it.renamable);
  $('i-name').value = adding ? '' : it.name;
  $('i-amount-row').hidden = tobacco;
  $('i-amount').value = adding || it.amount == null ? '' : String(it.amount);
  $('i-price-row').hidden = !tobacco;
  $('i-packs-row').hidden = !tobacco;
  $('i-scope').hidden = tobacco || (adding && itemForm.group === 'cash') || (it && it.group === 'cash');
  setScope('once');
  $('i-error').textContent = '';
  const info = note ? [note] : [];
  if (tobacco) {
    $('i-price').value = C.tobaccoPrice(s, month) || '';
    $('i-packs').value = (s.tobacco && s.tobacco.packsPerDay) || 1;
    info.push(`見立て＝1箱の値段×1日の箱数×その月の日数。${monthLabel(month)}から使う。`);
  } else if (!adding) {
    info.push(`今の見立て: ${it.basis || 'なし'}。`);
    // Excelの予定で月によって額が違う項目（住宅ローンなど）は、毎月にすると上書きされることを出す
    const vals = [];
    for (let i = 0; i < 12; i++) {
      const mm = C.addMonths(month, i);
      const rec = ((state.plans && state.plans.months) || []).find((r) => r.month === mm);
      const v = C.planItems(rec, s)[it.key];
      if (v != null) vals.push([mm, v]);
    }
    const distinct = [...new Set(vals.map(([, v]) => v))];
    if (distinct.length > 1 && !it.budget) {
      const top = Math.max(...distinct);
      info.push(`Excelの予定では月によって違う（${[...new Set(vals.filter(([, v]) => v === top).map(([mm]) => Number(mm.slice(5))))].sort((a, b) => a - b).map((n) => `${n}月`).join('・')}は${C.yen(top)}）。「毎月」にすると、その月も同じ額になる。`);
    }
    if (it.key === 'pocket') info.push('小遣いは、暫定予算の残り（合計 − タバコ・猫・食費）で出している。');
  }
  $('i-info').textContent = info.join(' ');
  renderRestore(adding, month);
  $('i-reset').hidden = adding || it.custom || !(it.source === 'month' || it.source === 'routine'); // 自分で足した項目は「外す」だけ
  $('i-reset').textContent = '元に戻す';
  const [bOnce, bRoutine] = $('i-scope').querySelectorAll('button');
  bOnce.textContent = adding ? '今月だけ追加' : 'この月だけ';
  bRoutine.textContent = adding ? '毎月追加' : 'この月から毎月';
  $('i-delete').hidden = adding || !(it.custom || (it.group !== 'fixed' && inFrame(it, month)));
  $('i-delete').textContent = it && it.custom && it.to === null && it.from < month ? 'この月から外す' : '外す';
  const handItem = !adding && C.FIXED_ITEMS.some((r) => r.key === it.key && r.hand);
  $('i-amount-label').textContent = handItem ? '請求額' : adding ? '金額' : '見立て';
  $('i-save').textContent = adding ? '追加' : '見立てを保存';
  if (handItem) $('i-save').textContent = '請求額を保存';
  // 支払いの記録（アプリで記録している月の、今月まで）
  const canPay = !adding && month >= ledgerStart() && month <= thisMonth();
  $('i-pay').hidden = !canPay;
  if (canPay) {
    $('i-shot').hidden = it.key !== 'gasElec';
    $('i-shot-info').textContent = '';
    $('i-pay-amount').value = '';
    $('i-pay-date').value = month === thisMonth() ? today() : `${C.addMonths(month, 1)}-${String(startDay() - 1).padStart(2, '0')}`;
    fillSelect($('i-pay-account'), state.settings.accounts.map((a) => [a.id, a.name]), SALARY_CATS.includes(itemCategory(it)) ? 'salary' : 'cash');
    renderItemPays();
  }
  // メールの請求額（カードの項目）: うち立替（仕事の分）を入れられる
  const bill = !adding && month >= ledgerStart() ? billOfItem(it, month) : null;
  $('i-bill').hidden = !bill;
  if (bill) {
    const sp = C.billSplit(bill);
    $('i-bill-info').textContent = `${Number(bill.payDate.slice(5, 7))}月${Number(bill.payDate.slice(8))}日払い ${C.yen(bill.amount)}円${sp.reimburse ? `（生活費 ${C.yen(sp.living)}・立替 ${C.yen(sp.reimburse)}）` : ''}`;
    $('i-bill-reimb').value = sp.reimburse ? String(sp.reimburse) : '';
  }
  $('item-dialog').showModal();
}

// その項目・その月のメールの請求額（1件）
function billOfItem(it, month) {
  return ((state.bills && state.bills.bills) || []).find((b) => b.month === month && it.cats.includes(C.BILL_CARDS[b.card].category)) || null;
}

async function saveBillReimburse() {
  const bill = billOfItem(itemForm.item, itemForm.month);
  if (!bill) return;
  $('i-error').textContent = '';
  const raw = $('i-bill-reimb').value.trim();
  const r = raw ? parseYen(raw) : 0;
  if (!Number.isInteger(r) || r < 0 || r > bill.amount) {
    $('i-error').textContent = `立替は0〜${C.yen(bill.amount)}円で入れてください`;
    return;
  }
  $('i-bill-save').disabled = true;
  try {
    const next = { ...bill, reimburse: r };
    await saveBills([next]);
    const res = C.billEntries(state.bills.bills.find((b) => b.key === bill.key), state.ledger, state.settings);
    if (res.upsert.length || res.remove.length) await saveEntries({ upsert: res.upsert, remove: res.remove });
    renderAll();
    $('item-dialog').close();
  } catch (e) {
    $('i-error').textContent = e.message;
  }
  $('i-bill-save').disabled = false;
}

// 項目の記録に使うカテゴリ（名前を変えた項目は新しい名前、猫ご飯は「猫」）
function itemCategory(it) {
  return it.cats.includes(it.name) ? it.name : it.cats[0];
}

function renderItemPays() {
  const { item: it, month } = itemForm;
  const list = state.ledger.filter((e) => e.month === month && e.type === 'expense' && it.cats.includes(e.category))
    .sort((a, b) => (b.date + b.createdAt).localeCompare(a.date + a.createdAt));
  fill($('i-pay-list'), list.map((e) => h('div', { class: 'tr recent' },
    h('span', {}, `${Number(e.date.slice(5, 7))}/${Number(e.date.slice(8))}　${accountName(e.account)}`, e.memo ? h('div', { class: 'sub' }, e.memo) : null),
    tn(signed(e.amount), 'ng'),
    h('button', { type: 'button', class: 'link', onclick: async () => {
      if (!confirm('この支払いの記録を取り消しますか？')) return;
      await saveEntries({ remove: [e] });
      renderAll();
      renderItemPays();
    } }, '取り消し'))));
}

// ガス・電気: スクショ（東邦ガスの画面）をドライブで文字にして、請求額を「支払いを記録」の欄に入れる。記録は確かめてから押す
async function readShots(files) {
  const list = [...(files || [])];
  if (!list.length) return;
  const info = $('i-shot-info');
  const btn = $('i-shot-btn');
  btn.disabled = true;
  const got = [];
  try {
    for (let i = 0; i < list.length; i++) {
      info.textContent = `読み取り中… ${i + 1}/${list.length}枚（1枚10秒ほど）`;
      const f = list[i];
      const text = await D.ocrImage(state.folders.inbox || state.folders.root, new Uint8Array(await f.arrayBuffer()), f.type || 'image/png');
      got.push(C.parseUtilityBill(text));
    }
  } catch (e) {
    info.textContent = `読み取れませんでした: ${e.message}`;
    return;
  } finally {
    btn.disabled = false;
    $('i-shot-file').value = '';
  }
  const ok = got.filter((g) => g.amount != null);
  if (!ok.length) {
    info.textContent = '金額が見つかりませんでした。下の金額に手で入れてください。';
    return;
  }
  const total = ok.reduce((a, g) => a + g.amount, 0);
  const KIND = { gas: 'ガス', elec: '電気' };
  const parts = ok.length > 1 ? ok.map((g) => `${KIND[g.kind] || ''}${C.yen(g.amount)}`).join('＋') + '＝' : '';
  $('i-pay-amount').value = String(total);
  const due = C.payDue(C.FIXED_ITEMS.find((r) => r.key === 'gasElec'), itemForm.month);
  if (due) $('i-pay-date').value = due;
  info.textContent = `読み取った請求額 ${parts}${C.yen(total)}円${got.length > ok.length ? `（${got.length - ok.length}枚は金額が見つからず）` : ''}。画面の額と同じか確かめて「支払いを記録」を押してください。`;
}

// ＋追加（生活費枠）の画面: その月に外している、最初からある項目を「戻す」ボタンで出す
function renderRestore(adding, month) {
  const box = $('i-restore');
  const lv = (state.settings.living && state.settings.living.hidden) || {};
  const defs = adding && itemForm.group !== 'fixed' ? C.livingItemDefs(state.settings, month).filter((d) => !d.custom && C.isHidden(state.settings, d.key, month)) : [];
  box.hidden = !defs.length;
  if (!defs.length) { box.replaceChildren(); return; }
  box.replaceChildren(h('div', { class: 'sub list-head' }, '外した項目を戻す'),
    ...defs.filter((d) => lv[d.key]).map((d) => h('button', { type: 'button', class: 'act', onclick: () => restoreItem(d.key, month) }, icon('plus'), `${d.name}を戻す`)));
}
async function restoreItem(key, month) {
  const s = clone(state.settings);
  const hd = s.living.hidden;
  const rest = C.unhide(hd[key], month);
  if (rest.length) hd[key] = rest; else delete hd[key];
  await saveSettingsAndRender(s);
  $('item-dialog').close();
}

async function saveItemPay() {
  const it = itemForm.item;
  $('i-error').textContent = '';
  let entries;
  try {
    entries = C.makeEntries({
      type: 'expense', amount: parseYen($('i-pay-amount').value), date: $('i-pay-date').value,
      account: $('i-pay-account').value, category: itemCategory(it), memo: '',
    }, state.settings);
  } catch (e) {
    $('i-error').textContent = e.message;
    return;
  }
  // 日付からの会計月が開いている月と違うときは、開いている月の分として記録する
  for (const e of entries) if (e.month !== itemForm.month) { e.month = itemForm.month; e.monthOverridden = true; }
  $('i-pay-save').disabled = true;
  try {
    await saveEntries({ upsert: entries });
    $('i-pay-amount').value = '';
    renderAll();
    renderItemPays();
  } catch (e) {
    $('i-error').textContent = e.message;
  } finally {
    $('i-pay-save').disabled = false;
  }
}

// カテゴリ（記録画面のボタン）を足す・隠す
function ensureCategory(s, name, group = 'living') {
  const c = s.categories.find((x) => x.name === name);
  if (c) delete c.hidden;
  else s.categories.push({ name, group });
}
function hideCategory(s, name) {
  const c = s.categories.find((x) => x.name === name);
  if (c) c.hidden = true;
}

async function saveItem(ev) {
  ev.preventDefault();
  const s = clone(state.settings);
  const lv = (s.living = s.living || {});
  lv.months = lv.months || {};
  lv.routines = lv.routines || {};
  lv.custom = lv.custom || [];
  lv.items = lv.items || {};
  const it = itemForm.item;
  const m = itemForm.month;
  const err = (t) => { $('i-error').textContent = t; };
  if (it && it.key === 'tobacco') {
    const price = Math.round(parseYen($('i-price').value));
    const packs = Number(String($('i-packs').value).replace(/[０-９．]/g, (c) => (c === '．' ? '.' : String.fromCharCode(c.charCodeAt(0) - 0xfee0))));
    if (!(price > 0) || !(packs > 0)) return err('1箱の値段と1日の箱数を入れてください');
    s.tobacco = s.tobacco || {};
    s.tobacco.prices = (s.tobacco.prices || []).filter((p) => p.from !== m).concat({ from: m, price }).sort((a, b) => a.from.localeCompare(b.from));
    s.tobacco.packsPerDay = packs;
    // 値段で計算するので、この月以降の手入力の見立ては外す
    if (lv.routines.tobacco) lv.routines.tobacco = lv.routines.tobacco.filter((p) => p.from < m);
    for (const [mm, o] of Object.entries(lv.months)) if (mm >= m) delete o.tobacco;
  } else {
    const amount = Math.round(parseYen($('i-amount').value));
    if (!(amount >= 0)) return err('見立ての金額を入れてください');
    const name = $('i-name').value.trim();
    let key = it && it.key;
    if (!it) {
      if (!name) return err('項目名を入れてください');
      if (s.categories.some((c) => c.name === name && !c.hidden && c.group !== 'living')) return err('同じ名前の項目がほかの種類にあります');
      key = 'c' + Date.now().toString(36);
      lv.custom.push({ key, name, cats: [name], from: m, to: itemForm.scope === 'once' ? m : null, ...(['fixed', 'cash'].includes(itemForm.group) ? { group: itemForm.group } : {}) });
      ensureCategory(s, name);
    } else if (it.renamable && name && name !== it.name) {
      // 名前を変える。前の名前の記録も数えるように、カテゴリは足していく
      if (it.custom) {
        const c = lv.custom.find((x) => x.key === key);
        c.cats = [...new Set([...(c.cats || [c.name]), name])];
        c.name = name;
      } else {
        const o = lv.items[key] || {};
        lv.items[key] = { name, cats: [...new Set([...(o.cats || []), name])] };
      }
      ensureCategory(s, name);
      hideCategory(s, it.name);
    }
    if (itemForm.scope === 'once') {
      lv.months[m] = { ...(lv.months[m] || {}), [key]: amount };
    } else {
      lv.routines[key] = (lv.routines[key] || []).filter((p) => p.from < m).concat({ from: m, amount });
      if (lv.months[m]) delete lv.months[m][key];
    }
  }
  try {
    await saveSettingsAndRender(s);
    $('item-dialog').close();
  } catch (e) {
    err(e.message);
  }
}

// 見立てを元（Excelの予定・過去の平均）に戻す
async function resetItem() {
  const s = clone(state.settings);
  const lv = s.living || {};
  const { item: it, month: m } = itemForm;
  if (it.source === 'month' && lv.months && lv.months[m]) delete lv.months[m][it.key];
  else if (it.source === 'routine' && lv.routines && lv.routines[it.key]) {
    const before = lv.routines[it.key].filter((p) => p.from < m);
    lv.routines[it.key] = before.length ? before.concat({ from: m, amount: null }) : [];
  }
  await saveSettingsAndRender(s);
  $('item-dialog').close();
}

// 追加した項目を外す（毎月の項目は、この月から外す）
async function deleteItem() {
  const s = clone(state.settings);
  const lv = s.living || {};
  const { item: it, month: m } = itemForm;
  if (!it.custom) {
    // 最初からある生活費枠の項目（猫様の生活費・食費・タバコなど）: 今月だけ／この月から外す
    s.living = lv;
    lv.hidden = lv.hidden || {};
    lv.hidden[it.key] = (lv.hidden[it.key] || []).concat({ from: m, to: itemForm.scope === 'once' ? m : null });
    await saveSettingsAndRender(s);
    $('item-dialog').close();
    return;
  }
  const c = (lv.custom || []).find((x) => x.key === it.key);
  if (!c) return;
  if (c.from >= m) {
    lv.custom = lv.custom.filter((x) => x !== c);
    for (const n of c.cats || [c.name]) hideCategory(s, n);
  } else {
    c.to = C.addMonths(m, -1);
  }
  await saveSettingsAndRender(s);
  $('item-dialog').close();
}

// =====================================================================
// 給料
// =====================================================================
function renderIncome() {
  renderImportCard();
  const cy = thisMonth().slice(0, 4);
  const years = C.incomeByYear(cache.months);
  const ys = years.filter((y) => y.year <= cy).map((y) => y.year).reverse();
  const yr = ui.inYear;
  const cmp = ui.inView === 'cmp';
  for (const b of $('in-view').querySelectorAll('button')) b.classList.toggle('active', (b.dataset.v === 'cmp') === cmp);
  $('in-months-card').hidden = cmp;
  $('in-cmp-card').hidden = !cmp;
  $('in-trend-card').hidden = !cmp;
  const rows = C.incomeMonths(cache.months, yr);
  if (cmp) renderIncomeCompare(rows, yr);
  else renderIncomeYear(rows, yr, cy);
  $('in-year').textContent = `${yr}年`;
  $('in-prev').disabled = !ys.length || yr <= ys[ys.length - 1];
  $('in-next').disabled = !ys.length || yr >= ys[0];
  renderIncomeMonths(rows, yr);
  renderIncomeTrend(years, cy);
}

// 円グラフ（数字だけで組み立てる SVG。ラベルは外の表に出す）
function donutSvg(parts, size, width, center) {
  const total = parts.reduce((a, p) => a + p[0], 0) || 1;
  const r = (size - width) / 2;
  const c = 2 * Math.PI * r;
  let off = 0;
  const arcs = parts.map(([v, col]) => {
    const len = (v / total) * c;
    const s = `<circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${col}" stroke-width="${width}" stroke-dasharray="${Math.max(len - 1.5, 0)} ${c}" stroke-dashoffset="${-off}" transform="rotate(-90 ${size / 2} ${size / 2})"/>`;
    off += len;
    return s;
  }).join('');
  const el = h('div', { class: 'donut' });
  el.innerHTML = `<svg viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" aria-hidden="true">${arcs}</svg>`;
  el.append(center);
  return el;
}

// 選んだ年の合計（記録済みの月だけ。予定の月は入れない）
function incomeTotals(rows) {
  const act = rows.filter((r) => r.status === 'actual');
  const t = { gross: 0, net: 0, hasNet: false, salary: 0, salaryN: 0, bonus: 0, bonusN: 0, mixed: 0, months: act.length, slips: [] };
  for (const r of act) {
    t.gross += r.gross || 0;
    if (r.net != null) { t.net += r.net; t.hasNet = true; }
    if (r.mixed) { t.mixed++; continue; }
    if (r.salary) { t.salary += r.salary; t.salaryN++; }
    if (r.bonus) { t.bonus += r.bonus; t.bonusN++; }
    t.slips.push(...r.slips);
  }
  return t;
}

const COL = { net: '#2f6b55', social: '#8a9a92', tax: '#c9cfc9', other: '#e2e6e1' };
function renderIncomeYear(rows, yr, cy) {
  const t = incomeTotals(rows);
  $('in-year-label').textContent = `${yr}年の年収（額面）`;
  const ded = t.gross - t.net;
  // 明細がそろっている年は、引かれた額を社会保険と税金に分ける
  const withSlip = rows.filter((r) => r.status === 'actual' && r.slips.length).length;
  const sd = C.slipDeductions(t.slips);
  const split = t.hasNet && withSlip === t.months && t.months > 0;
  const parts = !t.hasNet ? [] : split
    ? [['手取', t.net, 'net'], ['社会保険', sd.social, 'social'], ['税金', sd.tax, 'tax']] // 商品券など現物の分は年収の合計にだけ入れ、行には出さない
    : [['手取', t.net, 'net'], ['引かれた額', ded, 'social']];
  const shown = parts.filter((p) => p[1] > 0);
  const center = h('div', { class: 'donut-c' }, h('div', { class: 'k' }, '手取率'), h('div', { class: 'v' }, t.hasNet && t.gross ? pct(t.net / t.gross) : '—'));
  fill($('in-hero'),
    h('div', { class: 'hero-row' },
      donutSvg(shown.length ? shown.map((p) => [p[1], COL[p[2]]]) : [[1, COL.other]], 124, 22, center),
      h('div', { class: 'hero-side' },
        h('div', { class: 'big' }, yen(t.gross)),
        shown.map((p, i) => h('div', { class: `kv legend-kv${i === 0 ? ' strong-first' : ''}` },
          h('span', {}, h('i', { class: 'sw', style: `background:${COL[p[2]]}` }), p[0]), h('span', { class: 'num' }, C.yen(p[1])))))),
    stats([
      stat(`給料（${t.salaryN}回）`, C.yen(t.salary)),
      stat(`賞与（${t.bonusN}回）`, C.yen(t.bonus)),
      stat('支給済み', `${t.months}/12か月`, t.months < 12 && yr === cy ? 'fc' : ''),
    ]),
    t.mixed ? h('p', { class: 'sub' }, `給料と賞与を分けられない月が${t.mixed}か月あります（額面・手取には入っています）`) : null);
}

// 月ごと: 枠＝額面、塗り＝手取。賞与は給料の行の下に別の行
function renderIncomeMonths(rows, yr) {
  const now = thisMonth();
  const max = Math.max(1, ...rows.map((r) => Math.max(r.mixed ? r.gross || 0 : r.salary || 0, r.bonus || 0))) * 1.06;
  const bar = (g, n, kind, plan) => {
    const w = (g / max) * 100;
    const inside = w > 70;
    return h('span', { class: `mbar ${kind}${plan ? ' plan' : ''}` },
      h('span', { class: 'g', style: `width:${w.toFixed(2)}%` },
        n != null ? h('span', { class: 'n', style: `width:${Math.min(100, (n / g) * 100).toFixed(2)}%` }) : null,
        h('span', { class: 't' }, n != null ? C.yen(n) : '—')),
      h('span', { class: `gl${inside ? ' in' : ''}`, style: inside ? `right:${(100 - w + 2).toFixed(2)}%` : `left:calc(${w.toFixed(2)}% + 6px)` }, C.yen(g)));
  };
  const line = (label, cls, g, n, kind, plan, slips, alert) => {
    const kids = [
      h('span', { class: `ml${cls}` }, label),
      bar(g, n, kind, plan),
      h('span', { class: `mr num${plan ? ' fc' : ''}${alert ? ' ng' : ''}` }, n != null && g ? pct(n / g) : '—'),
    ];
    return slips.length
      ? h('button', { type: 'button', class: `mrow${kind === 'bonus' ? ' sub-row' : ''}`, onclick: () => openSlips(slips) }, ...kids)
      : h('div', { class: `mrow${kind === 'bonus' ? ' sub-row' : ''}` }, ...kids);
  };
  const out = [];
  for (const r of rows) {
    const mm = `${Number(r.month.slice(5))}月`;
    const nowCls = r.month === now ? ' now' : '';
    const plan = r.status === 'planned';
    if (r.status === 'none') {
      out.push(h('div', { class: 'mrow empty' }, h('span', { class: `ml${nowCls}` }, mm), h('span', { class: 'sub' }, 'まだ'), h('span', {})));
      continue;
    }
    if (r.mixed) {
      out.push(line(mm, nowCls, r.gross, r.net, 'salary', plan, r.slips, false));
      out.push(h('div', { class: 'mnote sub' }, '給料と賞与の合計（分けられない月）'));
      continue;
    }
    out.push(line(mm, nowCls, r.salary, r.salaryNet, 'salary', plan, r.slips.filter((x) => x.kind === 'salary'), r.alert));
    if (r.bonus) {
      const bn = r.bonusNet != null ? r.bonusNet : null;
      out.push(line('賞与', ' bonus', r.bonus, bn, 'bonus', plan, r.slips.filter((x) => x.kind === 'bonus'), false));
      if (bn == null && r.salaryNet == null && r.net != null) out.push(h('div', { class: 'mnote sub' }, `この月の手取は給料と賞与の合計で ${C.yen(r.net)}`));
    }
  }
  $('in-months').replaceChildren(...out);
}

// 比較: 選んだ年と前年を、同じ月どうしで比べる（今年でまだの月は両方から外す）
function renderIncomeCompare(rows, yr) {
  const py = String(Number(yr) - 1);
  const prev = C.incomeMonths(cache.months, py);
  const pairs = rows.map((r, i) => ({ r, p: prev[i] })).filter(({ r }) => r.status === 'actual');
  const sumK = (k, side) => pairs.reduce((a, x) => a + ((x[side] && x[side][k]) || 0), 0);
  const upto = pairs.length ? Number(pairs[pairs.length - 1].r.month.slice(5)) : 0;
  const cur = sumK('gross', 'r');
  const old = sumK('gross', 'p');
  const d = cur - old;
  $('in-year-label').textContent = upto ? `前年との比較（1〜${upto}月）` : '前年との比較';
  fill($('in-hero'),
    stats([stat(`${yr}年 額面`, C.yen(cur)), stat(`${py}年 額面`, old ? C.yen(old) : '—', 'mut')], 'c2'),
    old ? h('div', { class: 'cmp-big' }, h('span', { class: 'label' }, '前年より'), h('span', { class: `mid num ${signCls(d)}` }, signed(d), h('span', { class: 'sub' }, `（${d >= 0 ? '+' : '−'}${Math.abs((d / old) * 100).toFixed(1)}%）`))) : h('p', { class: 'sub' }, `${py}年の記録がありません`),
    old ? h('p', { class: 'sub' }, `手取 ${signed(sumK('net', 'r') - sumK('net', 'p'))}／賞与 ${signed(sumK('bonus', 'r') - sumK('bonus', 'p'))}`) : null);

  fill($('in-cmp-legend'), h('span', {}, h('i', { class: 'sw', style: 'background:#2f6b55' }), yr), h('span', {}, h('i', { class: 'sw', style: 'background:#c9cfc9' }), py));
  // 縦棒（月ごとに前年＝灰、今年＝緑）
  const max = Math.max(1, ...rows.map((r) => r.gross || 0), ...prev.map((p) => p.gross || 0));
  const W = 330, H = 120, step = W / 12, bw = Math.min(11, step / 2 - 2);
  let svg = '';
  rows.forEach((r, i) => {
    const x = i * step + step / 2;
    const ph = ((prev[i].gross || 0) / max) * H;
    const ch = r.status === 'actual' ? ((r.gross || 0) / max) * H : 0;
    svg += `<rect x="${(x - bw - 1).toFixed(1)}" y="${(H - ph).toFixed(1)}" width="${bw}" height="${ph.toFixed(1)}" rx="2" fill="#c9cfc9"/>`;
    svg += `<rect x="${(x + 1).toFixed(1)}" y="${(H - ch).toFixed(1)}" width="${bw}" height="${ch.toFixed(1)}" rx="2" fill="#2f6b55"/>`;
    svg += `<text x="${x.toFixed(1)}" y="${H + 13}" font-size="10" text-anchor="middle" fill="#6a716c">${i + 1}</text>`;
  });
  $('in-cmp-chart').innerHTML = `<svg viewBox="0 0 ${W} ${H + 18}" width="100%" aria-hidden="true">${svg}</svg>`;
  $('in-cmp-table').replaceChildren(
    row('th', td('月'), tn(`${yr}年`), tn(`${py}年`), tn('差')),
    ...rows.map((r, i) => {
      const p = prev[i];
      const has = r.status === 'actual';
      const dd = has && p.gross ? r.gross - p.gross : null;
      const slips = [...r.slips, ...p.slips];
      const cells = [td(`${i + 1}月`), tn(has ? C.yen(r.gross) : 'まだ', has ? '' : 'sub'), tn(p.gross ? C.yen(p.gross) : '—', 'muted'), tn(dd == null ? '' : signed(dd), signCls(dd))];
      return slips.length ? h('button', { type: 'button', class: 'tr', onclick: () => openSlips(slips) }, ...cells) : row('', ...cells);
    }));
}

// 年収の推移（比較画面の下）。グラフと表を切り替える。押すとその年を見る
function renderIncomeTrend(years, cy) {
  setMode('in', ui.inMode);
  const list = years.filter((y) => y.year <= cy).reverse();
  const ytd = C.incomeYearToDate(cache.months, cy);
  const upto = ytd.upto ? Number(ytd.upto.slice(5)) : 0;
  const pick = (y) => () => { ui.inYear = y.year; renderIncome(); };
  const partial = (y) => y.year === cy && upto < 12;
  const yearCell = (y) => h('span', { class: partial(y) ? 'fc' : '' }, y.year, partial(y) ? h('div', { class: 'sub fc' }, `〜${upto}月`) : null);
  const view = (y) => (y.year === cy ? { gross: ytd.gross, net: ytd.net, bonus: ytd.bonus, rate: ytd.hasNet && ytd.gross ? ytd.net / ytd.gross : null, hasNet: ytd.hasNet } : y);
  $('in-table').replaceChildren(
    row('th', td('年'), tn('額面'), tn('うち賞与'), tn('手取'), tn('手取率')),
    ...list.map((y) => {
      const v = view(y);
      return h('button', { type: 'button', class: `tr${y.year === ui.inYear ? ' sel' : ''}`, onclick: pick(y) },
        yearCell(y), tn(C.yen(v.gross)), tn(v.bonus ? C.yen(v.bonus) : '0'),
        tn(v.hasNet ? C.yen(v.net) : '—'), tn(v.hasNet ? pct(v.rate) : '—'));
    }));
  const max = Math.max(...list.map((y) => view(y).gross), 1);
  $('in-chart').replaceChildren(...list.map((y) => {
    const v = view(y);
    const sal = ((v.gross - v.bonus) / max) * 100;
    return h('button', { type: 'button', class: `ybar${y.year === ui.inYear ? ' sel' : ''}`, onclick: pick(y) },
      yearCell(y),
      h('span', { class: 'track' },
        h('span', { class: 'fill salary', style: `width:${sal.toFixed(1)}%` }),
        h('span', { class: 'fill bonus', style: `left:${sal.toFixed(1)}%;width:${((v.bonus / max) * 100).toFixed(1)}%` })),
      h('span', { class: 'num' }, C.yen(v.gross)));
  }));
}

// =====================================================================
// 貯蓄
// =====================================================================
// 口座の印（ロゴの画像は使わず、色と頭文字で描く）
const BRANDS = {
  aeon: { mark: 'A', color: '#b6007a', bar: '#b6007a', short: 'イオン', cls: 'aeon' },
  ufj: { mark: 'U', color: '#d7000f', bar: '#d7000f', short: 'UFJ', cls: 'ufj', note: '固定資産税・保険・修繕' },
  rakuten: { mark: 'R', color: '#bf0000', bar: '#7a0000', short: '楽天', cls: 'rak' },
};
const brandOf = (id) => BRANDS[id] || { mark: accountName(id).slice(0, 1), color: '#6a716c', bar: '#8a9a92', short: shortName(id), cls: 'other' };

function renderSaving() {
  const s = state.settings;
  const month = thisMonth();
  const sb = cache.sb;
  // 資産合計は口座の実際の残高だけ（未入金・見込みは出さない）
  $('sv-total').textContent = yen(sb.actualTotal);
  const tot = sb.actualTotal || 1;
  const shares = sb.ids.filter((id) => sb.actual[id] > 0);
  fill($('sv-share'),
    h('span', { class: 'share' }, shares.map((id) => h('i', { style: `flex:${sb.actual[id]};background:${brandOf(id).bar}` }))),
    h('span', { class: 'prog-legend' }, shares.map((id) => h('span', {}, h('i', { style: `background:${brandOf(id).bar}` }), `${brandOf(id).short} ${Math.round((sb.actual[id] / tot) * 100)}%`))));

  // 資産の推移（前年1月から今まで＝黒の実線、この先＝月々の貯金額で青の点線、来年12月まで）
  const nextMonthly = C.monthlySaving(s, C.addMonths(month, 1), planDeposit) || 0;
  const from = `${Number(month.slice(0, 4)) - 1}-01`;
  const act = cache.months.filter((x) => x.kind !== 'planned' && x.month >= from && x.month < month && x.total > 0).map((x) => x.total);
  act.push(sb.actualTotal);
  const end = `${Number(month.slice(0, 4)) + 1}-12`;
  const n = C.monthsBetween(month, end);
  const plan = [sb.actualTotal];
  for (let i = 1; i <= n; i++) plan.push(sb.actualTotal + nextMonthly * i);
  const all = [...act, ...plan];
  const step = 1000000;
  const lo = Math.floor(Math.min(...all) / step) * step;
  const hi = Math.ceil(Math.max(...all) / step) * step || step;
  const W = 330, H = 120, N = act.length + plan.length - 1;
  const px = (i) => 5 + (i * (W - 12)) / Math.max(1, N - 1);
  const py = (v) => H - ((v - lo) / (hi - lo)) * H;
  let svg = '';
  for (let v = lo + step; v < hi + 1; v += step) svg += `<line x1="0" x2="${W}" y1="${py(v).toFixed(1)}" y2="${py(v).toFixed(1)}" stroke="#e3e6e1"/><text x="0" y="${(py(v) - 3).toFixed(1)}" font-size="9" fill="#8a918c">${v / 10000}万</text>`;
  svg += `<polyline fill="none" stroke="#1c1f1d" stroke-width="2" stroke-linejoin="round" points="${act.map((v, i) => `${px(i).toFixed(1)},${py(v).toFixed(1)}`).join(' ')}"/>`;
  svg += `<polyline fill="none" stroke="#2c74b8" stroke-width="2" stroke-dasharray="4 3" points="${plan.map((v, i) => `${px(i + act.length - 1).toFixed(1)},${py(v).toFixed(1)}`).join(' ')}"/>`;
  const nowI = act.length - 1;
  svg += `<circle cx="${px(nowI).toFixed(1)}" cy="${py(sb.actualTotal).toFixed(1)}" r="4" fill="#1c1f1d" stroke="#fff" stroke-width="2"/>`;
  const lbl = (t, i, anchor) => `<text x="${px(i).toFixed(1)}" y="${H + 15}" font-size="9.5" text-anchor="${anchor}" fill="#6a716c">${t}</text>`;
  svg += lbl(`${from.slice(0, 4)}/1`, 0, 'start');
  const jan = 12; // 今年の1月（前年1月から12か月目）
  if (jan < nowI - 2) svg += lbl(`${month.slice(0, 4)}/1`, jan, 'middle');
  svg += lbl('今', nowI, 'middle') + lbl(`${end.slice(0, 4)}/12`, N - 1, 'end');
  $('sv-line').innerHTML = `<svg viewBox="0 0 ${W} ${H + 20}" width="100%" aria-hidden="true">${svg}</svg>`;
  fill($('sv-line-legend'), h('span', {}, h('i', { style: 'background:#1c1f1d' }), '実績'), h('span', {}, h('i', { class: 'dash' }), `予定（月${C.yen(nextMonthly)}で）`));

  renderSavingYear();
  if (ui.view === 'history') renderHistory();
  if (ui.view === 'bank') renderBank();
  if (ui.view === 'acct') renderAcct();
}

// 金額・項目名を押して直す（Excelから移した月は legacy-monthly.json、アプリの月は取引の記録）
let fixTarget = null;
function openFix(ln, focus) {
  fixTarget = ln;
  $('fx-title').textContent = `${ln.month ? `${Number(ln.month.slice(5))}月 ` : ''}${ln.dep ? '定期貯金' : '出し入れ'}を直す`;
  if (ln.account) $('fx-title').textContent = `${Number(ln.month.slice(5))}月　${ln.label || '（備考なし）'}`;
  $('fx-memo-row').hidden = !!ln.dep || !!ln.noMemo;
  $('fx-memo').value = ln.dep ? '' : ln.src === 'ledger' ? ln.memo : ln.label;
  $('fx-amount').value = ln.src === 'new' ? '' : C.yen(ln.amount);
  // Excelの頃の月は、その月の中の日付だけ（別の月に動くと、月ごとの残高がExcelと合わなくなる）。空欄でもよい
  const legacy = ln.src === 'legacy';
  const range = C.monthDays(ln.month, startDay());
  const md = (d) => `${Number(d.slice(5, 7))}/${Number(d.slice(8))}`;
  $('fx-date').min = legacy ? range.from : C.monthDays(ledgerStart(), startDay()).from;
  $('fx-date').max = legacy ? range.to : '';
  $('fx-date').value = ln.src === 'new' ? (ln.month === thisMonth() ? today() : range.from) : ln.date || '';
  $('fx-date-note').textContent = legacy ? `${md(range.from)}〜${md(range.to)}。空欄でもよい` : '';
  $('fx-goal-row').hidden = !ln.canExclude;
  setFixGoal(!!ln.exclude);
  $('fx-del').hidden = !(ln.added || (ln.src === 'ledger' && !ln.dep));
  $('fx-error').textContent = '';
  $('fix-dialog').showModal();
  (focus === 'memo' && !ln.dep ? $('fx-memo') : $('fx-amount')).select();
}
let fixExclude = false;
function setFixGoal(ex) {
  fixExclude = ex;
  for (const b of $('fx-goal').querySelectorAll('button')) b.classList.toggle('active', !!b.dataset.ex === ex);
}
async function saveFix() {
  const ln = fixTarget;
  const raw = $('fx-amount').value.trim().replace(/^[−ーｰ－]/, '-');
  const amount = parseYen(raw);
  if (!raw || !Number.isFinite(amount)) { $('fx-error').textContent = '金額を数字で入れてください'; return; }
  const date = $('fx-date').value;
  if ($('fx-date').validity.badInput) { $('fx-error').textContent = '日付を最後まで入れてください'; return; }
  if (ln.src === 'legacy') {
    if (date && C.accountingMonth(date, startDay()) !== ln.month) { $('fx-error').textContent = `日付は ${$('fx-date-note').textContent.replace('。空欄でもよい', '')} の中で入れてください`; return; }
  } else if (!date) { $('fx-error').textContent = '日付を入れてください'; return; }
  else if (C.accountingMonth(date, startDay()) < ledgerStart()) { $('fx-error').textContent = `${monthLabel(ledgerStart())}より前の月には動かせません`; return; }
  if (ln.src === 'new' && !Math.round(amount)) { $('fx-error').textContent = '金額を入れてください'; return; }
  const memo = $('fx-memo').value.trim();
  $('fx-save').disabled = true;
  try {
    if (ln.src === 'legacy') await saveLegacyItem(ln.month, ln.account || 'aeon', ln.idx, { amount: Math.round(amount), memo, exclude: ln.canExclude ? fixExclude : undefined, from: ln.from, toRakuten: ln.toRakuten, date });
    else if (ln.src === 'new') await saveEntries({ upsert: [C.makeProfit({ month: C.accountingMonth(date, startDay()), amount, date })] });
    else {
      const e = state.ledger.find((x) => x.id === ln.id);
      // 日付を変えたら、その日付の月に移す
      const moved = date !== e.date ? { date, month: C.accountingMonth(date, startDay()) } : {};
      const ne = { ...e, ...moved, amount: Math.round(amount), memo: ln.dep || ln.noMemo ? e.memo : memo };
      if (ln.canExclude) { if (fixExclude) ne.exclude = true; else delete ne.exclude; }
      // 口座間の移動は、相手の口座の記録も同じ額にそろえる
      const pair = e.transferId ? state.ledger.find((x) => x.transferId === e.transferId && x.id !== e.id) : null;
      // 年をまたいで動いたら、前の年のファイルからは消す
      const olds = pair ? [e, pair] : [e];
      await saveEntries({ upsert: pair ? [ne, { ...pair, ...moved, amount: -ne.amount }] : [ne], remove: moved.month && moved.month.slice(0, 4) !== e.month.slice(0, 4) ? olds : [] });
    }
    $('fix-dialog').close();
    renderAll();
  } catch (e) {
    $('fx-error').textContent = e.message;
  } finally {
    $('fx-save').disabled = false;
  }
}

// 自分で足した出し入れを消す（Excelから移した項目は消せない）
async function deleteFix() {
  const ln = fixTarget;
  if (!confirm(`「${ln.label}」${C.yen(ln.amount)} を削除しますか？`)) return;
  $('fx-del').disabled = true;
  try {
    if (ln.src === 'legacy') await saveLegacyItem(ln.month, ln.account, ln.idx, { remove: true, toRakuten: ln.toRakuten });
    else {
      const e = state.ledger.find((x) => x.id === ln.id);
      await saveEntries({ remove: e.transferId ? state.ledger.filter((x) => x.transferId === e.transferId) : [e] });
    }
    $('fix-dialog').close();
    renderAll();
  } catch (e) {
    $('fx-error').textContent = e.message;
  } finally {
    $('fx-del').disabled = false;
  }
}

// 貯蓄の一覧: 口座ごとに、見込み（定期）と実績（定期＋イレギュラー）を並べる。口座のページの年間目標と同じ計算・同じ形
function acctYear(id, y) {
  return C.accountYear({ months: cache.months, legacy: state.legacy, ledger: state.ledger, settings: state.settings, moves: cache.moves }, y, id, thisMonth(), planDeposit);
}
const plus = (v) => (v > 0 ? `+${C.yen(v)}` : C.yen(v));
const acRow = (cls, a, b) => h('div', { class: `ac-r ${cls}` }, h('span', {}, a), h('span', { class: 'num' }, b));
const goalText = (d) => d.goalParts.map((p) => `${p.label === '賞与' ? '賞与' : '月'}${C.yen(p.amount)}×${p.count}${p.label === '賞与' ? '回' : 'か月'}`).join(' ＋ ');
const lineName = (l) => `${l.label || '（備考なし）'}（${Number(l.month.slice(5))}月）`;
function goalRows(d) {
  const ex = d.excluded.filter((l) => !l.toRakuten);
  const diff = d.actual - d.goal;
  return [
    acRow('', '見込み', C.yen(d.goal)),
    h('div', { class: 'gl-h' }, '実績'),
    acRow('gl', '定期貯金', C.yen(d.regular)),
    acRow('gl', 'その他', h('span', { class: d.irregular < 0 ? 'ng' : '' }, plus(d.irregular))),
    acRow('gl-sum', '実績の合計', h('span', { class: d.actual < 0 ? 'ng' : '' }, C.yen(d.actual))),
    acRow('', '見込みとの差', diff >= 0 ? `${plus(diff)}　達成` : h('span', { class: 'ng' }, `${C.yen(diff)}　未達`)),
    ex.length ? h('div', { class: 'gl-h ac-ex' }, '含めない') : null,
    ...ex.map((l) => acRow('ac-ex gl', lineName(l), plus(l.amount))),
  ];
}
function renderSavingYear() {
  const y = Number(svUi.syYear || thisMonth().slice(0, 4));
  svUi.syYear = String(y);
  const cur = Number(thisMonth().slice(0, 4));
  $('sv-year-title').textContent = '貯蓄の一覧';
  $('sy-year').textContent = `${y}年`;
  $('sy-prev').disabled = y <= Number(firstDataMonth().slice(0, 4));
  $('sy-next').disabled = y >= cur + 1;
  // 口座ごとに1枚のカード: 見出し（印・名前・今の残高。押すと口座のページ）と、その年の見込み・実績
  const sb = cache.sb;
  fill($('sv-accounts'), sb.ids.map((id) => {
    const b = brandOf(id);
    const routine = C.ROUTINE_ACCOUNTS.some((r) => r.account === id);
    const d = routine ? acctYear(id, y) : null;
    let body = [];
    if (routine) body = goalRows(d);
    else if (id === 'rakuten') {
      const mv = cache.moves.filter((m) => m.to === 'rakuten' && m.month.startsWith(`${y}-`));
      body = [
        h('div', { class: 'gl-h' }, '楽天証券へ移動（実績からは引いていない）'),
        ...mv.map((m) => acRow('gl', `${brandOf(m.from).short}から（${Number(m.month.slice(5))}月）`, C.yen(m.amount))),
        acRow('gl-sum', '移動の合計', C.yen(mv.reduce((t, m) => t + m.amount, 0))),
      ];
    }
    return h('section', { class: 'card sv-card', style: `border-left-color:${b.color}` },
      h('button', { type: 'button', class: 'sv-head', onclick: () => openBank(id) },
        h('span', { class: `mark ${b.cls}`, style: b.cls === 'other' ? `background:${b.color}` : null }, b.mark),
        h('span', { class: 'acc-name' }, h('b', {}, accountName(id).replace('（元本）', '')), h('span', { class: 'sub' }, routine ? goalText(d) + (b.note ? `（${b.note}）` : '') : accSub(id))),
        h('span', { class: 'acc-amt' }, h('span', { class: 'sub' }, '今の残高'), h('b', { class: 'num' }, C.yen(sb.actual[id]))),
        icon('chevron-right')),
      body.length ? h('div', { class: 'sv-body' }, body) : null);
  }));
}

// 口座の下の1行（例: 定期貯金 月110,000・6・12月は＋200,000／元本：イオンから150万・UFJから100万）
function accSub(id, month) {
  const s = state.settings;
  const b = brandOf(id);
  const routine = C.ROUTINE_ACCOUNTS.find((r) => r.account === id);
  if (routine) {
    const amt = C.routineAmount(s, id, month, planDeposit) || 0;
    const bx = (s.savings && s.savings.bonusExtra) || C.BONUS_EXTRA;
    const bonusNote = bx.account === id ? `・${bx.months.join('・')}月は＋${C.yen(bx.amount)}` : '';
    return `${routine.name} 月${C.yen(amt)}${bonusNote}${b.note ? `（${b.note}）` : ''}`;
  }
  const man = (v) => (v % 10000 === 0 ? `${v / 10000}万` : C.yen(v));
  const mv = Object.entries(C.moveTotals(cache.moves, id).received).map(([k, v]) => `${brandOf(k).short}から${man(v)}`).join('・');
  return mv ? `元本：${mv}` : '';
}

// ---------- 資産の推移（月末の残高を口座ごとに） ----------
const svUi = { syYear: null, hsYear: null, bank: null, bkMode: 'month', bkMonth: null, bkYear: null };
const endBal = (m) => C.balancesAtMonthEnd(cache.ctx, m);
function firstDataMonth() {
  const lm = (state.legacy && state.legacy.months) || [];
  return lm.length ? lm[0].month : thisMonth();
}

function openHistory() {
  svUi.hsYear = svUi.hsYear || thisMonth().slice(0, 4);
  setView('history');
  renderHistory();
}

function renderHistory() {
  const sb = cache.sb;
  const ids = sb.ids;
  const y = svUi.hsYear;
  const cur = thisMonth();
  $('hs-year').textContent = `${y}年`;
  $('hs-prev').disabled = y <= firstDataMonth().slice(0, 4);
  $('hs-next').disabled = y >= cur.slice(0, 4);
  const head = row('th', td('時点'), ...ids.map((id) => tn(brandOf(id).short)), tn('合計'));
  const rows = [];
  const total = (b) => ids.reduce((t, id) => t + (b[id] || 0), 0);
  let prev = null;
  const first = firstDataMonth();
  const ms = [];
  for (let i = 1; i <= 12; i++) { const m = C.ym(Number(y), i); if (m >= first && m < cur) ms.push(m); }
  if (ms.length) { const p = C.addMonths(ms[0], -1); if (p >= first) prev = total(endBal(p)); }
  for (const m of ms) {
    const b = endBal(m);
    const t = total(b);
    const d = prev == null ? null : t - prev;
    prev = t;
    rows.push(h('details', { class: 'hsr' },
      h('summary', { class: 'tr' }, td(`${Number(m.slice(5))}月末`), ...ids.map((id) => tn(C.yen(b[id] || 0))),
        h('span', { class: 'num' }, h('b', {}, C.yen(t)), d == null ? null : h('span', { class: `dd ${d < 0 ? 'ng' : 'muted'}` }, signed(d)))),
      h('div', { class: 'hs-body' }, ids.map((id) => {
        const lines = bankLines(id, m);
        return lines.length ? h('div', { class: 'tbl bk' }, h('div', { class: 'tr lvg' }, h('span', {}, accountName(id).replace('（元本）', '')), h('span', {})),
          lines.map((l) => h('div', { class: 'tr' }, h('span', {}, l.name), tn(signed(l.amount), l.amount < 0 ? 'ng' : '')))) : null;
      }), ids.every((id) => !bankLines(id, m).length) ? h('p', { class: 'sub' }, '入金・出金なし') : null)));
  }
  if (y === cur.slice(0, 4)) {
    const t = sb.actualTotal;
    rows.push(h('div', { class: 'tr now' }, td('今'), ...ids.map((id) => tn(C.yen(sb.actual[id] || 0))),
      h('span', { class: 'num' }, h('b', {}, C.yen(t)), prev == null ? null : h('span', { class: `dd ${t - prev < 0 ? 'ng' : 'muted'}` }, signed(t - prev)))));
  }
  $('hs-table').style.setProperty('--cols', ids.length);
  $('hs-table').replaceChildren(head, ...rows.reverse());
}

// ---------- 銀行の詳細（入金・出金の一覧） ----------
// その口座のその月の入金・出金。Excelの頃の月はExcelの列のとおり、アプリの月は記録から
function bankLines(id, m) {
  if (m < ledgerStart()) return C.legacyAccountLines(((state.legacy && state.legacy.months) || []).find((r) => r.month === m), id);
  const routine = C.ROUTINE_ACCOUNTS.find((r) => r.account === id);
  return state.ledger.filter((e) => e.account === id && e.month === m && (e.status || 'actual') === 'actual')
    .sort((a, b) => (a.date + a.createdAt).localeCompare(b.date + b.createdAt))
    .map((e) => {
      let name = e.memo || e.category;
      if (e.type === 'deposit') name = `${routine ? routine.name : '貯金'}（給料から・${e.memo}）`;
      else if (e.type === 'transfer') {
        const p = state.ledger.find((x) => x.transferId === e.transferId && x !== e);
        name = `${e.amount < 0 ? `${accountName(p && p.account)}へ` : `${accountName(p && p.account)}から`}${e.memo ? `（${e.memo}）` : ''}`;
      }
      return { name, amount: e.amount };
    });
}

// 口座のページ（イオン・UFJ・楽天証券）: 年間目標と、1月から12月までの出し入れ
function openAcct(id) {
  svUi.acct = id;
  svUi.acYear = Number(thisMonth().slice(0, 4));
  setView('acct');
  renderAcct();
}
function renderAcct() {
  const id = svUi.acct;
  const y = svUi.acYear;
  const rk = id === 'rakuten';
  const d = acctYear(id, y);
  const used = cache.months.filter((s) => s.flow && s.flow[id]);
  const minY = Number((used[0] || { month: thisMonth() }).month.slice(0, 4));
  const maxY = Math.max(Number(thisMonth().slice(0, 4)) + 1, Number(cache.months[cache.months.length - 1].month.slice(0, 4)));
  $('ac-year').textContent = `${y}年`;
  $('ac-prev').disabled = y <= minY;
  $('ac-next').disabled = y >= maxY;
  $('ac-goal-card').hidden = rk;
  $('ac-legend').hidden = rk;
  $('ac-mtitle').hidden = !rk;
  $('ac-mtitle').textContent = '楽天証券';
  if (!rk) {
    $('ac-title').textContent = `${brandOf(id).short}　年間目標`;
    const sent = d.excluded.filter((l) => l.toRakuten);
    fill($('ac-goal'),
      h('div', { class: 'sub' }, goalText(d)),
      goalRows(d),
      sent.length ? h('div', { class: 'sub ac-top' }, '備考：楽天証券へ移した分はノーカウント（実績から引いていない）') : null,
      sent.map((l) => acRow('ac-in', lineName(l), C.yen(-l.amount))));
  }
  $('ac-months').replaceChildren(...d.rows.map((r) => h('div', { class: `ay-m ${r.plan ? 'ac-plan' : ''}` },
    acRow('ac-mh', `${Number(r.month.slice(5))}月`, `口座残高 ${C.yen(r.balance)}`),
    ...r.lines.map((ln) => {
      const cls = `ac-r ${ln.reg ? '' : 'ac-in'} ${ln.plan ? 'ac-plan' : ln.exclude ? 'ac-ex' : ln.amount < 0 ? 'ng' : ''}`;
      const label = h('span', {}, ln.date ? h('span', { class: 'ac-d' }, `${Number(ln.date.slice(5, 7))}/${Number(ln.date.slice(8))}`) : null, (ln.label || '（備考なし）') + (ln.pending ? '（未入金）' : ''));
      const amt = h('span', { class: 'num' }, plus(ln.amount));
      if (ln.src) {
        amt.classList.add('ed');
        amt.addEventListener('click', () => openFix(ln, 'amount'));
        if (!ln.dep && !ln.noMemo) { label.classList.add('ed'); label.addEventListener('click', () => openFix(ln, 'memo')); }
      }
      return h('div', { class: cls }, label, amt);
    }),
    rk && !r.plan && (r.month >= ledgerStart() || !r.lines.some((l) => l.label === C.PROFIT)) ? h('button', { type: 'button', class: 'link ac-pf', onclick: () => addProfit(r.month) }, '＋ 利確・損切り') : null)));
}
// 楽天証券の利確・損切りを、その月に入れる（Excelの頃の月は利益確定の列、アプリの月は取引の記録）
function addProfit(m) {
  const base = { account: 'rakuten', month: m, label: C.PROFIT, amount: 0, noMemo: true };
  openFix(m < ledgerStart() ? { ...base, src: 'legacy', idx: 'profit' } : { ...base, src: 'new' }, 'amount');
}

function openBank(id) {
  if (BRANDS[id]) { openAcct(id); return; }
  svUi.bank = id;
  svUi.bkMonth = C.addMonths(thisMonth(), 0);
  svUi.bkYear = thisMonth().slice(0, 4);
  setView('bank');
  renderBank();
}

function renderBank() {
  const id = svUi.bank;
  const sb = cache.sb;
  const b = brandOf(id);
  fill($('bk-hero'), h('div', { class: 'hero-tap' },
    h('span', { class: `mark ${b.cls}`, style: b.cls === 'other' ? `background:${b.color}` : null }, b.mark),
    h('span', { class: 'acc-name' }, h('b', {}, accountName(id).replace('（元本）', '')), h('span', { class: 'sub' }, '今の残高')),
    h('b', { class: 'num big2' }, C.yen(sb.actual[id] || 0))));
  for (const x of $('bk-mode').querySelectorAll('button')) x.classList.toggle('active', x.dataset.mode === svUi.bkMode);
  const first = firstDataMonth();
  const cur = thisMonth();
  const line = (name, v, cls = '') => h('div', { class: `tr ${cls}` }, h('span', {}, name), tn(signed(v), v < 0 ? 'ng' : ''));
  const bal = (name, v, cls) => h('div', { class: `tr ${cls}` }, h('span', {}, name), tn(C.yen(v || 0)));
  const head = h('div', { class: 'tr th' }, h('span', {}, '内容'), h('span', { class: 'num' }, '入金・出金'));
  if (svUi.bkMode === 'month') {
    const m = svUi.bkMonth;
    $('bk-when').textContent = monthLabel(m);
    $('bk-prev').disabled = m <= first;
    $('bk-next').disabled = m >= cur;
    const lines = bankLines(id, m);
    const p = C.addMonths(m, -1);
    fill($('bk-table'), head,
      p >= first ? bal(`${mShort(p)}末の残高`, endBal(p)[id], 'muted') : null,
      ...lines.map((l) => line(l.name, l.amount)),
      lines.length ? null : h('div', { class: 'tr' }, h('span', { class: 'sub' }, '入金・出金なし'), h('span', {})),
      bal(m === cur ? '今の残高' : `${mShort(m)}末の残高`, m === cur ? sb.actual[id] : endBal(m)[id], 'sum'));
  } else {
    const y = svUi.bkYear;
    $('bk-when').textContent = `${y}年`;
    $('bk-prev').disabled = y <= first.slice(0, 4);
    $('bk-next').disabled = y >= cur.slice(0, 4);
    const out = [head];
    for (let i = 12; i >= 1; i--) {
      const m = C.ym(Number(y), i);
      if (m < first || m > cur) continue;
      out.push(h('div', { class: 'tr lvg' }, h('span', {}, mShort(m)), h('span', { class: 'num' }, `${m === cur ? '今の残高' : '残高'} ${C.yen((m === cur ? sb.actual[id] : endBal(m)[id]) || 0)}`)));
      const lines = bankLines(id, m);
      out.push(...lines.map((l) => line(l.name, l.amount)));
      if (!lines.length) out.push(h('div', { class: 'tr' }, h('span', { class: 'sub' }, '入金・出金なし'), h('span', {})));
    }
    $('bk-table').replaceChildren(...out);
  }
}

function bankStep(d) {
  if (svUi.bkMode === 'month') svUi.bkMonth = C.addMonths(svUi.bkMonth, d);
  else svUi.bkYear = String(Number(svUi.bkYear) + d);
  renderBank();
}

// 口座間の移動のまとめ（例: 「イオン銀行から 1,500,000・UFJから 1,000,000」「楽天証券へ 1,000,000」）
const shortName = (id) => accountName(id).replace(/（.*）/, '');
function moveSummary(id) {
  const { sent, received } = C.moveTotals(cache.moves, id);
  const r = Object.entries(received).map(([k, v]) => `${shortName(k)}から ${C.yen(v)}`);
  const s = Object.entries(sent).map(([k, v]) => `${shortName(k)}へ ${C.yen(v)}`);
  return [...r, ...s].join('・');
}

function renderAccountMoves(id) {
  const list = cache.moves.filter((m) => m.from === id || m.to === id).reverse();
  if (!list.length) return [];
  const { sent, received } = C.moveTotals(cache.moves, id);
  const recvTotal = Object.values(received).reduce((a, b) => a + b, 0);
  const out = [h('div', { class: 'sub list-head' }, 'ほかの貯蓄口座とのやりとり')];
  for (const [k, v] of Object.entries(received)) out.push(kv(`${shortName(k)}から来た`, C.yen(v)));
  for (const [k, v] of Object.entries(sent)) out.push(kv(`${shortName(k)}へ送った`, C.yen(v)));
  // 受け取った分がほとんどの口座（楽天証券など）は、残高のうち出どころが分からない分も出す
  const other = (cache.sb.actual[id] || 0) - recvTotal;
  if (recvTotal && !Object.keys(sent).length && other !== 0) out.push(kv('それ以外（入金・利益・取り崩しなど）', signed(other), '', signCls(other)));
  out.push(...list.map((m) => h('div', { class: 'tr recent' },
    h('span', {}, m.from === id ? `→ ${shortName(m.to)}` : `← ${shortName(m.from)}`, h('div', { class: 'sub' }, `${m.date ? m.date.replace(/-/g, '/') : monthLabel(m.month) + '分'}${m.memo ? '　' + m.memo : ''}`)),
    tn(m.from === id ? `−${C.yen(m.amount)}` : `+${C.yen(m.amount)}`, m.from === id ? 'ng' : ''),
    h('span', {}))));
  return out;
}

// ---------- 口座の画面（入金済み・月々の額・送金・入出金） ----------
const accForm = { id: null, kind: 'send', editRoutine: false, scope: 'routine' };

function openAccount(id) {
  accForm.id = id;
  accForm.editRoutine = false;
  $('a-amount').value = '';
  $('a-memo').value = '';
  $('a-name').value = '';
  $('a-date').value = today();
  renderMoveMonth();
  $('a-error').textContent = '';
  setAccKind('send');
  renderAccount();
  $('acc-dialog').showModal();
}

function setAccKind(kind) {
  accForm.kind = kind;
  for (const b of $('a-kind').querySelectorAll('button')) b.classList.toggle('active', b.dataset.kind === kind);
  const id = accForm.id;
  const others = [...C.savingAccountIds(state.settings).filter((x) => x !== id), 'salary'];
  $('a-to').replaceChildren(...others.map((x) => h('option', { value: x }, accountName(x))));
  const past = pastNames(id, kind);
  $('a-past').replaceChildren(h('option', { value: '' }, '選ぶ'), ...past.map((n) => h('option', { value: n }, n)));
  $('a-to-row').hidden = kind !== 'send';
  $('a-name-row').hidden = kind === 'send';
  $('a-past-row').hidden = kind === 'send' || !past.length;
  $('a-memo-row').hidden = kind !== 'send';
  $('a-save').textContent = { send: '送金を記録', in: '入金を記録', out: '引き出しを記録' }[kind];
}

function renderAccount() {
  const s = state.settings;
  const id = accForm.id;
  const sb = cache.sb;
  const month = thisMonth();
  const routine = C.ROUTINE_ACCOUNTS.find((r) => r.account === id);
  $('a-title').textContent = accountName(id);
  fill($('a-summary'),
    kv('口座の実際の残高', yen(sb.actual[id])),
    sb.pending[id] ? kv('見込み（未入金を含む）', yen(sb.book[id]), '', 'fc') : null,
    renderAccountMoves(id));

  // 未入金（月ごとに「入金済み」）
  const pend = sb.list.filter((p) => p.account === id);
  fill($('a-pending'),
    routine ? h('div', { class: 'sub list-head' }, '未入金（給料から分けて、まだ口座に入れていない貯金）') : null,
    pend.map((p) => h('div', { class: 'tr pendrow' },
      h('span', { class: 'fc' }, `${monthLabel(p.month)}分`, h('div', { class: 'sub' }, p.name)),
      tn(C.yen(p.amount), 'fc'),
      h('button', { type: 'button', class: 'small-btn', onclick: () => markDeposited([p]) }, '入金済み'))),
    pend.length > 1 ? h('button', { type: 'button', class: 'secondary full', onclick: () => markDeposited(pend) }, `まとめて入金済み（${C.yen(pend.reduce((a, p) => a + p.amount, 0))}）`) : null,
    routine && !pend.length ? h('p', { class: 'sub' }, '未入金はありません') : null);

  // 月々の額（この口座に入れる貯金）
  if (!routine) {
    fill($('a-routine'));
  } else {
    const cur = C.routineAmount(s, id, month, planDeposit) || 0;
    const next = C.routineAmount(s, id, C.addMonths(month, 1), planDeposit) || 0;
    if (!accForm.editRoutine) {
      fill($('a-routine'),
        h('div', { class: 'kv strong' }, h('span', {}, `月々の${routine.name}`, next !== cur ? h('div', { class: 'sub fc' }, `来月から ${C.yen(next)}`) : null),
          h('span', { class: 'num' }, C.yen(cur), ' ', h('button', { type: 'button', class: 'link', onclick: () => { accForm.editRoutine = true; renderAccount(); } }, '変更'))));
    } else {
      const amt = h('input', { type: 'text', inputmode: 'numeric', value: String(cur), 'aria-label': '月々の額' });
      const scopeSeg = h('div', { class: 'seg wide' },
        ...[['once', `${mShort(month)}だけ`], ['routine', `${mShort(month)}から毎月`]].map(([k, t]) =>
          h('button', { type: 'button', class: k === accForm.scope ? 'active' : '', onclick: () => { accForm.scope = k; renderAccount(); } }, t)));
      fill($('a-routine'),
        h('div', { class: 'tbl form' }, h('label', { class: 'tr' }, h('span', {}, `月々の${routine.name}`), amt)),
        scopeSeg,
        h('div', { class: 'dialog-actions' },
          h('button', { type: 'button', class: 'secondary', onclick: () => { accForm.editRoutine = false; renderAccount(); } }, 'やめる'),
          h('button', { type: 'button', onclick: () => saveRoutine(id, parseYen(amt.value)) }, '保存')));
    }
  }

  // 最近の動き（この口座）
  const pairOf = (e) => state.ledger.find((x) => x.transferId === e.transferId && x !== e);
  const recent = state.ledger.filter((e) => e.account === id).sort((a, b) => (b.date + b.createdAt).localeCompare(a.date + a.createdAt)).slice(0, 12);
  fill($('a-recent'),
    recent.length ? h('div', { class: 'sub list-head' }, '最近の動き') : null,
    recent.map((e) => {
      let title = e.memo || e.category;
      if (e.type === 'deposit') title = `入金済み ${e.memo}`;
      else if (e.type === 'transfer') { const p = pairOf(e); title = `${e.amount < 0 ? '→' : '←'} ${accountName(p && p.account)}${e.memo ? `　${e.memo}` : ''}`; }
      return h('div', { class: 'tr recent' },
        h('span', {}, title, h('div', { class: 'sub' }, `${Number(e.date.slice(5, 7))}/${Number(e.date.slice(8))}`)),
        tn(signed(e.amount), signCls(e.amount)),
        h('button', { type: 'button', class: 'link', onclick: () => undoEntry(e) }, '取り消し'));
    }));
  $('a-legacy').hidden = !routine;
  $('a-legacy-month').value = C.addMonths(ledgerStart(), -1);
}

async function markDeposited(list) {
  const date = today();
  const entries = list.map((p) => C.makeDeposit({ account: p.account, forMonth: p.month, amount: p.amount, date, settings: state.settings }));
  try {
    await saveEntries({ upsert: entries });
    renderAll();
    renderAccount();
  } catch (e) {
    $('a-error').textContent = e.message;
  }
}

async function undoEntry(e) {
  if (!confirm('この記録を取り消しますか？')) return;
  const olds = e.transferId ? state.ledger.filter((x) => x.transferId === e.transferId) : [e];
  try {
    await saveEntries({ remove: olds });
    renderAll();
    renderAccount();
  } catch (err) {
    $('a-error').textContent = err.message;
  }
}

async function saveRoutine(id, amount) {
  if (!(amount >= 0)) {
    $('a-error').textContent = '金額を入れてください';
    return;
  }
  const s = clone(state.settings);
  const sv = (s.savings = s.savings || {});
  const m = thisMonth();
  if (accForm.scope === 'once') {
    sv.months = sv.months || {};
    sv.months[m] = { ...(sv.months[m] || {}), [id]: Math.round(amount) };
  } else {
    sv.routines = sv.routines || {};
    let list = sv.routines[id] || [];
    // はじめて設定するときは、それより前の月の額を残す（前の月の未入金が変わらないように）
    if (!list.length) list = [{ from: '2000-01', amount: C.routineAmount(state.settings, id, C.addMonths(m, -1), planDeposit) || 0 }];
    sv.routines[id] = list.filter((p) => p.from < m).concat({ from: m, amount: Math.round(amount) });
    if (sv.months && sv.months[m]) delete sv.months[m][id];
  }
  try {
    await saveSettingsAndRender(s);
    accForm.editRoutine = false;
    renderAccount();
  } catch (e) {
    $('a-error').textContent = e.message;
  }
}

// その口座でこれまでに使った内容（新しい順）。入金と引き出しで分ける
function pastNames(id, kind) {
  const ok = (v) => (kind === 'in' ? v > 0 : v < 0);
  const out = [];
  for (const e of state.ledger) if (e.account === id && ['income', 'expense'].includes(e.type) && ok(e.amount) && e.category !== C.PROFIT) out.push([e.month, e.memo || e.category]);
  for (const r of (state.legacy && state.legacy.months) || []) {
    for (const it of (r[id] && r[id].items) || []) if (ok(it.amount) && !/楽天証券/.test(it.memo || '')) out.push([r.month, it.memo]);
  }
  return [...new Set(out.sort((a, b) => b[0].localeCompare(a[0])).map((x) => (x[1] || '').trim()).filter(Boolean))];
}
// 記録の分類。同じ名前の分類があればそれ、なければ「その他収入」「その他」。給与・賞与は手取りに数えてしまうので使わない
function moveCategory(kind, name) {
  const c = state.settings.categories.find((x) => x.name === name && x.group === (kind === 'in' ? 'income' : 'special'));
  return c && !['給与', '賞与'].includes(name) ? name : kind === 'in' ? 'その他収入' : 'その他';
}
function renderMoveMonth() {
  const d = $('a-date').value;
  $('a-month').textContent = d ? `${monthLabel(C.accountingMonth(d, startDay()))}に入ります` : '';
}
// Excelの頃の月に足す形にする。口座どうしの送金は、両方の口座に足す
function legacyMoves(entries) {
  return entries.filter((e) => e.account !== 'salary').map((e) => {
    const p = e.type === 'transfer' ? entries.find((x) => x !== e) : null;
    const auto = p ? `${shortName(p.account).replace(/^楽天$/, '楽天証券')}${e.amount < 0 ? 'へ' : 'から'}` : '';
    return { account: e.account, amount: e.amount, memo: p ? auto + (e.memo ? `（${e.memo}）` : '') : e.memo, date: e.date };
  });
}

async function saveAccountMove() {
  $('a-error').textContent = '';
  const id = accForm.id;
  const kind = accForm.kind;
  const name = $('a-name').value.trim();
  if (kind !== 'send' && !name) { $('a-error').textContent = '内容を入れてください'; return; }
  // 口座どうしの移動を入金・引き出しで入れると、相手の口座に入らない。送金を案内する
  if (kind === 'out' && id !== 'rakuten' && /楽天/.test(name)) { $('a-error').textContent = '楽天証券へ移すときは、上の「送金」を選んでください'; return; }
  if (kind === 'in' && id === 'rakuten' && /イオン|UFJ/i.test(name)) { $('a-error').textContent = 'イオン・UFJから移すときは、その口座のページの「送金」で入れてください'; return; }
  let entries;
  try {
    entries = C.makeEntries({
      type: { send: 'transfer', in: 'income', out: 'expense' }[kind],
      amount: parseYen($('a-amount').value),
      date: $('a-date').value,
      account: id,
      toAccount: $('a-to').value,
      category: moveCategory(kind, name),
      memo: kind === 'send' ? $('a-memo').value : name,
    }, state.settings);
  } catch (e) {
    $('a-error').textContent = e.message.replace('振替先', '送金先');
    return;
  }
  $('a-save').disabled = true;
  try {
    // Excelの頃の月に入れるときは、Excelから移したデータの、その月に足す
    if (entries[0].month < ledgerStart()) await saveLegacyAdd(entries[0].month, legacyMoves(entries));
    else await saveEntries({ upsert: entries });
    $('a-name').value = '';
    $('a-amount').value = '';
    $('a-memo').value = '';
    renderAll();
    renderAccount();
  } catch (e) {
    $('a-error').textContent = e.message;
  } finally {
    $('a-save').disabled = false;
  }
}

// Excelの頃の月で、まだ口座に入れていない月を未入金に足す
async function addLegacyPending() {
  const id = accForm.id;
  const m = $('a-legacy-month').value;
  const rec = ((state.legacy && state.legacy.months) || []).find((r) => r.month === m);
  if (!m || m >= ledgerStart() || !(rec && rec[id] && rec[id].deposit > 0)) {
    $('a-error').textContent = 'その月はExcelに貯金の記録がありません';
    return;
  }
  const s = clone(state.settings);
  const sv = (s.savings = s.savings || {});
  sv.pendingLegacy = (sv.pendingLegacy || []).filter((p) => !(p.month === m && p.account === id)).concat({ month: m, account: id });
  try {
    await saveSettingsAndRender(s);
    renderAccount();
  } catch (e) {
    $('a-error').textContent = e.message;
  }
}

// =====================================================================
// 記録・修正
// =====================================================================
const form = { type: 'expense', editing: null };
const SALARY_CATS = ['水道', 'ガス・電気', '住宅ローン', 'クレカ（TF）', 'クレカ（UF）', 'クレカ（OKB）'];
const INCOME_ACCOUNT = { 給与: 'salary', 賞与: 'salary', 利息: 'aeon', '返金・返済': 'aeon' };

function groupOf(name) {
  const c = state.settings.categories.find((x) => x.name === name);
  return c ? c.group : null;
}

function fillSelect(sel, options, value) {
  sel.replaceChildren(...options.map(([v, label]) => h('option', { value: v }, label)));
  if (value != null && options.some(([v]) => v === value)) sel.value = value;
}

// 項目ボタン（生活費・特別支出・収入をまとめて並べる。押した項目で支出／収入が決まる）
function renderCatButtons() {
  const cats = state.settings.categories;
  const sel = $('e-category');
  sel.replaceChildren(h('option', { value: '' }, ''), ...cats.map((c) => h('option', { value: c.name }, c.name)));
  const shown = (g) => cats.filter((c) => c.group === g && !c.hidden).map((c) => c.name);
  const groups = [['生活費', shown('living')], ['特別支出', shown('special')], ['収入', shown('income')]];
  $('e-cats').replaceChildren(...groups.filter(([, n]) => n.length).map(([label, names]) => h('div', { class: 'catgroup' },
    h('div', { class: 'sub' }, label),
    h('div', { class: 'cats' }, ...names.map((n) => h('button', { type: 'button', class: 'cat', 'data-cat': n, onclick: () => pickCategory(n) }, n))))));
  markCategory();
}

function markCategory() {
  const v = form.type === 'transfer' ? '' : $('e-category').value;
  for (const b of $('e-cats').querySelectorAll('button.cat')) b.classList.toggle('active', b.dataset.cat === v);
}

function pickCategory(name) {
  const g = groupOf(name);
  const fresh = !form.editing && !$('e-account').dataset.touched;
  setType(g === 'income' ? 'income' : 'expense');
  $('e-category').value = name;
  if (fresh) {
    if (g === 'income') $('e-account').value = INCOME_ACCOUNT[name] || 'salary';
    else $('e-account').value = SALARY_CATS.includes(name) ? 'salary' : 'cash';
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
    ? `${a} → ${accountName($('e-to').value)}`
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
// クレカの請求額（Gmail → GAS → inbox/bill/）。パスワードは要らないので、開いたときに自動で取り込む
// =====================================================================
const billLog = [];
async function importBills() {
  const files = [...state.billInbox];
  if (!files.length) return false;
  const recs = [];
  const done = [];
  for (const f of files) {
    try {
      const b = C.billRecord(await D.readJson(f.id), state.settings);
      if (b) { recs.push(b); done.push(f); } else billLog.push([`${f.name}: 形が違うので取り込みませんでした`, 'error']);
    } catch (e) {
      billLog.push([`${f.name}: ${e.message}`, 'error']);
    }
  }
  if (recs.length) {
    await saveBills(recs);
    // 同じ支払日のメールが複数あれば、保存した（新しいメールの）値で記録する
    const stored = new Map(state.bills.bills.map((b) => [b.key, b]));
    const upsert = [];
    const remove = [];
    let ledger = [...state.ledger];
    for (const key of new Set(recs.map((b) => b.key))) {
      const b = stored.get(key);
      const r = C.billEntries(b, ledger, state.settings);
      upsert.push(...r.upsert);
      remove.push(...r.remove);
      ledger = ledger.filter((e) => !r.upsert.some((u) => u.id === e.id) && !r.remove.includes(e)).concat(r.upsert);
      if (r.upsert.length || r.remove.length) billLog.push([`${monthLabel(b.month)} ${C.BILL_CARDS[b.card].category} ${C.yen(b.amount)}円: ${r.note}`, 'ok']);
    }
    if (upsert.length || remove.length) await saveEntries({ upsert, remove });
  }
  for (const f of done) await D.trash(f.id);
  state.billInbox = state.billInbox.filter((x) => !done.includes(x));
  return recs.length > 0;
}

// その月のメールの請求額（カードの項目ごと）
function billsOf(month) {
  const out = {};
  for (const b of (state.bills && state.bills.bills) || []) {
    if (b.month !== month) continue;
    const cat = C.BILL_CARDS[b.card].category;
    const o = out[cat] || (out[cat] = { amount: 0, reimburse: 0, bills: [] });
    o.amount += b.amount;
    o.reimburse += C.billSplit(b).reimburse;
    o.bills.push(b);
  }
  return out;
}

// =====================================================================
// 給与明細の取り込み（段階2）
// =====================================================================
// パスワードはコードにもドライブにも置かない。入力したものを、選んだときだけこの端末（ブラウザ）に記憶する
const PW_KEY = 'kakeibo.payslipPassword';
const savedPassword = () => localStorage.getItem(PW_KEY) || '';
const ui2 = { importing: false, log: [] };

// 1つの明細PDFを読む → 明細の値・暗号を外したPDF・入金の記録を作る（保存はまだ）
async function readSlipFile(bytes, name, password) {
  const { slip, img } = await P.readPayslipPdf(bytes, password);
  if (!Object.values(slip.checks).every(Boolean)) {
    throw new Error(`確かめ算が合いません（総支給額 ${yen(slip.gross)}・控除計 ${yen(slip.deductTotal)}・差引 ${yen(slip.net)}）`);
  }
  if (slip.warnings.length) throw new Error(slip.warnings.join('／'));
  return { rec: C.payslipRecord(slip, { file: name }), pdf: P.plainPdf(img) };
}

// 明細のPDF（暗号を外したもの）を payslips-pdf/YYYY/ に保存
//   同じ月に同じ種類の明細が2枚あるとき（賞与と決算賞与など）は、key の順で 2枚目から _2, _3 を付ける
//   folders: 1回の取り込みの中でフォルダを探し直さないための覚え
async function savePlainPdf(rec, pdf, others, folders) {
  const year = rec.payMonth.slice(0, 4);
  if (!folders.has(year)) {
    if (!folders.has('')) folders.set('', await D.ensureFolder(state.folders.root, 'payslips-pdf'));
    folders.set(year, await D.ensureFolder(folders.get(''), year));
  }
  const label = rec.kind === 'bonus' ? '賞与明細' : '給料明細';
  const keys = [...new Set([rec.key, ...others.filter((x) => x.payMonth === rec.payMonth && x.kind === rec.kind).map((x) => x.key)])].sort();
  const i = keys.indexOf(rec.key);
  return D.writeBytes(folders.get(year), `${rec.payMonth}_${label}${i ? `_${i + 1}` : ''}.pdf`, pdf);
}

// まとめて取り込む。files: [{ name, bytes, inboxId? }]
async function importSlips(files, password, log) {
  const saved = (state.payslips && state.payslips.slips) || [];
  const known = new Map(saved.map((s) => [s.key, s]));
  const pdfUse = {};
  for (const s of saved) if (s.pdfId) pdfUse[s.pdfId] = (pdfUse[s.pdfId] || 0) + 1;
  const recs = [];
  const fixes = [];
  const done = [];
  const folders = new Map();
  let needPw = 0;
  // 先に全部読んでから保存する（同じ月の2枚目のファイル名を決めるため）
  const read = [];
  for (const f of files) {
    try {
      if (P.isEncrypted(f.bytes) && !password) throw new P.PasswordError('パスワードが必要です');
      read.push({ f, ...(await readSlipFile(f.bytes, f.name, password)) });
    } catch (e) {
      if (e instanceof P.PasswordError) needPw++;
      log(`${f.name}: ${e.message}`, 'error');
    }
  }
  const all = [...saved, ...read.map((x) => x.rec)];
  for (const { f, rec, pdf } of read) {
    try {
      const label = `${monthLabel(rec.payMonth)} ${rec.kind === 'bonus' ? '賞与' : '給料'}（手取 ${C.yen(rec.net)}）`;
      const old = known.get(rec.key);
      if (old || recs.some((r) => r.key === rec.key)) {
        // 取り込み済み。ただしPDFが無い・ほかの明細と同じPDFになっているときは保存し直す
        if (old && (!old.pdfId || pdfUse[old.pdfId] > 1) && !fixes.some((x) => x.key === old.key)) {
          fixes.push({ ...old, pdfId: await savePlainPdf(rec, pdf, all, folders) });
          log(`${label} のPDFを保存し直しました`, 'ok');
        } else {
          log(`${f.name}: ${label} は取り込み済み`, 'muted');
        }
      } else {
        rec.pdfId = await savePlainPdf(rec, pdf, all, folders);
        recs.push(rec);
        log(`${label} を読みました`, 'ok');
      }
      done.push(f);
    } catch (e) {
      if (e instanceof P.PasswordError) needPw++;
      log(`${f.name}: ${e.message}`, 'error');
    }
  }
  if (recs.length || fixes.length) await savePayslips([...recs, ...fixes]);
  if (recs.length) {
    const upsert = [];
    let ledger = [...state.ledger];
    for (const rec of recs) {
      const r = C.payslipEntries(rec, ledger, state.settings);
      upsert.push(...r.upsert);
      ledger = ledger.filter((e) => !r.upsert.some((u) => u.id === e.id)).concat(r.upsert);
      if (r.upsert.length) log(`${monthLabel(rec.payMonth)}: ${r.note}`, 'ok');
    }
    if (upsert.length) await saveEntries({ upsert });
  }
  // 読めた・取り込み済みの明細は inbox から外す（ドライブのゴミ箱へ）
  for (const f of done) if (f.inboxId) await D.trash(f.inboxId);
  state.payslipInbox = state.payslipInbox.filter((x) => !done.some((f) => f.inboxId === x.id));
  return { added: recs.length, fixed: fixes.length, needPw };
}

// 給料の画面の上: Gmail から届いた明細の取り込み
function renderImportCard() {
  const box = $('in-import');
  const n = state.payslipInbox.length;
  box.hidden = !n && !ui2.log.length;
  if (box.hidden) return;
  const pw = h('input', { type: 'password', autocomplete: 'off', placeholder: '明細のパスワード', 'aria-label': '明細のパスワード', value: savedPassword() });
  const remember = h('input', { type: 'checkbox', checked: !!savedPassword() });
  const btn = h('button', { type: 'button', class: 'full', disabled: ui2.importing || !n }, ui2.importing ? '取り込み中…' : `取り込む（${n}件）`);
  btn.addEventListener('click', async () => {
    ui2.importing = true;
    ui2.log = [];
    renderImportCard();
    const password = pw.value;
    try {
      const files = [];
      for (const f of state.payslipInbox) files.push({ name: f.name, inboxId: f.id, bytes: await D.readBytes(f.id) });
      const r = await importSlips(files, password, (t, cls) => ui2.log.push([t, cls]));
      if (remember.checked && password && !r.needPw) localStorage.setItem(PW_KEY, password);
      if (!remember.checked) localStorage.removeItem(PW_KEY);
      if (r.added || r.fixed) renderAll();
    } catch (e) {
      ui2.log.push([e.message, 'error']);
    }
    ui2.importing = false;
    renderImportCard();
  });
  fill(box,
    h('h2', {}, n ? `給与明細が届いています（${n}件）` : '給与明細の取り込み'),
    n ? h('p', { class: 'sub' }, 'Gmailから届いた明細PDFを読んで、明細の値と給与の入金を記録します。') : null,
    n ? h('div', { class: 'tbl form' }, h('label', { class: 'tr' }, h('span', {}, 'パスワード'), pw)) : null,
    n ? h('label', { class: 'check' }, remember, 'この端末に記憶する（ドライブには保存しない）') : null,
    n ? btn : null,
    ui2.log.length ? h('ul', { class: 'plain' }, ui2.log.map(([t, cls]) => h('li', { class: cls || '' }, t))) : null,
    !n && ui2.log.length ? h('button', { type: 'button', class: 'link', onclick: () => { ui2.log = []; renderImportCard(); } }, '閉じる') : null);
}

// 設定から: 手元の明細PDFを選んで取り込む
async function importPickedSlips(ev) {
  const picked = [...ev.target.files];
  ev.target.value = '';
  const log = $('s-slip-log');
  log.replaceChildren();
  const add = (t, cls) => log.append(h('li', { class: cls || '' }, t));
  const files = [];
  for (const f of picked) files.push({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) });
  let password = savedPassword();
  if (files.some((f) => P.isEncrypted(f.bytes)) && !password) password = prompt('明細のパスワード（パスワード付きのPDFがあります）') || '';
  try {
    const r = await importSlips(files, password, add);
    add(`取り込み ${r.added}件`, 'ok');
    if (r.added || r.fixed) renderAll();
  } catch (e) {
    add(e.message, 'error');
  }
}

// 明細の中身（支給・控除）
function openSlips(list) {
  const s0 = list[0];
  $('sl-title').textContent = `${monthLabel(s0.payMonth)} ${s0.kind === 'bonus' ? '賞与' : '給料'}の明細`;
  fill($('sl-body'), list.map((s) => h('div', { class: 'slip' },
    s0.kind === 'salary' ? h('div', { class: 'sub' }, `${Number(s.workMonth.slice(5))}月分（${s.workMonth.slice(0, 4)}年）・${Number(s.payMonth.slice(5))}月${startDay()}日支給`) : h('div', { class: 'sub' }, `${Number(s.payMonth.slice(5))}月支給`),
    h('div', { class: 'sub list-head' }, '支給'),
    s.pay.map((it) => kv(it.name, C.yen(it.amount))),
    kv('総支給額', C.yen(s.gross), 'strong'),
    h('div', { class: 'sub list-head' }, '控除'),
    s.deduct.map((it) => kv(it.name, `−${C.yen(it.amount)}`, '', 'ng')),
    kv('控除計', `−${C.yen(s.deductTotal || 0)}`, 'strong', 'ng'),
    kv('差引支給額（手取）', C.yen(s.net), 'strong'),
    )));
  $('slip-dialog').showModal();
}

// =====================================================================
// 設定
// =====================================================================
let draftCats = [];
const GROUP_LABEL = { living: '生活費', special: '特別支出', income: '収入' };

function renderSettings() {
  const s = state.settings;
  draftCats = clone(s.categories);
  renderCats();
  const slips = (state.payslips && state.payslips.slips) || [];
  $('s-slip-info').textContent = slips.length ? `取り込んだ明細 ${slips.length}件（${monthLabel(slips[0].payMonth)}〜${monthLabel(slips[slips.length - 1].payMonth)}）。Gmailから届いた分は、給料の画面で取り込みます。` : 'まだ明細はありません。Gmailから届いた分は、給料の画面で取り込みます。';
  $('s-slip-forget').hidden = !savedPassword();
  const bl = (state.bills && state.bills.bills) || [];
  $('s-bill-info').textContent = bl.length
    ? `メールから読んだ請求額 ${bl.length}件（${monthLabel(bl[0].month)}〜${monthLabel(bl[bl.length - 1].month)}の会計月）。毎日19時台にGmailを見て、アプリを開いたときに自動で記録します。`
    : 'まだ請求額はありません。毎日19時台にGmailを見て、アプリを開いたときに自動で記録します。';
  fill($('s-bill-log'), billLog.map(([t, cls]) => h('li', { class: cls || '' }, t)));
  $('s-files').textContent = `記録 ${state.ledger.length}件／Excel移行 ${state.legacy.months.length}か月／予定 ${(state.plans && state.plans.months.length) || 0}か月／アプリでの記録は${monthLabel(ledgerStart())}分から`;
  // 各行の右の値
  const sumV = (id, v, blue = false) => { $(id).textContent = v; $(id).classList.toggle('fc', blue); };
  const mails = s.mail || {};
  for (const k of ['payslip', 'tf']) {
    const list = mails[k] || [];
    sumV(k === 'payslip' ? 'st-slip' : 'st-bill', list.length ? `${list.length}件` : 'なし');
    fill($(`s-mail-${k}`), list.length
      ? list.map((a) => h('div', { class: 'kv' }, h('span', {}, a), h('button', { type: 'button', class: 'link', onclick: () => removeMail(k, a) }, '外す')))
      : h('p', { class: 'sub' }, 'アドレスはまだありません（差出人で絞らずに読んでいます）'));
  }
  sumV('st-cats', `${s.categories.filter((c) => !c.hidden).length}個`);
  const lm = state.legacy.months;
  $('st-legacy-range').textContent = lm.length ? `${monthLabel(lm[0].month)}〜${monthLabel(lm[lm.length - 1].month)}` : '';
  sumV('st-legacy', `${lm.length}か月`);
  renderBase();
  renderTargets();
}

// ---------- メールの取り込み: 差出人のアドレス（settings.mail.payslip / tf。GASがこのアドレスのメールだけを読む） ----------
async function saveMails(fn) {
  const s = clone(state.settings);
  s.mail = s.mail || {};
  fn(s.mail);
  try {
    await saveSettingsAndRender(s, $('s-msg'));
  } catch (e) {
    $('s-msg').textContent = e.message;
  }
}
function addMail() {
  const k = $('s-mail-kind').value;
  const a = $('s-mail-addr').value.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(a)) { $('s-msg').textContent = 'メールアドレスを入れてください'; return; }
  $('s-mail-addr').value = '';
  saveMails((ml) => { ml[k] = [...new Set([...(ml[k] || []), a])]; });
}
function removeMail(k, a) {
  if (!confirm(`${a} を外しますか？`)) return;
  saveMails((ml) => { ml[k] = (ml[k] || []).filter((x) => x !== a); });
}

// ---------- 生活費の基本の額（変えた額は今月から。締めた月は変えない） ----------
const baseFrom = () => (closeOf(thisMonth()) ? C.addMonths(thisMonth(), 1) : thisMonth());
function baseRows() {
  const s = state.settings;
  const m = baseFrom();
  const lv = s.living || {};
  const bx = (s.savings && s.savings.bonusExtra) || C.BONUS_EXTRA;
  const frame = (key) => { const v = C.valueFrom(lv.routines && lv.routines[key], m); return v != null ? v : C.FRAME_DEFAULTS[key]; };
  const name = (key) => (C.livingItemDefs(s, m).find((x) => x.key === key) || {}).name;
  return [
    { key: 'aeon', name: '定期貯金（イオン）', sub: `毎月＋賞与の月（${bx.months.join('・')}月）`, value: C.routineAmount(s, 'aeon', m, planDeposit) || 0, bonus: bx.amount },
    { key: 'ufj', name: '積立貯金（UFJ）', sub: '毎月', value: C.routineAmount(s, 'ufj', m, planDeposit) || 0 },
    { key: 'living', name: name('living') || '生活費（人＋猫）', sub: '毎月（週の予算はこの額から）', value: frame('living') },
    { key: 'tobacco', name: 'タバコ', sub: `1箱×日数（${startDay()}日〜翌${startDay() - 1}日）`, value: C.tobaccoPrice(s, m) || 520, unit: '円' },
    { key: 'pocket', name: name('pocket') || '平日のお小遣い', sub: '毎月（外食など）', value: frame('pocket') },
  ];
}
function renderBase() {
  const m = baseFrom();
  $('s-base-note').textContent = `変えた額は${monthLabel(m)}から。締めた月は変えない`;
  fill($('s-base'), baseRows().map((r) => {
    const amt = h('input', { type: 'text', inputmode: 'numeric', value: String(r.value), 'aria-label': r.name });
    const bonus = r.bonus != null ? h('input', { type: 'text', inputmode: 'numeric', value: String(r.bonus), 'aria-label': '賞与の月の上乗せ' }) : null;
    return h('details', { class: 'srow' },
      h('summary', {}, h('span', { class: 'sl' }, h('b', {}, r.name), h('span', { class: 'sub' }, r.sub)),
        h('span', { class: 'sv num' }, r.bonus != null ? `${C.yen(r.value)}＋${C.yen(r.bonus)}` : `${C.yen(r.value)}${r.unit || ''}`)),
      h('div', { class: 'sbody' },
        h('div', { class: 'tbl form' },
          h('label', { class: 'tr' }, h('span', {}, r.key === 'tobacco' ? '1箱の値段' : r.bonus != null ? '毎月' : '金額'), amt),
          bonus ? h('label', { class: 'tr' }, h('span', {}, '賞与の月の上乗せ'), bonus) : null),
        h('button', { type: 'button', class: 'secondary full', onclick: () => saveBase(r.key, parseYen(amt.value), bonus ? parseYen(bonus.value) : null) }, '保存')));
  }));
}
async function saveBase(key, amount, bonus) {
  if (!(amount >= 0) || (bonus != null && !(bonus >= 0))) { $('s-msg').textContent = '金額を入れてください'; return; }
  const s = clone(state.settings);
  const m = baseFrom();
  const put = (list, rec) => (list || []).filter((p) => p.from < m).concat(rec);
  if (key === 'aeon' || key === 'ufj') {
    const sv = (s.savings = s.savings || {});
    sv.routines = sv.routines || {};
    let list = sv.routines[key] || [];
    // はじめて設定するときは、それより前の月の額を残す（前の月が変わらないように）
    if (!list.length) list = [{ from: '2000-01', amount: C.routineAmount(state.settings, key, C.addMonths(m, -1), planDeposit) || 0 }];
    sv.routines[key] = put(list, { from: m, amount: Math.round(amount) });
    if (bonus != null) sv.bonusExtra = { ...((sv.bonusExtra) || C.BONUS_EXTRA), amount: Math.round(bonus) };
  } else if (key === 'tobacco') {
    s.tobacco = s.tobacco || {};
    s.tobacco.prices = put(s.tobacco.prices, { from: m, price: Math.round(amount) });
  } else {
    s.living = s.living || {};
    s.living.routines = s.living.routines || {};
    s.living.routines[key] = put(s.living.routines[key], { from: m, amount: Math.round(amount) });
  }
  try {
    await saveSettingsAndRender(s, $('s-msg'));
  } catch (e) {
    $('s-msg').textContent = e.message;
  }
}

// =====================================================================
// バックアップの出力（Excel「家計簿」シートと同じ列の並びの xlsx をドライブへ）
// =====================================================================
// 数の内訳（[16000, 24000, ...]）を Excel と同じ「=16000+24000…」の数式にする
function partsCell(total, parts) {
  if (total == null) return null;
  const ps = (parts || []).filter((v) => v != null);
  if (ps.length >= 2) return { f: ps.map((v, i) => (i && v >= 0 ? `+${v}` : String(v))).join('') };
  return total;
}
// 1か月ぶんの行（列記号 → 値）。Excelの頃の月は元の入力値、アプリの月はアプリの画面と同じ額
function exportRowExcel(rec) {
  const o = {};
  if (!rec) return o;
  o.D = partsCell(rec.gross, rec.grossParts);
  o.E = partsCell(rec.net, rec.netParts);
  if (rec.budget) o.I = partsCell(rec.budget.total, rec.budget.parts);
  const map = { J: 'hairBody', K: 'water', L: 'gasElec', M: 'cardTF', N: 'cardUF', O: 'cardOKB', P: 'mortgage' };
  for (const [col, k] of Object.entries(map)) if (rec[k] != null) o[col] = rec[k];
  const memoCol = (col) => XL.colIndex(col) + 1;
  if (rec.aeon) {
    if (rec.aeon.deposit != null) o.S = rec.aeon.deposit;
    for (const it of (rec.aeon.items || []).filter((x) => x.col)) { o[it.col] = it.amount; if (it.memo) o[colOf(memoCol(it.col))] = it.memo; }
  }
  if (rec.ufj) {
    if (rec.ufj.deposit != null) o.AD = partsCell(rec.ufj.deposit, rec.ufj.depositParts);
    for (const it of (rec.ufj.items || []).filter((x) => x.col)) { o[it.col] = it.amount; if (it.memo) o[colOf(memoCol(it.col))] = it.memo; }
  }
  if (rec.rakuten) {
    if (rec.rakuten.deposit1) o.AM = rec.rakuten.deposit1;
    if (rec.rakuten.deposit2) o.AN = rec.rakuten.deposit2;
    if (rec.rakuten.profit) o.AO = rec.rakuten.profit;
  }
  // アプリで足した分（列が決まっていない）は、空いている列へ。空きがなければ最後の列にまとめる
  const put = (acc, colsOf) => {
    for (const it of ((rec[acc] && rec[acc].items) || []).filter((x) => !x.col)) {
      const cols = colsOf(it);
      const c = cols.find((x) => o[x] == null) || cols[cols.length - 1];
      const mc = colOf(memoCol(c));
      o[c] = (o[c] || 0) + it.amount;
      o[mc] = [o[mc], it.memo].filter(Boolean).join('・');
    }
  };
  put('aeon', (it) => (it.amount > 0 ? ['T', 'V'] : ['X', 'Z']));
  put('ufj', () => ['AE', 'AG', 'AI']);
  if (rec.notes && rec.notes.length) o.AT = rec.notes.map((n) => `${n.col}: ${n.text}`).join(' / ');
  return o;
}
// 給与明細がある月は、額面・手取を明細の値にする（立替経費精算は除く。2026-12-20 決定）。Excelの値は AT に残す
function slipFixCells(o, mm) {
  const s = cache.months.find((x) => x.month === mm);
  if (!s || !s.slipFix) return;
  const yen = (v) => v.toLocaleString('ja-JP');
  const parts = (k) => (s.slips || []).map((x) => C.slipIncome(x)[k]).filter((v) => v);
  const pg = parts('gross');
  const pn = parts('net');
  o.D = partsCell(s.gross, pg.length > 1 ? pg : null);
  o.E = partsCell(s.net, pn.length > 1 ? pn : null);
  const why = s.slipFix.reimburse ? `立替経費精算 ${yen(s.slipFix.reimburse)} を除いた` : '給与明細に合わせた';
  const note = `額面・手取: ${why}（Excelは ${yen(s.slipFix.gross)}／${yen(s.slipFix.net)}）`;
  o.AT = o.AT ? `${o.AT} / ${note}` : note;
}
function colOf(i) {
  let n = i + 1;
  let s = '';
  while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); }
  return s;
}
// 口座の動き（貯金の入金以外）を、Excelの「その他」の列（金額＋右隣の備考）に入れる。列が足りないぶんは最後の列にまとめる
function putItems(o, items, cols) {
  if (!items.length) return;
  const n = Math.min(items.length, cols.length);
  for (let i = 0; i < n; i++) {
    const group = i === n - 1 ? items.slice(i) : [items[i]];
    o[cols[i]] = group.reduce((t, x) => t + x.amount, 0);
    const memo = group.map((x) => x.memo).filter(Boolean).join('・');
    if (memo) o[colOf(XL.colIndex(cols[i]) + 1)] = memo;
  }
}
function exportRowApp(m) {
  const o = {};
  const inc = cache.months.find((x) => x.month === m);
  if (inc) {
    const p = inc.pay;
    if (inc.gross != null) o.D = p && p.salary && p.bonus && !p.mixed ? { f: `${p.salary}+${p.bonus}` } : inc.gross;
    if (inc.net != null) o.E = p && p.salaryNet && p.bonusNet ? { f: `${p.salaryNet}+${p.bonusNet}` } : inc.net;
  }
  const d = livingData(m);
  // 暫定予算の列（I）＝生活費枠（髪・整体のほか）。内訳を数式で
  const frame = d.frameRows.filter((f) => f.it.key !== 'hairBody').map((f) => f.amount);
  if (d.otherRec) frame.push(d.otherRec);
  const fsum = frame.reduce((t, v) => t + v, 0);
  if (frame.length) o.I = partsCell(fsum, frame.length >= 2 ? frame : null);
  const hb = d.frameRows.find((f) => f.it.key === 'hairBody');
  if (hb) o.J = hb.amount;
  const fx = { water: 'K', gasElec: 'L', cardTF: 'M', cardUF: 'N', cardOKB: 'O', mortgage: 'P' };
  for (const r of d.fixedRows) if (fx[r.it.key]) o[fx[r.it.key]] = r.v.amount || 0;
  // Excelに列のない項目（自分で足した「必ず払うもの」・現金枠）は AS 列に合計、AT 列に内訳
  const extra = [...d.fixedRows.filter((r) => !fx[r.it.key]).map((r) => [r.it.name, r.v.amount || 0]), ...d.cashRows.map((f) => [f.it.name, f.amount])].filter(([, v]) => v);
  if (extra.length) { o.AS = extra.reduce((t, [, v]) => t + v, 0); o.AT = extra.map(([n, v]) => `${n} ${C.yen(v)}`).join('・'); }
  for (const x of d.sv) { if (x.account === 'aeon') o.S = x.amount; if (x.account === 'ufj') o.AD = x.amount; }
  const its = (acc) => (d.sumL.items || []).filter((x) => x.account === acc && x.amount);
  const aeon = its('aeon');
  putItems(o, aeon.filter((x) => x.amount > 0), ['T', 'V']);
  putItems(o, aeon.filter((x) => x.amount < 0), ['X', 'Z']);
  putItems(o, its('ufj'), ['AE', 'AG', 'AI']);
  for (const x of its('rakuten')) { const col = x.kind === 'internal' ? (o.AM == null ? 'AM' : 'AN') : 'AO'; o[col] = (o[col] || 0) + x.amount; }
  return o;
}
function buildBackupSheets() {
  const s = state.settings;
  const start = s.ledgerStartMonth || '9999-12';
  const legacy = new Map(((state.legacy && state.legacy.months) || []).map((r) => [r.month, r]));
  const appMonths = new Set([...state.ledger.map((e) => e.month), ...cache.months.map((x) => x.month)].filter((mm) => mm && mm >= start));
  const plans = ((state.plans && state.plans.months) || []).map((r) => r.month);
  const allM = [...legacy.keys(), ...appMonths, ...plans].sort();
  const y0 = Number(allM[0].slice(0, 4));
  const y1 = Number(allM[allM.length - 1].slice(0, 4));
  const S = XL.STYLE;
  const H = (v) => ({ v, s: S.head });
  const rows = [];
  const put = (row, col, v) => { row[XL.colIndex(col)] = v; };
  // 見出し（Excelの1〜3行目と同じ）
  const r1 = [], r2 = [], r3 = [];
  for (const [c, v] of Object.entries({ B: '年収管理', H: '家計簿管理（支払）', R: '貯蓄管理（イオン銀行）', AC: '積立貯金（UFJ）', AL: '楽天証券', AM: '入金1', AN: '入金2', AO: '利益確定', AQ: '資産合計', AS: 'アプリで足した項目' })) put(r1, c, H(v));
  for (const [c, v] of Object.entries({ B: '年', C: '月', D: '額面', E: '手取', F: '％', H: '生活費合計', I: '暫定予算\nタバコ/小遣い/猫/食費', J: '髪/整体', K: '水道', L: 'ガス・電気', M: 'クレカ（TF)', N: 'クレカ(UF)', O: 'クレカ（OKB)', P: '住宅ローン', R: '口座残高', S: '定期貯金', T: 'その他収入1', U: 'その他収入1', V: 'その他収入2', W: 'その他収入2', X: 'その他支出1', Y: 'その他支出1', Z: 'その他支出2', AA: 'その他支出2', AC: '口座残高', AD: '定期貯金', AE: 'その他支出1', AF: 'その他支出1', AG: 'その他支出1', AH: 'その他支出1', AI: 'その他支出2', AJ: 'その他支出2', AL: '口座残高', AS: '金額', AT: '内訳・メモ' })) put(r2, c, H(v));
  for (const [c, v] of Object.entries({ C: '※振込月', H: '26日', K: '26日', L: '翌10日', M: '翌2日', N: '翌12日', O: '翌12日', P: '16日', T: '収入', U: '備考', V: '収入', W: '備考', X: '支出', Y: '備考', Z: '支出', AA: '備考', AE: '支出', AF: '備考', AG: '支出', AH: '備考', AI: '支出', AJ: '備考' })) put(r3, c, H(v));
  rows.push(r1, r2, r3);
  let prev = null; // 前の月の行番号（残高の数式に使う）
  for (let y = y0; y <= y1; y++) {
    const first = rows.length + 1;
    for (let i = 1; i <= 12; i++) {
      const mm = C.ym(y, i);
      const r = rows.length + 1;
      const o = mm < start ? exportRowExcel(legacy.get(mm)) : exportRowApp(mm);
      if (mm < start) slipFixCells(o, mm);
      const row = [];
      put(row, 'B', { v: y, s: S.plain });
      put(row, 'C', `${i}月`);
      for (const [c, v] of Object.entries(o)) if (v != null && v !== '') put(row, c, v);
      put(row, 'F', { f: `IF(OR(N(D${r})=0,N(E${r})=0),"",E${r}/D${r})`, s: S.pct });
      put(row, 'H', { f: `SUM(I${r}:P${r})+S${r}+AD${r}+AS${r}`, s: S.num });
      put(row, 'R', { f: `${prev ? `R${prev}+` : ''}S${r}+T${r}+V${r}+X${r}+Z${r}`, s: S.num });
      put(row, 'AC', { f: `SUM(AD${r}:AJ${r})${prev ? `+AC${prev}` : ''}`, s: S.num });
      put(row, 'AL', { f: `${prev ? `AL${prev}+` : ''}AM${r}+AO${r}+AN${r}`, s: S.num });
      put(row, 'AQ', { f: `R${r}+AC${r}+AL${r}`, s: S.num });
      if (mm >= start && mm > thisMonth()) put(row, 'AU', { v: '予定', s: S.gray });
      rows.push(row);
      prev = r;
    }
    const last = rows.length;
    const r = last + 1;
    const sumRow = [];
    put(sumRow, 'B', { v: y, s: S.sumText });
    put(sumRow, 'C', { v: '合計', s: S.sumText });
    for (const c of ['D', 'E', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O', 'P', 'AD', 'AE', 'AG', 'AI', 'AS']) put(sumRow, c, { f: `SUM(${c}${first}:${c}${last})`, s: S.sumNum });
    put(sumRow, 'F', { f: `IF(OR(N(D${r})=0,N(E${r})=0),"",E${r}/D${r})`, s: S.pct });
    put(sumRow, 'S', { v: '年間貯金額', s: S.sumText });
    put(sumRow, 'T', { f: `SUM(S${first}:S${last},T${first}:T${last},Z${first}:Z${last},V${first}:V${last},X${first}:X${last})`, s: S.sumNum });
    rows.push(sumRow);
  }
  const widths = [];
  widths[0] = 2.6; widths[1] = 5.8; widths[2] = 8.7; widths[3] = 12.3; widths[4] = 12; widths[5] = 7; widths[6] = 1.6;
  for (let i = 7; i <= 42; i++) widths[i] = 12.6;
  for (const c of ['Q', 'AB', 'AK', 'AP', 'AR']) widths[XL.colIndex(c)] = 1.6;
  widths[XL.colIndex('AT')] = 40;
  // 2枚目: アプリの記録（全部）
  const TYPE = { expense: '支出', income: '収入', transfer: '振替', deposit: '貯金の入金' };
  const led = [...state.ledger].sort((a, b) => (a.date + (a.createdAt || '')).localeCompare(b.date + (b.createdAt || '')));
  const rows2 = [['日付', '会計月', '種類', 'カテゴリ', '口座', '金額', 'メモ', '状態'].map(H),
    ...led.map((e) => [e.date, e.month, TYPE[e.type] || e.type, e.category || '', accountName(e.account), e.amount, e.memo || '', (e.status || 'actual') === 'actual' ? '' : '予定'])];
  // 3枚目: 給与明細（取り込んだ全部。金額は明細そのまま、立替経費精算も内訳に残す）
  const KIND = { salary: '給料', bonus: '賞与' };
  const items = (list) => (list || []).map((x) => `${x.name} ${x.amount.toLocaleString('ja-JP')}`).join(' / ');
  const slips = [...((state.payslips && state.payslips.slips) || [])].sort((a, b) => (a.payDate || '').localeCompare(b.payDate || '') || a.kind.localeCompare(b.kind));
  const rows3 = [['支給日', '支給の会計月', '種類', '表題の月', '総支給額', '控除計', '差引支給額', '支給の内訳', '控除の内訳', 'ファイル名'].map(H),
    ...slips.map((s) => [s.payDate || '', s.payMonth || '', KIND[s.kind] || s.kind, s.titleMonth || '', s.gross, s.deductTotal, s.net, items(s.pay), items(s.deduct), s.file || ''])];
  // 4枚目: クレカの請求（メールから取り込んだ全部）
  const bills = [...((state.bills && state.bills.bills) || [])].sort((a, b) => (a.payDate || '').localeCompare(b.payDate || ''));
  const KNOWN = new Set(['key', 'card', 'payDate', 'month', 'amount', 'mailDate', 'msgId']);
  const rows4 = [['カード', '支払日', '会計月', '請求額', 'メールの日時', 'そのほか'].map(H),
    ...bills.map((b) => {
      const rest = Object.fromEntries(Object.entries(b).filter(([k]) => !KNOWN.has(k)));
      return [(C.BILL_CARDS[b.card] && C.BILL_CARDS[b.card].name) || b.card, b.payDate || '', b.month || '', b.amount, (b.mailDate || '').replace('T', ' ').slice(0, 16), Object.keys(rest).length ? JSON.stringify(rest) : ''];
    })];
  // 5枚目: 設定（口座・カテゴリ・そのほか全部。そのほかは「項目の場所 → 値」で1行ずつ）
  const st = state.settings || {};
  const rows5 = [['区分', '項目', '値'].map(H)];
  for (const a of st.accounts || []) rows5.push(['口座', a.name, `id=${a.id}${a.inTotal ? '・資産に数える' : ''}`]);
  for (const c of st.categories || []) rows5.push(['カテゴリ', c.name, c.group || '']);
  const flat = (v, path) => {
    if (v && typeof v === 'object') {
      const ent = Array.isArray(v) ? v.map((x, i) => [String(i + 1), x]) : Object.entries(v);
      if (!ent.length) rows5.push(['設定', path, '']);
      for (const [k, x] of ent) flat(x, path ? `${path}.${k}` : k);
    } else rows5.push(['設定', path, v == null ? '' : typeof v === 'boolean' ? (v ? 'はい' : 'いいえ') : v]);
  };
  for (const [k, v] of Object.entries(st)) if (k !== 'accounts' && k !== 'categories') flat(v, k);
  return [
    { name: '家計簿', rows, cols: widths, freeze: 'D4' },
    { name: '記録（アプリ）', rows: rows2, cols: [12, 9, 10, 16, 14, 12, 30, 6], freeze: 'A2' },
    { name: '給与明細', rows: rows3, cols: [12, 10, 6, 9, 12, 12, 12, 60, 60, 40], freeze: 'A2' },
    { name: 'クレカの請求', rows: rows4, cols: [18, 12, 9, 12, 17, 30], freeze: 'A2' },
    { name: '設定', rows: rows5, cols: [9, 40, 40], freeze: 'A2' },
  ];
}
async function exportBackup() {
  const btn = $('s-export');
  const msg = $('s-export-msg');
  btn.disabled = true;
  msg.textContent = '作成中…';
  try {
    const bytes = XL.buildXlsx(buildBackupSheets());
    const backup = await D.ensureFolder(state.folders.root, 'backup');
    const out = await D.ensureFolder(backup, '出力');
    // 置き場所: backup/出力/YYYY/MMDD_家計簿.xlsx（同じ日にもう一度出すと、その日のファイルを新しくする）
    const t = new Date();
    const p = (n) => String(n).padStart(2, '0');
    const year = await D.ensureFolder(out, String(t.getFullYear()));
    const name = `${p(t.getMonth() + 1)}${p(t.getDate())}_家計簿.xlsx`;
    await D.writeBytes(year, name, bytes, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    msg.textContent = `出力しました: 家計簿アプリ / backup / 出力 / ${t.getFullYear()} / ${name}`;
  } catch (e) {
    msg.textContent = `出力できませんでした: ${e.message}`;
  } finally {
    btn.disabled = false;
  }
}

// ---------- 貯金・積立のシミュレーション（今のペース、口座ごと） ----------
const simUi = { age: null };
function birthDate() { return (state.settings.savings && state.settings.savings.birthDate) || ''; }
function ageAt(birth, y, mo = 12, d = 31) {
  const [by, bm, bd] = birth.split('-').map(Number);
  return y - by - (mo < bm || (mo === bm && d < bd) ? 1 : 0);
}
function renderTargets() {
  const s = state.settings;
  const m = thisMonth();
  const birth = birthDate();
  const td0 = today();
  const nowAge = birth ? ageAt(birth, Number(td0.slice(0, 4)), Number(td0.slice(5, 7)), Number(td0.slice(8))) : null;
  $('s-birth-view').textContent = birth ? `${birth.replace(/-0?/g, '/')}（今 ${nowAge}歳）` : '未設定';
  $('s-birth').value = birth;
  // 今の残高（今月の貯金で、まだ入れていない分も含む）
  const book = cache.sb.book || {};
  const ids = C.ROUTINE_ACCOUNTS.map((x) => x.account);
  const others = Object.keys(book).filter((id) => !ids.includes(id) && book[id]);
  const start = {};
  for (const id of [...ids, ...others]) start[id] = book[id] || 0;
  const y0 = Number(m.slice(0, 4));
  const maxAge = Math.max(65, (simUi.age || 0));
  const toYear = birth ? Number(birth.slice(0, 4)) + maxAge : y0 + 30;
  const rows = C.simulateAccounts({ settings: s }, m, start, toYear, planDeposit);
  const nx = rows.find((r) => r.year === String(y0 + 1)) || rows[0];
  const later = rows.find((r) => r.year === String(y0 + 3)) || nx;
  // 今の表（口座｜今｜1年で貯める）
  const per = (id) => {
    const vals = rows.filter((r) => Number(r.year) > y0).slice(0, 3).map((r) => [r.year, r.saving[id]]);
    const steady = later.saving[id];
    const diff = vals.filter(([, v]) => v !== steady);
    return { steady, note: diff.map(([yy, v]) => `${yy}年 ${C.yen(v)}`).join('・') };
  };
  const nameOf = (id) => (C.ROUTINE_ACCOUNTS.find((x) => x.account === id) || {}).name;
  const out = [row('th', td(''), tn('今（今月の貯金を含む）'), tn('1年で貯める'))];
  let steadyTotal = 0;
  for (const id of ids) {
    const p = per(id);
    steadyTotal += p.steady;
    out.push(row('', h('span', {}, h('b', {}, brandOf(id).short), h('span', { class: 'sub lsub' }, nameOf(id))), tn(C.yen(start[id])),
      h('span', { class: 'num' }, C.yen(p.steady), p.note ? h('span', { class: 'sub lsub' }, p.note) : null)));
  }
  for (const id of others) out.push(row('', h('span', {}, h('b', {}, brandOf(id).short), h('span', { class: 'sub lsub' }, 'そのまま')), tn(C.yen(start[id])), tn('—', 'muted')));
  out.push(row('sum', td('総合計'), tn(C.yen(Object.values(start).reduce((t, v) => t + v, 0))), tn(C.yen(steadyTotal))));
  $('s-sim-now').replaceChildren(...out);
  // 年齢を入れたとき
  const age = simUi.age || 60;
  $('s-age').value = String(age);
  const ay = birth ? Number(birth.slice(0, 4)) + age : null;
  const at = ay && rows.find((r) => r.year === String(ay));
  $('s-age-when').textContent = birth ? `歳のとき（${ay}年末）` : '歳のとき（生年月日を入れてください）';
  if (!at) {
    $('s-sim-at').replaceChildren(h('p', { class: 'sub' }, birth && ay < y0 ? 'もう過ぎた年齢です' : ''));
  } else {
    $('s-sim-at').replaceChildren(
      ...[...ids, ...others].map((id) => row('', td(brandOf(id).short), tn(C.yen(at.balance[id]), 'fc'))),
      row('sum big-sum', td('総合計'), tn(C.yen(at.total), 'fc')));
  }
  const man = (v) => (v % 10000 === 0 ? `${v / 10000}万` : C.yen(v));
  const bx = (s.savings && s.savings.bonusExtra) || C.BONUS_EXTRA;
  $('s-target-note').textContent = `今の残高に、口座ごとの年の貯金額（Excelの予定がある月はその額、そのあとは月々の額＋賞与の月${bx.months.join('・')}月の${man(bx.amount)}）を足していく。取り崩し・運用の増減は入れない`;
  // 年齢ごと（40歳から5歳きざみ）
  const ages = [];
  if (birth) for (let a = Math.ceil((nowAge + 1) / 5) * 5; a <= 65; a += 5) ages.push(a);
  fill($('s-target'), row('th', td('年齢'), tn(brandOf('aeon').short), tn(brandOf('ufj').short), tn('総合計')),
    ages.map((a) => rows.find((r) => r.year === String(Number(birth.slice(0, 4)) + a))).filter(Boolean).map((r) => row('',
      h('span', {}, `${Number(r.year) - Number(birth.slice(0, 4))}歳`, h('span', { class: 'sub lsub' }, `${r.year}年`)),
      tn(C.yen(r.balance.aeon || 0), 'fc'), tn(C.yen(r.balance.ufj || 0), 'fc'), h('span', { class: 'num fc' }, h('b', {}, C.yen(r.total))))));
}
async function saveBirth() {
  const v = $('s-birth').value;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) { $('s-msg').textContent = '生年月日を入れてください'; return; }
  const s = clone(state.settings);
  s.savings = { ...(s.savings || {}), birthDate: v };
  try {
    await saveSettingsAndRender(s, $('s-msg'));
  } catch (e) {
    $('s-msg').textContent = e.message;
  }
}

function renderCats() {
  fill($('s-cats'), ['living', 'special', 'income'].map((g) => h('div', { class: 'catgroup' },
    h('div', { class: 'sub' }, GROUP_LABEL[g]),
    h('div', { class: 'checks' }, draftCats.filter((c) => c.group === g).map((c) => h('label', { class: 'check' },
      h('input', { type: 'checkbox', checked: !c.hidden, onchange: (ev) => { if (ev.target.checked) delete c.hidden; else c.hidden = true; } }),
      c.name))))));
}

async function saveCats() {
  const s = clone(state.settings);
  s.categories = clone(draftCats);
  try {
    await saveSettingsAndRender(s, $('s-msg'));
  } catch (e) {
    $('s-msg').textContent = e.message;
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
  for (const b of document.querySelectorAll('.reload')) b.addEventListener('click', () => (D.loadToken() ? reload() : D.login({ silent: D.signedInBefore() })));
  for (const b of document.querySelectorAll('[data-back]')) b.addEventListener('click', () => setView(b.dataset.back));
  $('btn-logout').addEventListener('click', () => { D.logout(); show('screen-login'); });
  for (const b of document.querySelectorAll('.tabs button')) b.addEventListener('click', () => setView(b.dataset.view));
  // 生活費の画面の＋は「項目を追加」。ほかの画面は記録
  $('fab').addEventListener('click', () => (ui.view === 'living' ? openItem(null, ui.lvMonth < ledgerStart() ? thisMonth() : ui.lvMonth) : openEntry(null)));
  for (const b of document.querySelectorAll('[data-goto]')) b.addEventListener('click', () => setView(b.dataset.goto));
  $('i-pay-save').addEventListener('click', saveItemPay);
  $('i-shot-btn').addEventListener('click', () => $('i-shot-file').click());
  $('i-shot-file').addEventListener('change', (ev) => readShots(ev.target.files));
  $('i-bill-save').addEventListener('click', saveBillReimburse);
  $('i-pay-amount').addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); saveItemPay(); } });
  $('home-inbox').addEventListener('click', () => alert('確認待ちの画面は段階3で作ります'));

  $('lv-prev').addEventListener('click', () => { ui.lvMonth = C.addMonths(ui.lvMonth, -1); renderLiving(); });
  $('lv-next').addEventListener('click', () => { ui.lvMonth = C.addMonths(ui.lvMonth, 1); renderLiving(); });
  $('lv-close').addEventListener('click', () => openClose(ui.lvMonth));
  $('c-save').addEventListener('click', saveClose);
  $('c-undo').addEventListener('click', undoClose);
  $('c-cancel').addEventListener('click', () => $('close-dialog').close());
  $('sv-hero').addEventListener('click', openHistory);
  $('sy-prev').addEventListener('click', () => { svUi.syYear = String(Number(svUi.syYear) - 1); renderSavingYear(); });
  $('sy-next').addEventListener('click', () => { svUi.syYear = String(Number(svUi.syYear) + 1); renderSavingYear(); });
  $('hs-prev').addEventListener('click', () => { svUi.hsYear = String(Number(svUi.hsYear) - 1); renderHistory(); });
  $('hs-next').addEventListener('click', () => { svUi.hsYear = String(Number(svUi.hsYear) + 1); renderHistory(); });
  $('bk-prev').addEventListener('click', () => bankStep(-1));
  $('bk-next').addEventListener('click', () => bankStep(1));
  for (const b of $('bk-mode').querySelectorAll('button')) b.addEventListener('click', () => { svUi.bkMode = b.dataset.mode; renderBank(); });
  $('ac-prev').addEventListener('click', () => { svUi.acYear -= 1; renderAcct(); });
  $('ac-next').addEventListener('click', () => { svUi.acYear += 1; renderAcct(); });
  $('ac-add').addEventListener('click', () => openAccount(svUi.acct));
  for (const b of $('fx-goal').querySelectorAll('button')) b.addEventListener('click', () => setFixGoal(!!b.dataset.ex));
  $('bk-add').addEventListener('click', () => openAccount(svUi.bank));
  for (const p of ['in']) {
    for (const b of $(`${p}-mode`).querySelectorAll('button')) b.addEventListener('click', () => { ui[`${p}Mode`] = b.dataset.mode; setMode(p, b.dataset.mode); });
  }
  for (const b of $('in-view').querySelectorAll('button')) b.addEventListener('click', () => { ui.inView = b.dataset.v; renderIncome(); });
  $('in-prev').addEventListener('click', () => { ui.inYear = String(Number(ui.inYear) - 1); renderIncome(); });
  $('in-next').addEventListener('click', () => { ui.inYear = String(Number(ui.inYear) + 1); renderIncome(); });

  // 生活費の項目
  for (const b of $('i-scope').querySelectorAll('button')) b.addEventListener('click', () => setScope(b.dataset.scope));
  $('item-form').addEventListener('submit', saveItem);
  $('i-cancel').addEventListener('click', () => $('item-dialog').close());
  $('fx-del').addEventListener('click', deleteFix);
  $('a-date').addEventListener('change', renderMoveMonth);
  $('a-past').addEventListener('change', () => { if ($('a-past').value) $('a-name').value = $('a-past').value; $('a-past').value = ''; });
  $('fx-cancel').addEventListener('click', () => $('fix-dialog').close());
  $('fix-form').addEventListener('submit', (ev) => { ev.preventDefault(); saveFix(); });
  $('i-reset').addEventListener('click', resetItem);
  $('i-delete').addEventListener('click', deleteItem);

  // 口座
  for (const b of $('a-kind').querySelectorAll('button')) b.addEventListener('click', () => setAccKind(b.dataset.kind));
  $('a-close').addEventListener('click', () => $('acc-dialog').close());
  $('a-save').addEventListener('click', saveAccountMove);
  $('a-legacy-add').addEventListener('click', addLegacyPending);

  // 記録
  for (const b of $('e-type').querySelectorAll('button')) b.addEventListener('click', () => setType(b.dataset.type));
  $('e-account').addEventListener('change', () => { $('e-account').dataset.touched = '1'; updateRoute(); });
  $('e-to').addEventListener('change', updateRoute);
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

  // 設定
  $('s-mail-add').addEventListener('click', addMail);
  $('use-form').addEventListener('submit', saveUse);
  $('u-close').addEventListener('click', () => $('use-dialog').close());
  $('s-export').addEventListener('click', exportBackup);
  $('s-birth-save').addEventListener('click', saveBirth);
  $('s-age').addEventListener('change', () => { const a = Math.round(parseYen($('s-age').value)); if (a > 0 && a < 120) simUi.age = a; renderTargets(); });
  $('s-slip-files').addEventListener('change', importPickedSlips);
  $('s-slip-forget').addEventListener('click', () => { localStorage.removeItem(PW_KEY); renderSettings(); });
  $('sl-close').addEventListener('click', () => $('slip-dialog').close());
  $('s-save-cats').addEventListener('click', saveCats);
  $('s-cat-add').addEventListener('click', () => {
    const name = $('s-cat-name').value.trim();
    if (!name) return;
    if (draftCats.some((c) => c.name === name)) {
      $('s-msg').textContent = '同じ名前の項目があります';
      return;
    }
    draftCats.push({ name, group: $('s-cat-group').value });
    $('s-cat-name').value = '';
    renderCats();
  });
  $('setup-files').addEventListener('change', importSetup);
  $('s-reimport').addEventListener('change', reimport);

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
}

bind();
start().catch(handleError);
