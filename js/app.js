// 画面の制御。計算は calc.js、ドライブの読み書きは store.js / drive.js。
import * as C from './calc.js';
import * as D from './drive.js';
import { state, load, isSetUp, saveEntries, saveSettings, importFile, importTargets } from './store.js';

const $ = (id) => document.getElementById(id);
const yen = (n) => '¥' + C.yen(n);
const VIEWS = { home: 'ホーム', monthly: '月次表', list: '取引', settings: '設定' };
let currentView = 'home';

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

function today() {
  return C.todayLocal();
}

function thisMonth() {
  return C.accountingMonth(today(), (state.settings && state.settings.monthStartDay) || 15);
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
      // 前にログイン済みなら、画面を出さずにログインし直す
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
  currentView = v;
  for (const k of Object.keys(VIEWS)) $('view-' + k).hidden = k !== v;
  for (const b of document.querySelectorAll('.tabs button')) b.classList.toggle('active', b.dataset.view === v);
  $('view-title').textContent = VIEWS[v];
  $('fab').hidden = v === 'settings';
  window.scrollTo(0, 0);
}

function renderAll() {
  renderHome();
  renderMonthly();
  renderListFilters();
  renderList();
  renderSettings();
}

// ---------- ホーム ----------
function renderHome() {
  const s = state.settings;
  const month = thisMonth();
  const ctx = { legacy: state.legacy, ledger: state.ledger, settings: s };
  const { balance } = C.currentBalances(ctx);
  const total = C.assetTotal(balance, s);
  const prev = C.balancesAtMonthEnd(ctx, C.addMonths(month, -1));
  const prevTotal = C.assetTotal(prev, s);
  $('home-total').textContent = yen(total);
  const diff = total - prevTotal;
  $('home-total-diff').textContent = `前月末（${monthLabel(C.addMonths(month, -1))}）から ${diff === 0 ? '±' : diff > 0 ? '+' : '−'}${C.yen(Math.abs(diff))}`;
  $('home-accounts').replaceChildren(
    ...s.accounts.filter((a) => a.inTotal).map((a) => h('div', { class: 'acc' }, h('span', {}, a.name), h('span', { class: 'num' }, yen(balance[a.id] || 0)))),
  );

  // 確認待ち（段階3で確認画面を作る）
  $('home-inbox').hidden = !state.inboxCount;
  $('home-inbox').textContent = `確認待ち ${state.inboxCount}件`;

  // 今月あと使えるお金
  const b = C.budgetStatus(s, state.ledger, month);
  $('home-budget-label').textContent = `今月あと使えるお金（${monthLabel(month)}分）`;
  $('home-budget').textContent = yen(b.remaining);
  $('home-budget').classList.toggle('over', b.remaining < 0);
  const ratio = b.total > 0 ? Math.max(0, Math.min(1, b.remaining / b.total)) : 0;
  $('home-budget-meter').style.width = (ratio * 100).toFixed(1) + '%';
  $('home-budget-meter-wrap').setAttribute('aria-label', `予算の残り ${Math.round(ratio * 100)}%`);
  $('home-budget-meter-wrap').setAttribute('role', 'img');
  const end = accountingMonthEnd(month);
  const daysLeft = Math.max(0, Math.round((new Date(end) - new Date(today())) / 86400000) + 1);
  $('home-budget-sub').textContent = `予算 ${yen(b.total)}（${b.cats.join('・')}）のうち ${yen(b.spent)} 使用 ・ ${monthLabel(month)}分は ${end.slice(5).replace('-', '/')} まで（あと${daysLeft}日）`;

  // 今月の支出（カテゴリ別の横棒。1系列なので1色・金額を直接表示）
  $('home-chart-title').textContent = `今月の支出（${monthLabel(month)}分）`;
  const rows = C.monthSpending(state.ledger, month);
  const chart = $('home-chart');
  if (!rows.length) {
    chart.replaceChildren(h('p', { class: 'muted small' }, 'まだ今月の記録はありません。右下の＋から記録できます。'));
  } else {
    const max = rows[0].amount;
    const sumAll = rows.reduce((a, r) => a + r.amount, 0);
    chart.replaceChildren(
      ...rows.map((r) => h('div', { class: 'hbar', title: `${r.category}: ${yen(r.amount)}（${Math.round((r.amount / sumAll) * 100)}%）` },
        h('span', { class: 'cat' }, r.category),
        h('span', { class: 'track' }, h('span', { class: 'fill', style: `width:${Math.max(2, (r.amount / max) * 100).toFixed(1)}%` })),
        h('span', { class: 'num' }, yen(r.amount)))),
      h('div', { class: 'hbar total' }, h('span', { class: 'cat' }, '合計'), h('span', {}), h('span', { class: 'num' }, yen(sumAll))),
    );
  }
}

