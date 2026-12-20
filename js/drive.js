// Googleログイン（OAuth 2.0 リダイレクト方式）とドライブAPI。外部ライブラリは使わない。
// iPhone のホーム画面アプリではポップアップが不安定なため、画面ごと Google に移動して戻ってくる。
const CFG = window.KAKEIBO_CONFIG || {};
const SCOPE = 'https://www.googleapis.com/auth/drive';
const DRIVE = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
export const FOLDER_MIME = 'application/vnd.google-apps.folder';
const TOKEN_KEY = 'kakeibo_token';
const STATE_KEY = 'kakeibo_oauth_state';
// 「前にログインしたことがある」印だけを端末に残す（自動で再ログインするため。家計データは残さない）
const SEEN_KEY = 'kakeibo_signed_in_before';

function randomHex(n = 16) {
  const a = new Uint8Array(n);
  crypto.getRandomValues(a);
  return Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('');
}

function redirectUri() {
  return location.origin + location.pathname.replace(/index\.html$/, '');
}

export function login({ silent = false } = {}) {
  if (!CFG.googleClientId) throw new Error('config.js に googleClientId が設定されていません');
  const state = randomHex();
  sessionStorage.setItem(STATE_KEY, state);
  const p = new URLSearchParams({
    client_id: CFG.googleClientId,
    redirect_uri: redirectUri(),
    response_type: 'token',
    scope: SCOPE,
    state,
    include_granted_scopes: 'true',
  });
  if (silent) p.set('prompt', 'none'); // 許可済みなら画面を出さずに戻ってくる
  location.assign('https://accounts.google.com/o/oauth2/v2/auth?' + p.toString());
}

export function logout() {
  const t = loadToken();
  sessionStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(SEEN_KEY);
  if (t) {
    fetch('https://oauth2.googleapis.com/revoke?token=' + encodeURIComponent(t.accessToken), { method: 'POST' }).catch(() => {});
  }
}

// Google から戻ってきたときの URL の # 部分を処理する。戻り値: null（何もなし） / { ok } / { error }
export function handleRedirect() {
  if (!location.hash || !/(access_token|error)=/.test(location.hash)) return null;
  const h = new URLSearchParams(location.hash.slice(1));
  history.replaceState(null, '', location.pathname + location.search); // トークンを URL から消す
  const expected = sessionStorage.getItem(STATE_KEY);
  sessionStorage.removeItem(STATE_KEY);
  if (h.get('error')) return { error: h.get('error') };
  if (!expected || h.get('state') !== expected) return { error: 'state_mismatch' };
  const granted = (h.get('scope') || '').split(' ');
  if (!granted.includes(SCOPE)) return { error: 'scope_missing' };
  const expiresIn = Number(h.get('expires_in') || 3600);
  sessionStorage.setItem(TOKEN_KEY, JSON.stringify({ accessToken: h.get('access_token'), expiresAt: Date.now() + expiresIn * 1000 }));
  localStorage.setItem(SEEN_KEY, '1');
  return { ok: true };
}

export function loadToken() {
  try {
    const t = JSON.parse(sessionStorage.getItem(TOKEN_KEY) || 'null');
    if (!t || Date.now() > t.expiresAt - 60 * 1000) return null;
    return t;
  } catch {
    return null;
  }
}

export function signedInBefore() {
  return localStorage.getItem(SEEN_KEY) === '1';
}

export class AuthError extends Error {}

async function api(url, opt = {}) {
  const t = loadToken();
  if (!t) throw new AuthError('ログインの有効期限が切れました');
  const res = await fetch(url, { ...opt, cache: 'no-store', headers: { Authorization: 'Bearer ' + t.accessToken, ...(opt.headers || {}) } });
  if (!res.ok) {
    const body = await res.text();
    if (res.status === 401) {
      sessionStorage.removeItem(TOKEN_KEY);
      throw new AuthError('ログインの有効期限が切れました');
    }
    throw new Error(`ドライブAPIエラー ${res.status}: ${body.slice(0, 200)}`);
  }
  return res;
}

