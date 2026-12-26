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

  async function call(path, { method = 'POST', body, token } = {}) {
    let r;
    try {
      r = await fetch(base + path, { method, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer',
        headers: { apikey: C.key, ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined });
    } catch { throw { code: 'offline' }; }
    const t = await r.text(); let j = null; try { j = t ? JSON.parse(t) : null; } catch {}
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
      catch (e) { if (e.status >= 400 && e.status < 500 && e.status !== 429) { clear(); location.reload(); throw { code: 'signed_out' }; } throw e; }
    });
  }

  /* the store, in the shape the page already uses */
  let writes = 0, seen = 0, listen = null;
  const change = async f => { writes++; seen++; try { return await f(); } finally { writes--; seen++; } };
  async function load() {
    const at = seen, out = [];
    for (let from = 0; ; from += 500) { const p = await call(`/rest/v1/docs?select=id,data&order=id&limit=500&offset=${from}`, { method: 'GET', token: await token() }); out.push(...p); if (p.length < 500) break; }
    if (!writes && at === seen) listen?.({ metadata: { fromCache: false }, docs: out.map(d => ({ id: d.id, data: () => d.data })) });
    else if (!writes) return load();
  }
  const save = (id, patch) => change(async () => call('/rest/v1/rpc/save_doc', { body: { p_id: id, p_patch: patch }, token: await token() }));
  const col = {
    doc: id => ({ get: async () => ({ exists: true, metadata: {} }), set: p => save(id, p), update: p => save(id, p),
      delete: () => change(async () => call('/rest/v1/docs?id=eq.' + encodeURIComponent(id), { method: 'DELETE', token: await token() })) }),
    onSnapshot(next, fail) {
      listen = next; load().catch(fail); let last = Date.now();
      document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - last > 15000) { last = Date.now(); load().catch(() => {}); } });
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
    const out = async scope => { try { await call('/auth/v1/logout?scope=' + scope, { token: await token() }); } catch {} clear(); location.replace(here()); };
    $('acout').onclick = () => out('local'); $('acall').onclick = () => out('global');
    $('acdelf').onsubmit = async e => { e.preventDefault(); if ($('acdel').value.trim().toLowerCase() !== email.toLowerCase()) return $('acmsg').textContent = 'That is not the email of this account. Nothing was deleted.';
      try { await call('/rest/v1/rpc/delete_my_account', { body: {}, token: await token() }); clear(); location.replace(here()); } catch { $('acmsg').textContent = 'Your account was not deleted. Try again in a moment.'; } };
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
    const s = read(); if (!s) { show(); return null; }
    uid = s.uid; email = s.email; $('acem').textContent = email; $('acav').textContent = (email[0] || '').toUpperCase(); return col;
  }
  /* feedback: anyone signed in can send, only the owner can read */
  const rpc = async (n, body) => call('/rest/v1/rpc/' + n, { body, token: await token() });
  const feedback = {
    send: (kind, body, reply, device) => rpc('send_feedback', { p_kind: kind, p_body: body, p_reply: reply, p_device: device }),
    owner: () => rpc('is_admin', {}),
    list: async () => call('/rest/v1/feedback?select=id,kind,body,email,device,done,created_at&order=id.desc&limit=300', { method: 'GET', token: await token() }),
    done: async (id, v) => call('/rest/v1/feedback?id=eq.' + Number(id), { method: 'PATCH', body: { done: v }, token: await token() })
  };
  return { on, feedback, start, email: () => email, signedIn: () => !!uid };
})();