function accountingMonthEnd(month) {
  const start = (state.settings && state.settings.monthStartDay) || 15;
  const next = C.addMonths(month, 1);
  return `${next}-${String(start - 1).padStart(2, '0')}`;
}

// ---------- 月次表 ----------
function renderMonthly() {
  const s = state.settings;
  const months = C.buildMonthly({ legacy: state.legacy, plans: state.plans, ledger: state.ledger, settings: s });
  const years = C.yearTotals(months);
  const cur = thisMonth();
  const box = $('monthly');
  box.replaceChildren();
  for (const y of [...years].reverse()) {
    const ms = months.filter((m) => m.month.startsWith(y.year)).reverse();
    const head = h('tr', {},
      h('th', {}, '月'), h('th', { class: 'wide' }, '額面'), h('th', {}, '手取'), h('th', {}, '生活費'), h('th', { class: 'wide' }, '貯金'),
      h('th', { class: 'wide' }, 'イオン'), h('th', { class: 'wide' }, 'UFJ'), h('th', { class: 'wide' }, '楽天'), h('th', {}, '資産合計'));
    const body = [];
    for (const m of ms) {
      const tr = h('tr', { class: `mrow ${m.kind}${m.month === cur ? ' current' : ''}`, tabindex: '0' },
        h('td', {}, `${Number(m.month.slice(5))}月`, m.kind === 'planned' ? h('small', {}, ' 予定') : null),
        h('td', { class: 'wide num' }, m.gross == null ? '—' : C.yen(m.gross)),
        h('td', { class: 'num' }, m.net == null ? '—' : C.yen(m.net)),
        h('td', { class: 'num' }, m.hasLiving ? C.yen(m.living) : '—'),
        h('td', { class: 'wide num' }, m.hasLiving ? C.yen(m.saving.aeon + m.saving.ufj) : '—'),
        h('td', { class: 'wide num' }, C.yen(m.balance.aeon)),
        h('td', { class: 'wide num' }, C.yen(m.balance.ufj)),
        h('td', { class: 'wide num' }, C.yen(m.balance.rakuten)),
        h('td', { class: 'num' }, C.yen(m.total)));
      const detail = h('tr', { class: 'mdetail', hidden: true }, h('td', { colspan: '9' }, monthDetail(m)));
      const toggle = () => { detail.hidden = !detail.hidden; tr.classList.toggle('open', !detail.hidden); };
      tr.addEventListener('click', toggle);
      tr.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } });
      body.push(tr, detail);
    }
    const sumLine = `額面 ${y.gross ? C.yen(y.gross) : '—'} ・ 手取 ${y.hasNet ? C.yen(y.net) : '—'}${y.hasNet && y.gross ? `（${((y.net / y.gross) * 100).toFixed(1)}%）` : ''} ・ 生活費 ${y.hasLiving ? C.yen(y.living) : '—'}`;
    const det = h('details', { class: 'year card', open: y.year === cur.slice(0, 4) ? true : null },
      h('summary', {}, h('b', {}, `${y.year}年`, y.planned ? h('small', {}, '（予定を含む）') : null), h('span', { class: 'muted small' }, sumLine)),
      h('table', { class: 'mtable' }, h('thead', {}, head), h('tbody', {}, body)));
    box.append(det);
  }
}

function monthDetail(m) {
  const parts = [];
  parts.push(h('div', {}, `額面 ${m.gross == null ? '—' : yen(m.gross)} ／ 手取 ${m.net == null ? '—' : yen(m.net)}${m.gross && m.net ? `（${((m.net / m.gross) * 100).toFixed(1)}%）` : ''}`));
  const cats = Object.entries(m.byCat).sort((a, b) => b[1] - a[1]);
  if (cats.length) parts.push(h('div', { class: 'kv' }, ...cats.map(([k, v]) => h('span', {}, `${k} ${C.yen(v)}`))));
  if (m.saving.aeon || m.saving.ufj) parts.push(h('div', {}, `貯金: イオン ${C.yen(m.saving.aeon)} ／ UFJ積立 ${C.yen(m.saving.ufj)}`));
  if (m.items.length) {
    parts.push(h('div', { class: 'kv' }, ...m.items.map((i) => h('span', {}, `${accountName(i.account)}: ${i.memo || '（備考なし）'} ${i.amount >= 0 ? '+' : '−'}${C.yen(Math.abs(i.amount))}`))));
  }
  parts.push(h('div', { class: 'muted' }, `月末残高${m.kind === 'planned' ? '（見込み）' : ''}: イオン ${C.yen(m.balance.aeon)} ／ UFJ ${C.yen(m.balance.ufj)} ／ 楽天(元本) ${C.yen(m.balance.rakuten)}`));
  return h('div', { class: 'detail' }, parts);
}

