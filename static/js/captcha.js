/**
 * Cloudflare Turnstile helper for the login and sign-up pages (window.IqCaptcha).
 *
 * The page opts in with <meta name="iq-captcha" content="SITE_KEY"> (only login/signup render it,
 * and only when the server has keys — see TurnstileService). Without that meta tag getToken()
 * resolves to '' straight away, so the rest of the site never loads Cloudflare's script.
 *
 * IqCaptcha.getToken('containerId') → Promise<string>. The widget is "interaction-only": real
 * people usually see nothing; when Cloudflare wants a click, the box appears in that container.
 * Tokens are single-use, so every send asks for a fresh one.
 */
(function () {
    'use strict';

    var meta = document.querySelector('meta[name="iq-captcha"]');
    var siteKey = meta ? (meta.getAttribute('content') || '').trim() : '';
    var scriptPromise = null;
    var widgets = {};   // containerId -> widgetId
    var pending = {};   // containerId -> {resolve, reject, timer}

    function loadScript() {
        if (window.turnstile) return Promise.resolve();
        if (scriptPromise) return scriptPromise;
        scriptPromise = new Promise(function (resolve, reject) {
            var s = document.createElement('script');
            s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
            s.async = true;
            s.defer = true;
            // A stalled request fires neither event: without this the Log in / Sign up button spun for good.
            var timer = setTimeout(function () { scriptPromise = null; s.remove(); reject(new Error('load')); }, 20000);
            s.onload = function () { clearTimeout(timer); resolve(); };
            s.onerror = function () { clearTimeout(timer); scriptPromise = null; reject(new Error('load')); };
            document.head.appendChild(s);
        });
        return scriptPromise;
    }

    function settle(id, err, token) {
        var p = pending[id];
        if (!p) return;
        delete pending[id];
        clearTimeout(p.timer);
        if (err) p.reject(err); else p.resolve(token);
    }

    // Runs the check (script, widget, token). getToken() and prefetch() both use it.
    function solve(containerId) {
        if (!siteKey) return Promise.resolve('');
        return loadScript().then(function () {
            return new Promise(function (resolve, reject) {
                var box = document.getElementById(containerId);
                if (!box) { resolve(''); return; }
                settle(containerId, new Error('replaced')); // a previous, unfinished request
                pending[containerId] = {
                    resolve: resolve,
                    reject: reject,
                    // Long enough to solve a visible challenge; then give the user a clear retry.
                    timer: setTimeout(function () {
                        settle(containerId, new Error('timeout'));
                    }, 90000)
                };
                if (widgets[containerId] === undefined) {
                    widgets[containerId] = window.turnstile.render(box, {
                        sitekey: siteKey,
                        appearance: 'interaction-only',
                        execution: 'execute',
                        theme: document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light',
                        size: 'flexible',
                        callback: function (token) { settle(containerId, null, token); },
                        'error-callback': function () { settle(containerId, new Error('error')); return true; },
                        'expired-callback': function () { /* a fresh one is fetched on the next send */ }
                    });
                } else {
                    window.turnstile.reset(widgets[containerId]);
                }
                window.turnstile.execute(widgets[containerId]);
            });
        }).catch(function (err) {
            if (err && err.message === 'replaced') throw err;
            throw new Error(err && err.message === 'load'
                ? 'The security check couldn’t load. Check your connection (or turn off an ad blocker) and try again.'
                : 'The security check didn’t finish. Please try again.');
        });
    }

    var ready = {};     // containerId -> {token, at}: a check finished before anyone clicked
    var inflight = {};  // containerId -> promise of a check that is still running
    var MAX_AGE_MS = 240000; // Cloudflare tokens last 5 minutes; use them within 4

    /** Starts the check early, so by the time the person presses the button the token is usually ready. */
    function prefetch(containerId) {
        if (!siteKey || ready[containerId] || inflight[containerId] || !document.getElementById(containerId)) return;
        var p = solve(containerId);
        inflight[containerId] = p;
        p.then(function (token) {
            if (inflight[containerId] !== p) return; // already taken by a click
            delete inflight[containerId];
            if (token) ready[containerId] = { token: token, at: Date.now() };
        }, function () {
            if (inflight[containerId] === p) delete inflight[containerId];
        });
    }

    /** A ready token if there is one, else the running check, else a fresh check. Tokens are single-use. */
    function getToken(containerId) {
        if (!siteKey) return Promise.resolve('');
        var r = ready[containerId];
        if (r) {
            delete ready[containerId];
            if (r.token && Date.now() - r.at < MAX_AGE_MS) return Promise.resolve(r.token);
        }
        var running = inflight[containerId];
        if (running) { delete inflight[containerId]; return running; }
        return solve(containerId);
    }

    // Warm up on pages that use it: load the script, then start the check so the first click doesn't wait for it.
    function warm() {
        loadScript().then(function () {
            prefetch('signupCaptcha');
            prefetch('loginCaptcha');
        }, function () { /* the click reports it */ });
    }
    if (siteKey) {
        if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', warm);
        else warm();
    }

    window.IqCaptcha = { enabled: !!siteKey, getToken: getToken, prefetch: prefetch };
})();
