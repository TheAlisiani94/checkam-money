// Google sign-in and the private online store. The page (index.html) talks to it through window.Site.
window.Site = (() => {
  const C = window.TRACKER_CONFIG || {}, on = !!(C.url && C.key), base = String(C.url || '').replace(/\/+$/, '');
  const KEY = 'tracker-session', $ = i => document.getElementById(i);
  let uid = null, email = '';

  /* session: kept on the device only if the person asks for that, otherwise until the tab closes */
  const stores = () => { const o = []; for (const n of ['sessionStorage', 'localStorage']) try { o.push(window[n]); } catch {} return o; };
  const read = () => { for (const s of stores()) try { const v = JSON.parse(s.getItem(KEY)); if (v?.access_token && v.refresh_token && v.uid) return v; } catch {} return null; };
  const clear = () => stores().forEach(s => { try { s.removeItem(KEY); } catch {} });
  const keep = (r, stay) => {
    const v = { access_token: r.access_token, refresh_token: r.refresh_token, exp: Date.now() + (r.expires_in || 3600) * 1000, uid: r.user.id, email: r.user.email || '', stay };
    clear(); (stay ? localStorage : sessionStorage).setItem(KEY, JSON.stringify(v)); return v;
  };

  async function call(path, { method = 'POST', body, token, ms = 20000 } = {}) {
    let r; const stop = new AbortController(), t0 = setTimeout(() => stop.abort(), ms);
    try {
      r = await fetch(base + path, { method, signal: stop.signal, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer',
        headers: { apikey: C.key, ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined });
    } catch { throw { code: 'offline' }; } finally { clearTimeout(t0); }
    let t; try { t = await r.text(); } catch { throw { code: 'offline' }; } let j = null; try { j = t ? JSON.parse(t) : null; } catch {}
    if (!r.ok) throw { code: j?.error_code || (/account_full/.test(j?.message) ? 'quota_exceeded' : /feedback_limit/.test(j?.message) ? 'feedback_limit' : j?.code) || 'http_' + r.status, status: r.status };
    return j;
  }

  /* a fresh key for each request; tabs take turns so they do not use the same refresh key twice */
  const turn = f => navigator.locks ? navigator.locks.request(KEY, f) : f();
  async function token() {
    let s = read();
    if (!s || (uid && s.uid !== uid)) { location.reload(); throw { code: 'signed_out' }; }
    if (s.exp - Date.now() > 60000) return s.access_token;
    return turn(async () => {
      s = read(); if (!s) throw { code: 'signed_out' };
      if (s.exp - Date.now() > 60000) return s.access_token;
      try { return keep(await call('/auth/v1/token?grant_type=refresh_token', { body: { refresh_token: s.refresh_token } }), s.stay).access_token; }
      catch (e) { if (e.status >= 400 && e.status < 500 && e.status !== 429) { clear(); dropCopy(); location.reload(); throw { code: 'signed_out' }; } throw e; }
    });
  }

  /* Without internet: changes wait in a queue on this device and are sent in order later. A copy of the records opens the
     page offline. Both live where the session lives: on the device only if the person chose to stay signed in, otherwise in this tab. */
  const CK = 'tracker-copy', QK = 'tracker-q-';
  const isO = x => x && typeof x === 'object' && !Array.isArray(x);
  const mix = (a, b) => { const o = { ...(isO(a) ? a : {}) }; for (const k of Object.keys(b)) if (k !== '__proto__') o[k] = isO(b[k]) ? mix(o[k], b[k]) : b[k]; return o; };
  const home = () => read()?.stay ? localStorage : sessionStorage;
  const queue = () => { const o = []; for (const s of stores()) for (let i = 0; i < s.length; i++) { const k = s.key(i); if (k?.startsWith(QK)) try { const v = JSON.parse(s.getItem(k)); if (v?.uid === uid && isO(v.p)) o.push({ ...v, k, s }); } catch {} } return o.sort((a, b) => a.k < b.k ? -1 : 1); };
  const dropCopy = () => stores().forEach(s => { try { s.removeItem(CK); } catch {} });
  const forget = () => { dropCopy(); for (const q of queue()) q.s.removeItem(q.k); };
  let known = null, state = () => {}, off = false, qn = 0;
  const keepCopy = () => { if (!known) return; try { home().setItem(CK, JSON.stringify({ uid, docs: known })); } catch { dropCopy(); } };
  const readCopy = () => { for (const s of stores()) try { const v = JSON.parse(s.getItem(CK)); if (v?.uid === uid && isO(v.docs)) return v.docs; } catch {} return null; };
  const tell = () => { const q = queue(); state({ waiting: q.filter(x => !x.bad).length, failed: q.filter(x => x.bad).length, offline: off, stays: !!read()?.stay }); };
  const show2 = docs => { let d = { ...docs }; for (const q of queue()) d = { ...d, [q.id]: mix(d[q.id], q.p) }; listen?.({ metadata: { fromCache: false }, docs: Object.keys(d).map(id => ({ id, data: () => d[id] })) }); };
  const wait = (id, p) => { home().setItem(QK + String(Date.now()).padStart(15, '0') + '-' + String(++qn).padStart(4, '0') + '-' + Math.random().toString(36).slice(2, 6), JSON.stringify({ uid, id, p })); };

  /* the store, in the shape the page already uses */
  let writes = 0, seen = 0, listen = null, busy = null;
  const change = async f => { writes++; seen++; try { return await f(); } finally { writes--; seen++; } };
  async function load() {
    const at = seen, out = [];
    try { for (let from = 0; ; from += 500) { const p = await call(`/rest/v1/docs?select=id,data&order=id&limit=500&offset=${from}`, { method: 'GET', token: await token() }); out.push(...p); if (p.length < 500) break; } }
    catch (e) { if (e.code === 'offline') { off = true; tell(); } throw e; }
    off = false;
    if (!writes && at === seen) { known = Object.fromEntries(out.map(d => [d.id, d.data])); keepCopy(); show2(known); tell(); }
    else if (!writes) return load();
  }
  const send = (id, patch) => change(async () => { await call('/rest/v1/rpc/save_doc', { body: { p_id: id, p_patch: patch }, token: await token(), ms: 10000 }); off = false; if (known) { known = { ...known, [id]: mix(known[id], patch) }; keepCopy(); } });
  /* sending the same change twice is harmless, so a change that may not have arrived simply goes again */
  const flush = () => busy ??= (async () => {
    let sent = 0;
    try {
      await (navigator.locks ? navigator.locks.request(QK, run) : run());
      async function run() {
        for (let q; (q = queue().find(x => !x.bad));) {
          try { await send(q.id, q.p); q.s.removeItem(q.k); sent++; tell(); }
          catch (e) { if (e.code === 'offline') { off = true; break; } if (e.code === 'signed_out' || e.status === 401 || e.status === 429 || e.status >= 500) break; q.s.setItem(q.k, JSON.stringify({ uid, id: q.id, p: q.p, bad: 1 })); }
        }
      }
    } finally { busy = null; tell(); }
    if (sent && !queue().some(q => !q.bad)) load().catch(() => {});
  })();
  const save = async (id, patch) => {
    if (navigator.onLine !== false && !queue().some(q => !q.bad)) try { return await send(id, patch); } catch (e) { if (e.code !== 'offline') throw e; }
    seen++; wait(id, patch); off ||= navigator.onLine === false; tell(); if (navigator.onLine !== false) flush();
  };
  const col = {
    doc: id => ({ get: async () => ({ exists: true, metadata: {} }), set: p => save(id, p), update: p => save(id, p),
      delete: () => change(async () => { await call('/rest/v1/docs?id=eq.' + encodeURIComponent(id), { method: 'DELETE', token: await token() }); for (const q of queue()) if (q.id === id) q.s.removeItem(q.k); if (known) { delete known[id]; keepCopy(); } tell(); }) }),
    onSnapshot(next, fail) {
      listen = next; let last = Date.now(), up = false; const copy = readCopy(), use = () => { if (!up && copy) { up = true; known ??= copy; show2(copy); tell(); } };
      const t = copy && setTimeout(use, 3000); const first = () => load().then(() => { up = true; clearTimeout(t); flush(); }, e => { clearTimeout(t); if (e.code === 'offline' && copy) use(); else if (!up) fail(e); });
      if (navigator.onLine === false && copy) { off = true; use(); } first();
      const again = () => { last = Date.now(); (queue().some(q => !q.bad) ? flush().then(() => load()) : load()).catch(() => {}); };
      addEventListener('online', again); addEventListener('offline', () => { off = true; tell(); });
      setInterval(() => { if (navigator.onLine !== false && (off || queue().some(q => !q.bad))) again(); }, 20000);
      document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - last > 15000) again(); });
      addEventListener('beforeunload', e => { if (!read()?.stay && queue().length) e.preventDefault(); });
    }
  };

  /* Google sign-in. The secret "verifier" stays in this tab, so a link made by someone else cannot sign anyone in. */
  const here = () => location.origin + location.pathname, b64 = u => btoa(String.fromCharCode(...u)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  async function google() {
    const v = b64(crypto.getRandomValues(new Uint8Array(48))), c = b64(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(v))));
    sessionStorage.setItem(KEY + '-flow', JSON.stringify({ v, stay: $('astay').checked }));
    location.assign(base + '/auth/v1/authorize?' + new URLSearchParams({ provider: 'google', redirect_to: here(), code_challenge: c, code_challenge_method: 's256', prompt: 'select_account' }));
  }
  function show(err = '') { $('auth').hidden = false; $('aerr').hidden = !err; $('aerr').textContent = err; }

  function wire() {
    $('agoogle').onclick = async () => { $('agoogle').disabled = true; try { await google(); } catch { $('agoogle').disabled = false; show('This browser blocked the sign-in. Allow site storage, or try another browser.'); } };
    addEventListener('pageshow', () => { $('agoogle').disabled = false; });
    addEventListener('storage', e => { if (e.key === KEY && uid && read()?.uid !== uid) location.reload(); });
    const out = async scope => { const n = queue().length; if (n && !confirm(I18N.tr(api.say(n)))) return; forget(); try { await call('/auth/v1/logout?scope=' + scope, { token: await token() }); } catch {} clear(); location.replace(here()); };
    $('acout').onclick = () => out('local'); $('acall').onclick = () => out('global');
    $('acdelf').onsubmit = async e => { e.preventDefault(); if ($('acdel').value.trim().toLowerCase() !== email.toLowerCase()) return $('acmsg').textContent = 'That is not the email of this account. Nothing was deleted.';
      try { await call('/rest/v1/rpc/delete_my_account', { body: {}, token: await token() }); forget(); clear(); location.replace(here()); } catch { $('acmsg').textContent = 'Your account was not deleted. Try again in a moment.'; } };
  }

  /* returns the store when someone is signed in, otherwise shows the sign-in screen and returns null */
  async function start() {
    wire(); const q = new URLSearchParams(location.search), h = new URLSearchParams(location.hash.slice(1));
    if (q.has('code') || q.has('error') || h.has('error') || h.has('access_token')) {
      let f = null; try { f = JSON.parse(sessionStorage.getItem(KEY + '-flow')); sessionStorage.removeItem(KEY + '-flow'); } catch {}
      history.replaceState(null, '', location.pathname);
      if (q.has('code') && f?.v) { try { keep(await call('/auth/v1/token?grant_type=pkce', { body: { auth_code: q.get('code'), code_verifier: f.v } }), f.stay); } catch (e) { show(e.code === 'offline' ? 'Could not connect. Check your internet and try again.' : 'Google sign-in did not finish. Try again.'); return null; } }
      else if (!read()) { show(q.get('error') === 'access_denied' ? 'Sign-in was cancelled.' : 'Google sign-in did not finish. Try again.'); return null; }
    }
    const s = read(); if (!s) { dropCopy(); show(); return null; }
    uid = s.uid; email = s.email; if (!readCopy()) dropCopy(); $('acem').textContent = email; $('acav').textContent = (email[0] || '').toUpperCase(); return col;
  }
  /* feedback: anyone signed in can send, only the owner can read */
  const rpc = async (n, body) => call('/rest/v1/rpc/' + n, { body, token: await token() });
  const feedback = {
    send: (kind, body, reply, device) => rpc('send_feedback', { p_kind: kind, p_body: body, p_reply: reply, p_device: device }),
    owner: () => rpc('is_admin', {}),
    users: () => rpc('user_counts', {}),
    list: async () => call('/rest/v1/feedback?select=id,kind,body,email,device,done,created_at&order=id.desc&limit=300', { method: 'GET', token: await token() }),
    done: async (id, v) => call('/rest/v1/feedback?id=eq.' + Number(id), { method: 'PATCH', body: { done: v }, token: await token() })
  };
  const api = { on, feedback, start, email: () => email, signedIn: () => !!uid, onState: f => { state = f; tell(); }, say: n => `${n} change${n === 1 ? ' is' : 's are'} not saved to your account yet. If you sign out now, ${n === 1 ? 'it' : 'they'} will be lost. Sign out anyway?` };
  return api;
})();