// ---------- 取引一覧 ----------
function renderListFilters() {
  const fm = $('f-month');
  const keep = fm.value;
  const months = [...new Set(state.ledger.map((e) => e.month))].sort().reverse();
  fm.replaceChildren(h('option', { value: '' }, 'すべての月'), ...months.map((m) => h('option', { value: m }, monthLabel(m) + '分')));
  fm.value = months.includes(keep) ? keep : '';
  const fa = $('f-account');
  const keepA = fa.value;
  fa.replaceChildren(h('option', { value: '' }, 'すべての口座'), ...state.settings.accounts.map((a) => h('option', { value: a.id }, a.name)));
  fa.value = keepA;
}

function renderList() {
  const q = $('f-q').value.trim().toLowerCase();
  const fm = $('f-month').value;
  const fa = $('f-account').value;
  const byTransfer = new Map();
  for (const e of state.ledger) if (e.transferId) (byTransfer.get(e.transferId) || byTransfer.set(e.transferId, []).get(e.transferId)).push(e);

  let list = state.ledger.filter((e) => {
    if (fm && e.month !== fm) return false;
    if (e.transferId) {
      const pair = byTransfer.get(e.transferId) || [];
      if (fa && !pair.some((x) => x.account === fa)) return false;
      if (!fa && e.amount > 0 && pair.length === 2) return false; // 振替は出金側の1行だけ表示
      if (fa && e.account !== fa) return false;
    } else if (fa && e.account !== fa) return false;
    if (q && !`${e.memo} ${e.category}`.toLowerCase().includes(q)) return false;
    return true;
  });
  list = list.sort((a, b) => (b.date + b.createdAt).localeCompare(a.date + a.createdAt));

  const ul = $('list');
  if (!list.length) {
    ul.replaceChildren(h('li', { class: 'empty muted' }, state.ledger.length ? '条件に合う取引はありません' : 'まだ取引はありません。右下の＋から記録できます。'));
  } else {
    ul.replaceChildren(...list.map((e) => {
      let title = e.memo || e.category;
      let sub = `${e.category}${e.memo ? '' : ''} ・ ${accountName(e.account)}`;
      if (e.type === 'transfer') {
        const pair = (byTransfer.get(e.transferId) || []).find((x) => x !== e);
        const from = e.amount < 0 ? e : pair;
        const to = e.amount < 0 ? pair : e;
        title = e.memo || '振替';
        sub = `振替 ・ ${accountName(from && from.account)} → ${accountName(to && to.account)}`;
      }
      return h('li', { tabindex: '0', onclick: () => openEntry(e), onkeydown: (ev) => { if (ev.key === 'Enter') openEntry(e); } },
        h('div', { class: 'date' }, e.date.slice(5).replace('-', '/')),
        h('div', { class: 'main' }, h('div', {}, title), h('div', { class: 'muted small' }, sub, e.month !== C.accountingMonth(e.date, state.settings.monthStartDay) ? ` ・ ${monthLabel(e.month)}分` : '')),
        h('div', { class: `num ${e.type === 'income' ? 'plus' : ''}` }, e.type === 'transfer' ? C.yen(Math.abs(e.amount)) : (e.amount > 0 ? '+' : '−') + C.yen(Math.abs(e.amount))));
    }));
  }
  const exp = list.filter((e) => e.type === 'expense').reduce((a, e) => a - e.amount, 0);
  const inc = list.filter((e) => e.type === 'income').reduce((a, e) => a + e.amount, 0);
  $('list-sum').textContent = `${list.length}件 ・ 支出 ${yen(exp)} ・ 収入 ${yen(inc)}`;
}

// ---------- 手入力・編集 ----------
let form = { type: 'expense', editing: null };

