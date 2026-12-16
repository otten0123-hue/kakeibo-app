'use strict';
// 段階0 技術検証: ホーム画面アプリ表示 / Googleログイン / ドライブJSON読み書き
// 外部ライブラリは使わない。ログインは OAuth 2.0 のリダイレクト方式（ポップアップを使わない）。
// iPhone のホーム画面アプリではポップアップが不安定なため、画面ごと Google に移動して戻ってくる。

const CFG = window.KAKEIBO_CONFIG || {};
const SCOPE = 'https://www.googleapis.com/auth/drive';
const DRIVE = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const FOLDER_MIME = 'application/vnd.google-apps.folder';
const TEST_FILE = '_stage0-test.json';
const TOKEN_KEY = 'kakeibo_token';
const STATE_KEY = 'kakeibo_oauth_state';

const $ = (id) => document.getElementById(id);

function log(msg, kind = 'info') {
  const li = document.createElement('li');
  li.className = kind;
  li.textContent = `${new Date().toLocaleTimeString('ja-JP')} ${msg}`;
  $('log').prepend(li);
}

function setCheck(id, ok, detail) {
  const li = $(id);
  li.classList.toggle('ok', ok === true);
  li.classList.toggle('ng', ok === false);
  li.querySelector('.mark').textContent = ok === true ? '✓' : ok === false ? '✕' : '…';
  li.querySelector('.detail').textContent = detail || '';
}

// ---------- 表示モード ----------
function isStandalone() {
  return window.navigator.standalone === true || window.matchMedia('(display-mode: standalone)').matches;
}

// ---------- ログイン（OAuth 2.0 リダイレクト方式） ----------
function redirectUri() {
  return location.origin + location.pathname.replace(/index\.html$/, '');
}

function randomState() {
  const a = new Uint8Array(16);
  crypto.getRandomValues(a);
  return Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('');
}

function login() {
  if (!CFG.googleClientId) {
    log('config.js に googleClientId が設定されていません', 'error');
    return;
  }
  const state = randomState();
  sessionStorage.setItem(STATE_KEY, state);
  const p = new URLSearchParams({
    client_id: CFG.googleClientId,
    redirect_uri: redirectUri(),
    response_type: 'token',
    scope: SCOPE,
    state,
    include_granted_scopes: 'true',
  });
  location.assign('https://accounts.google.com/o/oauth2/v2/auth?' + p.toString());
}

function logout() {
  const t = loadToken();
  sessionStorage.removeItem(TOKEN_KEY);
  if (t) {
    // トークンを Google 側でも無効化する
    fetch('https://oauth2.googleapis.com/revoke?token=' + encodeURIComponent(t.accessToken), { method: 'POST' })
      .catch(() => {});
  }
  log('ログアウトしました');
  refreshUi();
}

// Google から戻ってきたときの URL の # 部分を処理する
function handleRedirect() {
  if (!location.hash || !/(access_token|error)=/.test(location.hash)) return;
  const h = new URLSearchParams(location.hash.slice(1));
  history.replaceState(null, '', location.pathname + location.search); // トークンを URL から消す
  const expected = sessionStorage.getItem(STATE_KEY);
  sessionStorage.removeItem(STATE_KEY);

  if (h.get('error')) {
    log(`ログインできませんでした: ${h.get('error')}`, 'error');
    return;
  }
  if (!expected || h.get('state') !== expected) {
    log('ログイン応答の検証（state）が一致しないため破棄しました', 'error');
    return;
  }
  const granted = (h.get('scope') || '').split(' ');
  if (!granted.includes(SCOPE)) {
    log('ドライブへのアクセスが許可されませんでした。もう一度ログインし、チェックを入れて許可してください', 'error');
    return;
  }
  const expiresIn = Number(h.get('expires_in') || 3600);
  // トークンはタブ/アプリを閉じると消える sessionStorage に置く（家計データは保存しない）
  sessionStorage.setItem(TOKEN_KEY, JSON.stringify({
    accessToken: h.get('access_token'),
    expiresAt: Date.now() + expiresIn * 1000,
  }));
  log('ログインしました', 'ok');
}

function loadToken() {
  try {
    const t = JSON.parse(sessionStorage.getItem(TOKEN_KEY) || 'null');
    if (!t || Date.now() > t.expiresAt - 60 * 1000) return null;
    return t;
  } catch {
    return null;
  }
}

// ---------- Google ドライブ API ----------
async function api(url, opt = {}) {
  const t = loadToken();
  if (!t) throw new Error('ログインが必要です（有効期限切れの場合はもう一度ログイン）');
  const res = await fetch(url, {
    ...opt,
    cache: 'no-store',
    headers: { Authorization: 'Bearer ' + t.accessToken, ...(opt.headers || {}) },
  });
  if (!res.ok) {
    const body = await res.text();
    if (res.status === 401) sessionStorage.removeItem(TOKEN_KEY);
    throw new Error(`ドライブAPIエラー ${res.status}: ${body.slice(0, 300)}`);
  }
  return res;
}

