/*!
 * Kinesis Trust badges — embeddable, read-only verification badges.
 * Independent community project; not affiliated with or endorsed by Kinesis.
 *
 * Usage (on any page):
 *   <div data-kinesis-trust="backing"></div>
 *   <div data-kinesis-trust="backing" data-metal="KAU"></div>   (or KAG / both)
 *   <div data-kinesis-trust="registry"></div>
 *   <script src="https://your-host/embed.js" defer></script>
 *
 * The script is derived from its own <script src> origin: it fetches
 *   {base}api/v1/backing     or falls back to {base}data/backing.json
 *   {base}api/v1/addresses   or falls back to {base}data/address-check.json
 * and renders into a shadow root (styles are isolated from the host page).
 * Backing figures are a dated snapshot; the badge shows its generatedAt
 * timestamp. The registry badge verifies the Ed25519 signature in the
 * visitor's browser (WebCrypto) before claiming a registry snapshot is signed.
 * Call window.KinesisTrustBadges.render() again after adding placeholders.
 */
(function () {
  'use strict';
  var script = document.currentScript;
  var base = new URL('.', script && script.src ? script.src : window.location.href).href;
  var promises = {};

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function utcStamp(iso) {
    var date = new Date(iso);
    if (isNaN(date.getTime())) return String(iso || 'unknown time');
    return date.toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
  }

  function pct(value) {
    var number = Number(value);
    return Number.isFinite(number) ? number.toFixed(2) + '%' : escapeHtml(value);
  }

  function signed(value) {
    var number = Number(value);
    if (!Number.isFinite(number)) return escapeHtml(value);
    return (number > 0 ? '+' : number < 0 ? '−' : '') + Math.abs(number).toLocaleString('en-US', { minimumFractionDigits: 4, maximumFractionDigits: 4 });
  }

  function firstJson(paths) {
    var index = 0;
    function next() {
      if (index >= paths.length) return Promise.reject(new Error('No data source could be loaded.'));
      var url = paths[index++];
      return fetch(url, { headers: { Accept: 'application/json' } })
        .then(function (response) {
          if (!response.ok) throw new Error('HTTP ' + response.status);
          return response.json();
        })
        .catch(function () { return next(); });
    }
    return next();
  }

  function getBacking() {
    if (!promises.backing) promises.backing = firstJson([base + 'api/v1/backing', base + 'data/backing.json']);
    return promises.backing;
  }

  function getRegistryWrapper() {
    if (!promises.registry) promises.registry = firstJson([base + 'api/v1/addresses', base + 'data/address-check.json']);
    return promises.registry;
  }

  // ---- WebCrypto Ed25519 verification (mirrors src/registry/browser.ts) ----
  function canonicalJson(value) {
    if (value === null) return 'null';
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return JSON.stringify(value);
    if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
    if (typeof value === 'object') {
      return '{' + Object.keys(value).filter(function (key) { return value[key] !== undefined; }).sort().map(function (key) {
        return JSON.stringify(key) + ':' + canonicalJson(value[key]);
      }).join(',') + '}';
    }
    throw new TypeError('Registry payload contains a non-JSON value.');
  }

  function pemToDer(pem) {
    var body = String(pem).replace(/-----BEGIN PUBLIC KEY-----/g, '').replace(/-----END PUBLIC KEY-----/g, '').replace(/\s+/g, '');
    var binary = atob(body);
    var bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  function base64ToBytes(value) {
    var binary = atob(value);
    var bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  function toHex(buffer) {
    var bytes = new Uint8Array(buffer);
    var out = '';
    for (var i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, '0');
    return out;
  }

  function verifyRegistry(wrapper) {
    if (!window.crypto || !window.crypto.subtle) return Promise.reject(new Error('WebCrypto is unavailable in this browser.'));
    if (!wrapper || !wrapper.document || !wrapper.document.payload || !wrapper.document.signature || wrapper.document.signature.algorithm !== 'ed25519') {
      return Promise.reject(new Error('The registry snapshot is malformed.'));
    }
    var der = pemToDer(wrapper.publicKeyPem);
    return crypto.subtle.digest('SHA-256', der).then(function (digest) {
      var fingerprint = toHex(digest);
      var keyId = 'registry-key-' + fingerprint.slice(0, 16);
      if (wrapper.fingerprint !== fingerprint || wrapper.keyId !== keyId || wrapper.document.signature.keyId !== keyId) {
        throw new Error('The registry key fingerprint does not match the snapshot.');
      }
      return crypto.subtle.importKey('spki', der, { name: 'Ed25519' }, false, ['verify']);
    }).then(function (key) {
      var data = new TextEncoder().encode(canonicalJson(wrapper.document.payload));
      return crypto.subtle.verify({ name: 'Ed25519' }, key, base64ToBytes(wrapper.document.signature.value), data);
    }).then(function (valid) {
      if (!valid) throw new Error('The registry signature is invalid.');
      return { keyId: wrapper.keyId, fingerprint: wrapper.fingerprint };
    });
  }

  // ---- Styles (inside each shadow root) ----
  var STYLE = [
    ':host{all:initial;display:inline-block;vertical-align:top;max-width:100%;font-family:Inter,"Segoe UI",system-ui,-apple-system,sans-serif;color-scheme:light}',
    'a.kb{display:block;width:320px;max-width:100%;box-sizing:border-box;text-decoration:none;border-radius:12px;overflow:hidden;background:#0d1d2c;color:#f3f7fb;border:1px solid #243a4f;box-shadow:0 12px 28px -20px rgba(13,29,44,.65);line-height:1.4;transition:transform .15s ease,box-shadow .15s ease}',
    'a.kb:hover{transform:translateY(-1px);box-shadow:0 16px 34px -20px rgba(13,29,44,.8);text-decoration:none}',
    '.inner{padding:13px 15px 11px;display:block}',
    '.top{display:flex;align-items:center;gap:7px;margin-bottom:9px}',
    '.dot{width:7px;height:7px;border-radius:50%;background:#c9952b;flex:0 0 auto;box-shadow:0 0 0 3px rgba(201,149,43,.18)}',
    '.eyebrow{font-size:10px;letter-spacing:.11em;text-transform:uppercase;font-weight:700;color:#b9c8d6}',
    '.title{font-size:15px;font-weight:700;letter-spacing:-.01em;color:#fff;margin:0 0 2px}',
    '.row{display:flex;align-items:baseline;gap:8px;margin-top:7px;flex-wrap:wrap}',
    '.metal{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-weight:700;font-size:11px;letter-spacing:.04em;padding:2px 6px;border-radius:5px;background:#c9952b;color:#1f1605}',
    '.metal.kag{background:#a9bfd3;color:#122231}',
    '.big{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:16px;font-weight:700;letter-spacing:-.02em;color:#fff}',
    '.lbl{font-size:10.5px;color:#a9bccd}',
    '.sub{font-size:11px;color:#c5d3df;margin:1px 0 0 0}',
    '.sub b{color:#fff;font-weight:650}',
    '.flag{margin-top:8px;padding:5px 7px;border-radius:5px;background:rgba(201,149,43,.15);border:1px solid rgba(201,149,43,.45);font-size:10.5px;color:#f2d9a2;line-height:1.45}',
    '.precision{margin-top:8px;padding:5px 7px;border-radius:5px;background:rgba(143,165,186,.12);border:1px solid rgba(143,165,186,.32);font-size:10.5px;color:#c9d9e7;line-height:1.45}',
    '.meta{padding:8px 15px;border-top:1px solid #203549;background:#0a1723;font-size:10px;line-height:1.5;color:#9fb3c5;overflow-wrap:anywhere}',
    '.foot{padding:8px 15px;border-top:1px solid #1a2d40;background:#0d1d2c;display:flex;justify-content:space-between;gap:10px;font-size:10.5px;font-weight:650;color:#e6c17a}',
    '.reg .big{font-size:22px;font-weight:720}',
    '.reg .sub{margin-top:5px}',
    '.err{opacity:.96}',
    '.err .dot{background:#d98e8e;box-shadow:0 0 0 3px rgba(217,142,142,.18)}',
    '.err .eyebrow{color:#f0c4c4}'
  ].join('');

  function shell(inner, extraClass) {
    return '<style>' + STYLE + '</style><a class="kb' + (extraClass ? ' ' + extraClass : '') + '" href="' + escapeHtml(inner.href) + '" target="_blank" rel="noopener noreferrer"><div class="inner">' + inner.body + '</div>' + (inner.meta ? '<div class="meta">' + inner.meta + '</div>' : '') + '<div class="foot"><span>' + escapeHtml(inner.footLeft) + '</span><span>' + escapeHtml(inner.footRight) + '</span></div></a>';
  }

  function errorCard(title, message, href) {
    return shell({
      href: href || (base + 'tools.html'),
      body: '<div class="top"><span class="dot"></span><span class="eyebrow">' + escapeHtml(title) + '</span></div><div class="sub">' + escapeHtml(message) + '</div>',
      meta: '',
      footLeft: 'Independent community project',
      footRight: 'Open tool →'
    }, 'err');
  }

  function renderBacking(host) {
    var root = host.shadowRoot || host.attachShadow({ mode: 'open' });
    root.innerHTML = shell({
      href: base + 'backing.html#latest',
      body: '<div class="top"><span class="dot"></span><span class="eyebrow">Kinesis backing · independent check</span></div><div class="sub">Loading dated snapshot…</div>',
      footLeft: 'Not affiliated with Kinesis', footRight: 'Verify →'
    });
    getBacking().then(function (data) {
      var latest = data.reports && data.reports[0];
      var meta = data.latest;
      if (!latest || !meta) throw new Error('The backing snapshot has no reports.');
      var choice = (host.getAttribute('data-metal') || 'both').toUpperCase();
      var metals = choice === 'KAU' || choice === 'KAG' ? [choice] : ['KAU', 'KAG'];
      var rows = '';
      var flags = '';
      metals.forEach(function (metal) {
        var result = latest.results[metal];
        var today = meta.againstToday[metal];
        if (!result || !today) return;
        var tokenChange = Number(today.tokenChangeSinceAudit);
        var changeText = (tokenChange > 0 ? '+' : tokenChange < 0 ? '−' : '') + Math.abs(tokenChange).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
        rows += '<div class="row"><span class="metal' + (metal === 'KAG' ? ' kag' : '') + '">' + metal + '</span><span class="big">' + pct(result.coveragePct) + '</span><span class="lbl">at audit ledger</span></div>' +
          '<div class="sub"><b>' + pct(today.coveragePct) + '</b> against today’s tokens (' + escapeHtml(changeText) + ' ' + metal + ' since the audit)</div>';
        if (result.statedPrecision === 'truncated') {
          var statedDecimals = result.statedTokens.indexOf('.') >= 0 ? result.statedTokens.split('.')[1].length : 0;
          flags += '<div class="precision">Precision note: ' + metal + ' letter figure truncates the replay at ' + statedDecimals + ' decimals (' + signed(result.statedDelta) + ' ' + metal + '). Counted as agreement; coverage uses the replay.</div>';
        } else if (!result.statedAgrees) {
          flags += '<div class="flag">' + metal + ' letter figure disagrees with the on-chain replay by ' + signed(result.statedDelta) + ' ' + metal + ' — see the evidence page.</div>';
        }
      });
      root.innerHTML = shell({
        href: base + 'backing.html#latest',
        body: '<div class="top"><span class="dot"></span><span class="eyebrow">Kinesis backing · independent check</span></div>' +
          '<div class="title">' + escapeHtml(latest.label) + ' audit vs on-chain tokens</div>' + rows + flags,
        meta: 'Audit inventory ' + escapeHtml(latest.inventoryDate) + ' · ' + escapeHtml(latest.auditor || 'Bureau Veritas') + ' · snapshot generated ' + escapeHtml(utcStamp(data.generatedAt)),
        footLeft: 'Independent · evidence linked', footRight: 'Verify →'
      });
    }).catch(function () {
      root.innerHTML = errorCard('Kinesis backing · badge unavailable', 'The backing snapshot could not be loaded. Open the tool for details.', base + 'backing.html');
    });
  }

  function renderRegistry(host) {
    var root = host.shadowRoot || host.attachShadow({ mode: 'open' });
    root.innerHTML = shell({
      href: base + 'address-check.html',
      body: '<div class="top"><span class="dot"></span><span class="eyebrow">Kinesis Address Check</span></div><div class="sub">Verifying registry signature in your browser…</div>',
      footLeft: 'Not affiliated with Kinesis', footRight: 'Check an address →'
    }, 'reg');
    getRegistryWrapper().then(function (wrapper) {
      return verifyRegistry(wrapper).then(function (info) {
        var entries = wrapper.document.payload.entries || [];
        root.innerHTML = shell({
          href: base + 'address-check.html',
          body: '<div class="top"><span class="dot"></span><span class="eyebrow">Kinesis Address Check</span></div>' +
            '<div class="title">Signed community registry</div>' +
            '<div class="row"><span class="big">' + entries.length + '</span><span class="lbl">pinned protocol accounts</span></div>' +
            '<div class="sub">Ed25519 signature verified in this browser · key <b>' + escapeHtml(info.keyId) + '</b></div>',
          meta: 'Snapshot generated ' + escapeHtml(utcStamp(wrapper.generatedAt)) + ' · not a payment approval · absence is not a safety verdict',
          footLeft: '8 pinned accounts · signed', footRight: 'Check an address →'
        }, 'reg');
      });
    }).catch(function () {
      root.innerHTML = errorCard('Kinesis Address Check · badge unavailable', 'The registry snapshot could not be loaded or its Ed25519 signature failed verification in this browser.', base + 'address-check.html');
    });
  }

  function renderAll() {
    var hosts = document.querySelectorAll('[data-kinesis-trust]');
    for (var i = 0; i < hosts.length; i++) {
      var host = hosts[i];
      if (host.getAttribute('data-kb-rendered') === '1') continue;
      var tool = host.getAttribute('data-kinesis-trust');
      if (tool !== 'backing' && tool !== 'registry') continue;
      host.setAttribute('data-kb-rendered', '1');
      if (tool === 'backing') renderBacking(host);
      else renderRegistry(host);
    }
  }

  window.KinesisTrustBadges = window.KinesisTrustBadges || { render: renderAll, base: base };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', renderAll);
  else renderAll();
})();