function categoriesFor(type) {
  const cats = state.settings.categories;
  if (type === 'income') return cats.filter((c) => c.group === 'income');
  return [...cats.filter((c) => c.group === 'living'), ...cats.filter((c) => c.group === 'special')];
}

function fillSelect(sel, options, value) {
  sel.replaceChildren(...options.map(([v, label, group]) => h('option', { value: v, 'data-group': group }, label)));
  if (value != null && options.some(([v]) => v === value)) sel.value = value;
}

function setType(type) {
  form.type = type;
  for (const b of $('e-type').querySelectorAll('button')) b.classList.toggle('active', b.dataset.type === type);
  const accounts = state.settings.accounts.map((a) => [a.id, a.name]);
  const defAcc = { expense: 'cash', income: 'salary', transfer: 'salary' }[type];
  fillSelect($('e-account'), accounts, $('e-account').value || defAcc);
  if (!form.editing && !$('e-account').dataset.touched) $('e-account').value = defAcc;
  $('e-account-label').textContent = type === 'transfer' ? '振替元' : type === 'income' ? '入金口座' : '支払い';
  $('e-to-row').hidden = type !== 'transfer';
  $('e-cat-row').hidden = type === 'transfer';
  if (type === 'transfer') fillSelect($('e-to'), accounts, $('e-to').value || 'aeon');
  if (type !== 'transfer') {
    const groupLabel = { living: '生活費', special: '特別支出', income: '収入' };
    const cats = categoriesFor(type);
    const sel = $('e-category');
    const keep = sel.value;
    sel.replaceChildren();
    const groups = [...new Set(cats.map((c) => c.group))];
    for (const g of groups) {
      sel.append(h('optgroup', { label: groupLabel[g] || g }, ...cats.filter((c) => c.group === g).map((c) => h('option', { value: c.name }, c.name))));
    }
    if (cats.some((c) => c.name === keep)) sel.value = keep;
  }
  updateGross();
}

function updateGross() {
  $('e-gross-row').hidden = !(form.type === 'income' && ['給与', '賞与'].includes($('e-category').value));
}

function updateMonthText() {
  const d = $('e-date').value;
  if (!d) { $('e-month-text').textContent = ''; return; }
  const auto = C.accountingMonth(d, state.settings.monthStartDay);
  const m = $('e-month').hidden ? auto : ($('e-month').value || auto);
  $('e-month-text').textContent = `→ ${monthLabel(m)}分${m !== auto ? '（手動で変更）' : '（自動判定）'}`;
}

function openEntry(entry) {
  form.editing = entry || null;
  $('e-error').textContent = '';
  $('e-account').dataset.touched = '';
  $('e-month').hidden = true;
  $('e-month-edit').hidden = false;
  $('e-delete').hidden = !entry;
  $('e-save').textContent = entry ? '保存する' : '記録する';
  if (entry) {
    const pair = entry.transferId ? state.ledger.find((x) => x.transferId === entry.transferId && x !== entry) : null;
    const from = entry.transferId && entry.amount > 0 && pair ? pair : entry;
    $('e-account').value = '';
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
  const auto = C.accountingMonth($('e-date').value || today(), state.settings.monthStartDay);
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
    $('e-error').textContent = e.message;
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
    $('e-error').textContent = e instanceof D.AuthError ? 'ログインの有効期限が切れました。画面右上の↻で再読み込みしてから、もう一度記録してください。' : e.message;
  } finally {
    $('e-save').disabled = false;
  }
}

async function deleteEntry() {
  const old = form.editing;
  if (!old) return;
  if (!confirm('この取引を削除しますか？')) return;
  const olds = old.transferId ? state.ledger.filter((x) => x.transferId === old.transferId) : [old];
  try {
    await saveEntries({ remove: olds });
    $('entry-dialog').close();
    renderAll();
  } catch (e) {
    $('e-error').textContent = e.message;
  }
}

// ---------- 設定 ----------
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
  $('s-files').textContent = `ドライブ /家計簿アプリ/ ・ 取引 ${state.ledger.length}件 ・ Excel移行 ${state.legacy.months.length}か月 ・ 予定 ${(state.plans && state.plans.months.length) || 0}か月 ・ 取引は ${monthLabel(s.ledgerStartMonth)}分から`;
}