function qEscape(s) {
  return String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

export async function listChildren(parentId, extraQ = '') {
  const files = [];
  let pageToken = '';
  do {
    const q = `'${qEscape(parentId)}' in parents and trashed=false${extraQ ? ' and ' + extraQ : ''}`;
    const p = new URLSearchParams({ q, spaces: 'drive', pageSize: '200', fields: 'nextPageToken,files(id,name,mimeType,modifiedTime,size)' });
    if (pageToken) p.set('pageToken', pageToken);
    const r = await (await api(`${DRIVE}/files?${p}`)).json();
    files.push(...r.files);
    pageToken = r.nextPageToken || '';
  } while (pageToken);
  return files;
}

export async function findChild(parentId, name, mimeType) {
  let q = `name='${qEscape(name)}'`;
  if (mimeType) q += ` and mimeType='${mimeType}'`;
  const files = await listChildren(parentId, q);
  return files[0] || null;
}

export async function ensureFolder(parentId, name) {
  const f = await findChild(parentId, name, FOLDER_MIME);
  if (f) return f.id;
  const res = await api(`${DRIVE}/files?fields=id`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=UTF-8' },
    body: JSON.stringify({ name, mimeType: FOLDER_MIME, parents: [parentId] }),
  });
  return (await res.json()).id;
}

export async function getMeta(fileId, fields = 'id,name,shared,modifiedTime') {
  return (await api(`${DRIVE}/files/${encodeURIComponent(fileId)}?fields=${fields}`)).json();
}

export async function readJson(fileId) {
  return (await api(`${DRIVE}/files/${encodeURIComponent(fileId)}?alt=media`)).json();
}

// 同名ファイルがあれば中身を上書き、なければ新規作成。戻り値はファイルID
export async function writeJson(parentId, name, obj, existingId) {
  const body = JSON.stringify(obj, null, 1);
  const id = existingId || (await findChild(parentId, name))?.id;
  if (id) {
    await api(`${UPLOAD}/files/${encodeURIComponent(id)}?uploadType=media`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json; charset=UTF-8' },
      body,
    });
    return id;
  }
  const boundary = 'kakeibo' + randomHex();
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

// ファイルの中身をバイト列で読む（明細PDFなど）
export async function readBytes(fileId) {
  return new Uint8Array(await (await api(`${DRIVE}/files/${encodeURIComponent(fileId)}?alt=media`)).arrayBuffer());
}

// バイト列のファイルを作る（同名があれば上書き）。戻り値はファイルID
export async function writeBytes(parentId, name, bytes, mimeType = 'application/pdf') {
  const existing = await findChild(parentId, name);
  if (existing) {
    await api(`${UPLOAD}/files/${encodeURIComponent(existing.id)}?uploadType=media`, { method: 'PATCH', headers: { 'Content-Type': mimeType }, body: bytes });
    return existing.id;
  }
  const boundary = 'kakeibo' + randomHex();
  const enc = new TextEncoder();
  const head = enc.encode(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name, parents: [parentId], mimeType })}\r\n--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`);
  const tail = enc.encode(`\r\n--${boundary}--`);
  const body = new Uint8Array(head.length + bytes.length + tail.length);
  body.set(head);
  body.set(bytes, head.length);
  body.set(tail, head.length + bytes.length);
  const res = await api(`${UPLOAD}/files?uploadType=multipart&fields=id`, { method: 'POST', headers: { 'Content-Type': `multipart/related; boundary=${boundary}` }, body });
  return (await res.json()).id;
}

// ゴミ箱へ（完全には消さない。ドライブのゴミ箱から戻せる）
export async function trash(fileId) {
  await api(`${DRIVE}/files/${encodeURIComponent(fileId)}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json; charset=UTF-8' }, body: JSON.stringify({ trashed: true }) });
}

// 画像の文字を読む（ドライブのOCR）。画像をGoogleドキュメントに変換して文字だけ取り出し、変換したドキュメントはすぐ消す
export async function ocrImage(parentId, bytes, mimeType = 'image/png') {
  const boundary = 'kakeibo' + randomHex();
  const enc = new TextEncoder();
  const head = enc.encode(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name: '読み取り中（すぐ消えます）', parents: [parentId], mimeType: 'application/vnd.google-apps.document' })}\r\n--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`);
  const tail = enc.encode(`\r\n--${boundary}--`);
  const body = new Uint8Array(head.length + bytes.length + tail.length);
  body.set(head);
  body.set(bytes, head.length);
  body.set(tail, head.length + bytes.length);
  const res = await api(`${UPLOAD}/files?uploadType=multipart&ocrLanguage=ja&fields=id`, { method: 'POST', headers: { 'Content-Type': `multipart/related; boundary=${boundary}` }, body });
  const { id } = await res.json();
  try {
    return await (await api(`${DRIVE}/files/${encodeURIComponent(id)}/export?mimeType=text/plain`)).text();
  } finally {
    await api(`${DRIVE}/files/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => {});
  }
}
