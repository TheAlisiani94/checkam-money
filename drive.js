// Receipts in the person's own Google Drive. The permission ("drive.file") reaches only files this site created there.
// The key Google gives lasts about an hour, stays in this page's memory and is never stored or sent to us.
const Drive = (() => {
  const id = window.TRACKER_CONFIG?.drive || '', SCOPE = 'https://www.googleapis.com/auth/drive.file', API = 'https://www.googleapis.com', DIR = 'GetCheckAm receipts', MAX = 10e6;
  let tok = '', till = 0, dir = '', stop = null;
  const ready = () => !!tok && Date.now() < till;
  /* opens Google's window; drive.html passes the answer back to this page only if it carries the same one-time code */
  const connect = email => new Promise((ok, no) => {
    stop?.(); const state = crypto.randomUUID(), ch = new BroadcastChannel('getcheckam-drive'), end = () => { ch.close(); clearTimeout(t); stop = null; };
    const t = setTimeout(() => { end(); no('denied'); }, 6e5); stop = () => { end(); no('denied'); };
    ch.onmessage = ({ data: d }) => { if (d?.state !== state) return; end(); ch.close(); if (!d.token || !String(d.scope).split(' ').includes(SCOPE)) return no('denied'); tok = d.token; till = Date.now() + (d.secs - 120) * 1e3; dir = ''; ok(); };
    const w = open('https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({ client_id: id, redirect_uri: location.origin + '/drive.html', response_type: 'token', scope: SCOPE, state, include_granted_scopes: 'false', ...(email ? { login_hint: email } : {}) }), 'getcheckam_drive', 'width=520,height=680');
    if (!w) { end(); no('blocked'); }
  });
  async function call(path, o = {}) {
    if (!ready()) throw 'again'; let r;
    try { r = await fetch(API + path, { ...o, cache: 'no-store', signal: AbortSignal.timeout(90000), headers: { ...o.headers, Authorization: 'Bearer ' + tok } }); } catch { throw 'offline'; }
    if (r.status === 401) { tok = ''; throw 'again'; }
    if (!r.ok) throw /storageQuota/.test(await r.text()) ? 'full' : 'failed';
    return r.json();
  }
  const J = { 'Content-Type': 'application/json' }, FOLDER = 'application/vnd.google-apps.folder';
  async function folder() {
    if (dir) return dir; const q = `name='${DIR}' and mimeType='${FOLDER}' and trashed=false`;
    const f = (await call('/drive/v3/files?fields=files(id)&q=' + encodeURIComponent(q))).files?.[0];
    return dir = f?.id || (await call('/drive/v3/files?fields=id', { method: 'POST', headers: J, body: JSON.stringify({ name: DIR, mimeType: FOLDER }) })).id;
  }
  /* a phone photo is made smaller first, which also leaves out where it was taken */
  async function lighter(f) {
    if (!/^image\/(jpeg|png|webp)$/.test(f.type)) return f;
    try { const b = await createImageBitmap(f), k = Math.min(1, 2000 / Math.max(b.width, b.height)), c = document.createElement('canvas'); c.width = Math.round(b.width * k); c.height = Math.round(b.height * k); const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(b, 0, 0, c.width, c.height); return await new Promise(r => c.toBlob(o => r(o || f), 'image/jpeg', .85)); } catch { return f; }
  }
  async function add(f, name) {
    if (!/^image\/|^application\/pdf$/.test(f.type)) throw 'type'; if (navigator.onLine === false) throw 'offline';
    const b = await lighter(f); if (b.size > MAX) throw 'big'; const e = b.type === 'application/pdf' ? 'pdf' : b.type === 'image/jpeg' ? 'jpg' : b.type.split('/')[1].replace(/[^a-z0-9]/g, '').slice(0, 5);
    const n = name.replace(/[\\/:*?"<>|\x00-\x1f]+/g, ' ').trim().slice(0, 100) + '.' + e, B = 'gca' + crypto.randomUUID();
    const body = new Blob([`--${B}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name: n, parents: [await folder()] })}\r\n--${B}\r\nContent-Type: ${b.type}\r\n\r\n`, b, `\r\n--${B}--`]);
    const r = await call('/upload/drive/v3/files?uploadType=multipart&fields=id,name', { method: 'POST', headers: { 'Content-Type': 'multipart/related; boundary=' + B }, body });
    return { i: r.id, n: r.name };
  }
  return { on: !!id, ready, connect, add };
})();