function renderPrices() {
  const list = [...draftPrices].sort((a, b) => a.from.localeCompare(b.from));
  const month = thisMonth();
  $('s-prices').replaceChildren(
    ...(list.length ? list.map((p) => h('li', { class: 'row' },
      h('span', {}, `${monthLabel(p.from)}から 1箱 ${yen(p.price)}`),
      h('button', { type: 'button', class: 'link', onclick: () => { draftPrices = draftPrices.filter((x) => x !== p); renderPrices(); } }, '削除'))) : [h('li', { class: 'muted small' }, '未設定')]),
  );
  const s = { ...state.settings, tobacco: { ...state.settings.tobacco, packsPerDay: Number($('s-packs').value) || 1, prices: draftPrices } };
  const sp = C.splitBudget({ total: Number($('s-budget-total').value), parts: [0, 0, Number($('s-budget-cat').value), Number($('s-budget-food').value)] }, month, s);
  const price = C.tobaccoPrice(s, month);
  $('s-msg').textContent = price ? `${monthLabel(month)}分: タバコ ${yen(sp['タバコ'])}（${C.daysInAccountingMonth(month)}日分）・小遣い ${yen(sp['小遣い'])}` : '';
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
  $('s-save').disabled = true;
  try {
    await saveSettings(s);
    $('s-msg').textContent = '保存しました';
    renderHome();
    renderMonthly();
  } catch (e) {
    $('s-msg').textContent = e.message;
  } finally {
    $('s-save').disabled = false;
  }
}

// ---------- 初回の取り込み ----------
async function importSetup(ev) {
  const files = [...ev.target.files];
  ev.target.value = '';
  const log = $('setup-log');
  for (const f of files) {
    try {
      if (!importTargets().includes(f.name)) throw new Error('取り込み対象ではないので上げません');
      const obj = JSON.parse(await f.text());
      await importFile(f.name, obj, false);
      log.append(h('li', { class: 'ok' }, `✓ ${f.name} を保存しました`));
    } catch (e) {
      log.append(h('li', { class: 'error' }, `✕ ${f.name}: ${e.message}`));
    }
  }
  const missing = importTargets().filter((n) => !state.files[n]);
  if (missing.length) {
    log.append(h('li', { class: 'muted' }, `あと: ${missing.join('、')}`));
  } else {
    log.append(h('li', { class: 'ok' }, 'すべてそろいました。読み込み直します…'));
    setTimeout(reload, 800);
  }
}

// ---------- イベント ----------
function bind() {
  $('btn-login').addEventListener('click', () => D.login());
  $('btn-retry').addEventListener('click', reload);
  $('btn-reload').addEventListener('click', () => (D.loadToken() ? reload() : D.login({ silent: D.signedInBefore() })));
  $('btn-logout').addEventListener('click', () => { D.logout(); show('screen-login'); });
  for (const b of document.querySelectorAll('.tabs button')) b.addEventListener('click', () => setView(b.dataset.view));
  $('fab').addEventListener('click', () => openEntry(null));
  $('home-inbox').addEventListener('click', () => alert('確認待ちの画面は段階3で作ります'));

  for (const b of $('e-type').querySelectorAll('button')) b.addEventListener('click', () => setType(b.dataset.type));
  $('e-account').addEventListener('change', () => { $('e-account').dataset.touched = '1'; });
  $('e-category').addEventListener('change', updateGross);
  $('e-date').addEventListener('change', updateMonthText);
  $('e-month').addEventListener('change', updateMonthText);
  $('e-month-edit').addEventListener('click', () => {
    $('e-month').hidden = false;
    $('e-month-edit').hidden = true;
    $('e-month').value = C.accountingMonth($('e-date').value || today(), state.settings.monthStartDay);
    updateMonthText();
  });
  $('entry-form').addEventListener('submit', submitEntry);
  $('e-cancel').addEventListener('click', () => $('entry-dialog').close());
  $('e-delete').addEventListener('click', deleteEntry);

  for (const id of ['f-q', 'f-month', 'f-account']) $(id).addEventListener('input', renderList);

  for (const id of ['s-budget-total', 's-budget-cat', 's-budget-food', 's-packs']) $(id).addEventListener('input', renderPrices);
  $('s-price-add').addEventListener('click', () => {
    const from = $('s-price-from').value;
    const price = Math.round(Number($('s-price').value));
    if (!from || !(price > 0)) { $('s-msg').textContent = 'いつからと1箱の値段を入れてください'; return; }
    draftPrices = draftPrices.filter((p) => p.from !== from).concat({ from, price });
    $('s-price').value = '';
    renderPrices();
  });
  $('s-save').addEventListener('click', saveSettingsForm);
  $('setup-files').addEventListener('change', importSetup);

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
}

bind();
start().catch(handleError);
