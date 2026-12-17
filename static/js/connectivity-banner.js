/**
 * Site-wide connection-status banner — loaded unconditionally on every page (see
 * layout/header.ftl, right next to csrf.js), not just exam/assignment screens. A dropped or
 * flaky connection can hit an admin mid-upload, an instructor mid-grading, or a student
 * mid-exam just as easily, so the same red "reconnecting" indicator with a live retry count
 * belongs everywhere, not only on the pages sophisticated enough to autosave.
 *
 * Reacts to the browser's own online/offline events (the same signal every mainstream site
 * uses for this — no continuous background polling while the connection is healthy, so this
 * costs nothing on a normal page view). On 'offline', and on 'online' too (a browser's "online"
 * event fires the instant the network interface itself comes up, which can be well before real
 * internet access is actually restored — a captive portal is the classic case), it verifies
 * against the app's own /actuator/health endpoint and keeps retrying on a short interval,
 * incrementing a visible attempt counter, until a check actually succeeds.
 *
 * Page-specific code that makes its own requests (quiz-play.ftl/assignment-play.ftl's autosave,
 * in particular) can feed its own request outcomes in via reportFailure()/reportSuccess() so a
 * flaky-but-nominally-online connection that's failing real requests shows the same banner,
 * without this file needing to patch window.fetch globally (which would risk false positives
 * from unrelated intentionally-aborted/CORS-failed requests elsewhere on the site).
 *
 * Public API: window.IntQuesConnectivity = { isOnline(), onChange(fn), reportFailure(), reportSuccess() }
 */
(function (global) {
    'use strict';

    var PING_URL          = '/actuator/health';
    var RETRY_INTERVAL_MS = 5000;
    var PING_TIMEOUT_MS   = 4000;

    var state      = 'online'; // 'online' | 'trouble'
    var retryCount = 0;
    var retryTimer = null;
    var banner     = null;
    var listeners  = [];
    // The "Back online" banner's auto-hide: cancelled if the connection drops again within its 3 s, or
    // it hid the fresh "Connection lost" banner while still offline.
    var hideTimer  = null;

    function ensureBanner() {
        if (banner) return banner;
        var el = document.createElement('div');
        el.className = 'net-status-banner';
        el.setAttribute('role', 'status');
        el.setAttribute('aria-live', 'polite');
        document.body.appendChild(el);
        banner = el;
        return el;
    }

    function renderTrouble() {
        clearTimeout(hideTimer);
        var el = ensureBanner();
        el.className = 'net-status-banner net-status-banner--offline net-status-banner--visible';
        var attempt = retryCount > 0 ? ' (retry attempt ' + retryCount + ')' : '';
        el.innerHTML = '<i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i> ' +
            'Connection lost — reconnecting…' + attempt;
    }

    function renderRecovered() {
        var el = ensureBanner();
        el.className = 'net-status-banner net-status-banner--online net-status-banner--visible';
        el.innerHTML = '<i class="fa-solid fa-check" aria-hidden="true"></i> Back online.';
        clearTimeout(hideTimer);
        hideTimer = setTimeout(function () {
            if (banner && state === 'online') banner.classList.remove('net-status-banner--visible');
        }, 3000);
    }

    function notify(online) {
        listeners.forEach(function (fn) {
            try { fn(online); } catch (e) { /* a listener's own bug shouldn't break this */ }
        });
    }

    function enterTrouble() {
        retryCount++;
        if (state !== 'trouble') {
            state = 'trouble';
            notify(false);
        }
        renderTrouble();
        clearTimeout(retryTimer);
        retryTimer = setTimeout(ping, RETRY_INTERVAL_MS);
    }

    function leaveTrouble() {
        clearTimeout(retryTimer);
        if (state === 'trouble') {
            state = 'online';
            retryCount = 0;
            renderRecovered();
            notify(true);
        }
    }

    /** One real connectivity check against the app itself — a browser-level 'online' event
     *  alone isn't proof of actual internet access. */
    function ping() {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
            enterTrouble();
            return;
        }
        var controller = (typeof AbortController !== 'undefined') ? new AbortController() : null;
        var timeoutId = controller ? setTimeout(function () { controller.abort(); }, PING_TIMEOUT_MS) : null;
        fetch(PING_URL, { method: 'GET', cache: 'no-store', signal: controller ? controller.signal : undefined })
            .then(function (r) {
                if (timeoutId) clearTimeout(timeoutId);
                if (r.ok) leaveTrouble(); else enterTrouble();
            })
            .catch(function () {
                if (timeoutId) clearTimeout(timeoutId);
                enterTrouble();
            });
    }

    function init() {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
            enterTrouble();
        }
        global.addEventListener('offline', enterTrouble);
        global.addEventListener('online', ping); // verify — don't just trust the event
    }

    global.IntQuesConnectivity = {
        isOnline:     function ()  { return state === 'online'; },
        onChange:     function (fn) { if (typeof fn === 'function') listeners.push(fn); },
        // One-shot reconnect callbacks (exam/assignment auto-submit retry, see quiz-play.ftl /
        // assignment-play.ftl) never called this after firing — harmless (bounded per submit
        // attempt) but a real leak with zero cleanup path otherwise.
        offChange:    function (fn) {
            var i = listeners.indexOf(fn);
            if (i !== -1) listeners.splice(i, 1);
        },
        // For page-specific code with its own periodic requests (autosave, etc.) to feed
        // their real outcomes into the same shared banner.
        reportFailure: enterTrouble,
        reportSuccess: leaveTrouble
    };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})(window);