function qEscape(s) {
  return String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

async function findChild(parentId, name, mimeType) {
  let q = `name='${qEscape(name)}' and '${qEscape(parentId)}' in parents and trashed=false`;
  if (mimeType) q += ` and mimeType='${mimeType}'`;
  const p = new URLSearchParams({ q, spaces: 'drive', pageSize: '10', fields: 'files(id,name,mimeType,modifiedTime)' });
  const { files } = await (await api(`${DRIVE}/files?${p}`)).json();
  if (files.length > 1) log(`「${name}」が${files.length}個あります。最初のものを使います`, 'warn');
  return files[0] || null;
}

async function ensureFolder(parentId, name) {
  const f = await findChild(parentId, name, FOLDER_MIME);
  if (f) return f.id;
  const res = await api(`${DRIVE}/files?fields=id`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=UTF-8' },
    body: JSON.stringify({ name, mimeType: FOLDER_MIME, parents: [parentId] }),
  });
  log(`フォルダ「${name}」を作成しました`);
  return (await res.json()).id;
}

async function readJson(fileId) {
  return (await api(`${DRIVE}/files/${encodeURIComponent(fileId)}?alt=media`)).json();
}

async function writeJson(parentId, name, obj) {
  const body = JSON.stringify(obj, null, 2);
  const existing = await findChild(parentId, name);
  if (existing) {
    await api(`${UPLOAD}/files/${encodeURIComponent(existing.id)}?uploadType=media`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json; charset=UTF-8' },
      body,
    });
    return existing.id;
  }
  const boundary = 'kakeibo' + randomState();
  const meta = JSON.stringify({ name, parents: [parentId], mimeType: 'application/json' });
  const multipart =
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n` +
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${body}\r\n` +
    `--${boundary}--`;
  const res = await api(`${UPLOAD}/files?uploadType=multipart&fields=id`, {
    method: 'POST',
    headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
    body: multipart,
  });
  return (await res.json()).id;
}

// ---------- 読み書きテスト ----------
async function runDriveTest() {
  const btn = $('btn-drive');
  btn.disabled = true;
  setCheck('chk-drive', null, '実行中…');
  try {
    const rootId = await ensureFolder('root', CFG.driveRootName || '家計簿アプリ');
    const dataId = await ensureFolder(rootId, 'data');
    await ensureFolder(rootId, 'config');
    await ensureFolder(rootId, 'inbox');

    // 共有されていないか確認（セキュリティ要件2）
    const root = await (await api(`${DRIVE}/files/${encodeURIComponent(rootId)}?fields=shared`)).json();
    if (root.shared) log(`「${CFG.driveRootName}」フォルダが共有されています。共有を解除してください`, 'error');

    const existing = await findChild(dataId, TEST_FILE);
    const prev = existing ? await readJson(existing.id) : null;
    const next = {
      note: '段階0の読み書きテスト用ファイル。削除してかまいません',
      count: (prev && prev.count ? prev.count : 0) + 1,
      writtenAt: new Date().toISOString(),
      displayMode: isStandalone() ? 'standalone' : 'browser',
      userAgent: navigator.userAgent,
    };
    const id = await writeJson(dataId, TEST_FILE, next);
    const back = await readJson(id);
    const same = JSON.stringify(back) === JSON.stringify(next);
    if (!same) throw new Error('書き込んだ内容と読み戻した内容が一致しません');

    const detail = `/${CFG.driveRootName}/data/${TEST_FILE} 書き込み${next.count}回目・読み戻し一致` +
      (prev ? `（前回: ${prev.writtenAt} / ${prev.displayMode}）` : '（新規作成）');
    setCheck('chk-drive', true, detail);
    log('ドライブ読み書きテスト成功: ' + detail, 'ok');
  } catch (e) {
    setCheck('chk-drive', false, e.message);
    log(e.message, 'error');
  } finally {
    refreshUi();
  }
}

// ---------- 画面 ----------
async function refreshUi() {
  const standalone = isStandalone();
  setCheck('chk-standalone', standalone,
    standalone ? 'アドレスバーなしで表示中' : 'ブラウザで表示中（iPhone は「ホーム画面に追加」から開いて確認）');

  const t = loadToken();
  $('btn-login').hidden = !!t;
  $('btn-logout').hidden = !t;
  $('btn-drive').disabled = !t;
  if (!CFG.googleClientId) {
    setCheck('chk-login', false, 'config.js の googleClientId が未設定');
    $('btn-login').disabled = true;
    return;
  }
  if (!t) {
    setCheck('chk-login', null, '未ログイン');
    return;
  }
  try {
    const about = await (await api(`${DRIVE}/about?fields=user(displayName,emailAddress)`)).json();
    setCheck('chk-login', true, `${about.user.displayName}（${about.user.emailAddress}）`);
  } catch (e) {
    setCheck('chk-login', false, e.message);
    $('btn-login').hidden = false;
    $('btn-logout').hidden = true;
    $('btn-drive').disabled = true;
  }
}

function init() {
  handleRedirect();
  $('btn-login').addEventListener('click', login);
  $('btn-logout').addEventListener('click', logout);
  $('btn-drive').addEventListener('click', runDriveTest);
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch((e) => log('サービスワーカー登録失敗: ' + e.message, 'warn'));
  }
  refreshUi();
}

init();
