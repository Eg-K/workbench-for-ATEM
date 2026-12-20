/* Bridge for ATEM — client for the browser.
 *
 * Include it in a page served by the bridge:   <script src="/bridge-client.js"></script>
 * If the same page is opened from disk, there is no file at this address and window.AtemBridge does not appear —
 * the page works with files as before. This is how Workbench tells "bridge present" from "no bridge".
 *
 *   AtemBridge.status()      → state of the link to the switcher
 *   AtemBridge.connect()     → connect (the bridge connects on demand anyway)
 *   AtemBridge.disconnect()  → close the connection cleanly
 *   AtemBridge.macros()      → list of slots: {slots:[{index,isUsed,name,description}], player, slotNumberBase}
 *   AtemBridge.backup()      → back up all macros on the bridge side
 *   AtemBridge.backups()     → list of backups
 *   AtemBridge.backupInfo(n) → the slots of one backup (0.12)
 *   AtemBridge.restorePlan(name, indexes) → restore review and a confirmation key (0.12)
 *   AtemBridge.restoreExecute(token, count)  → write; count — the number of slots typed by the person
 *   AtemBridge.clearPlan(index)              → clear review and a confirmation key (0.12)
 *   AtemBridge.clearExecute(token, number)   → clear; number — the slot number typed by the person
 *   AtemBridge.workbenches() → all Workbench versions next to the bridge (0.12)
 *   AtemBridge.shutdown()    → stop the bridge (0.12)
 *   AtemBridge.login(pwd)    → sign in, if the bridge has a password
 *   AtemBridge.on(fn)        → events: fn(type, data); type: status | log | macro | player | progress |
 *                              bridge-lost (the bridge does not answer) | bridge-back (answers again)
 *
 * Errors are exceptions with the fields code (BAD_INPUT, PAUSED, NO_RESPONSE, LOGIN…) and status (HTTP).
 * 0.12.1: and key — the exact reason (wrong-count, slot-busy, busy-operation…), params — its numbers and names.
 * The error text comes from the bridge; Workbench writes its own text by key.
 */
(function (global) {
  'use strict';

  var listeners = [];
  var source = null;
  var lost = false;

  function call(method, url, body) {
    var init = { method: method, credentials: 'same-origin', headers: { 'X-Atem-Bridge': '1' } };
    if (body !== undefined) {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    return fetch(url, init).then(function (r) {
      return r.json().catch(function () { return null; }).then(function (data) {
        if (!r.ok || !data || data.ok === false) {
          var err = new Error((data && data.error) || ('The bridge answered with an error ' + r.status));
          err.code = data && data.code;
          err.key = (data && data.key) || null;
          err.params = (data && data.params) || null;
          err.status = r.status;
          throw err;
        }
        return data;
      });
    }, function () {
      var err = new Error('The bridge does not answer. The program may be closed.');
      err.code = 'BRIDGE_DOWN';
      err.key = 'bridge-down';
      err.status = 0;
      throw err;
    });
  }

  function emit(type, data) {
    for (var i = 0; i < listeners.length; i++) {
      try { listeners[i](type, data); } catch (e) { setTimeout(function () { throw e; }); }
    }
  }

  function ensureEvents() {
    if (source) return;
    source = new EventSource('/api/events');
    ['status', 'log', 'macro', 'player', 'progress'].forEach(function (type) {
      source.addEventListener(type, function (ev) {
        var data;
        try { data = JSON.parse(ev.data); } catch (e) { return; }
        if (lost) { lost = false; emit('bridge-back', {}); }
        emit(type, data);
      });
    });
    source.onerror = function () {
      if (!lost) { lost = true; emit('bridge-lost', {}); }
      // Normally EventSource reconnects by itself every 3 s — this is the browser's link to the bridge, not to the switcher.
      // If the bridge answered with an error (for example, a password is needed after a restart), the stream closes
      // for good — then try to open it again every 5 s.
      if (source && source.readyState === 2) {
        source = null;
        setTimeout(function () { if (listeners.length) ensureEvents(); }, 5000);
      }
    };
  }

  global.AtemBridge = {
    status: function () { return call('GET', '/api/status'); },
    connect: function () { return call('POST', '/api/connect', {}); },
    disconnect: function () { return call('POST', '/api/disconnect', {}); },
    macros: function () { return call('GET', '/api/macros'); },
    backup: function () { return call('POST', '/api/backup', {}); },
    backups: function () { return call('GET', '/api/backups'); },
    backupInfo: function (name) { return call('GET', '/api/backups/' + encodeURIComponent(name)); },
    restorePlan: function (name, indexes) { return call('POST', '/api/restore/plan', { backup: name, indexes: indexes }); },
    restoreExecute: function (token, count) { return call('POST', '/api/restore/execute', { token: token, confirm: count }); },
    clearPlan: function (index) { return call('POST', '/api/clear/plan', { index: index }); },
    clearExecute: function (token, number) { return call('POST', '/api/clear/execute', { token: token, confirm: number }); },
    workbenches: function () { return call('GET', '/api/workbenches'); },
    shutdown: function () { return call('POST', '/api/shutdown', {}); },
    login: function (password) { return call('POST', '/api/login', { password: password }); },
    on: function (fn) {
      listeners.push(fn);
      ensureEvents();
      return function off() {
        listeners = listeners.filter(function (f) { return f !== fn; });
      };
    },
  };
})(window);
