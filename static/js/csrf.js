/**
 * Sitewide CSRF token plumbing — pairs with CsrfProtectionFilter on the backend.
 *
 * The server mirrors the session's CSRF token into a readable "XSRF-TOKEN" cookie.
 * This script echoes that value back on every state-changing request so the server
 * can confirm the request actually originated from a page we served (a forged
 * cross-site request can make the browser attach the session cookie, but it can't
 * read this cookie's value to reproduce a matching token/header).
 *
 * Loaded unconditionally, un-deferred, from <head> — see layout/header.ftl — so it
 * patches window.fetch before any other script has a chance to call it.
 */
(function () {
    'use strict';

    function readCookie(name) {
        var pattern = new RegExp('(?:^|; )' + name.replace(/([.$?*|{}()\[\]\\/+^])/g, '\\$1') + '=([^;]*)');
        var match = document.cookie.match(pattern);
        return match ? decodeURIComponent(match[1]) : null;
    }

    function csrfToken() {
        return readCookie('XSRF-TOKEN');
    }

    var STATE_CHANGING = { POST: 1, PUT: 1, PATCH: 1, DELETE: 1 };

    // 1) fetch() — attach X-XSRF-TOKEN to same-origin, state-changing requests.
    var originalFetch = window.fetch;
    if (typeof originalFetch === 'function') {
        window.fetch = function (input, init) {
            try {
                if (typeof input === 'string' || input instanceof URL) {
                    var method = ((init && init.method) || 'GET').toUpperCase();
                    if (STATE_CHANGING[method]) {
                        var target = new URL(input, window.location.href);
                        if (target.origin === window.location.origin) {
                            var token = csrfToken();
                            if (token) {
                                init = init || {};
                                var headers = new Headers(init.headers || {});
                                if (!headers.has('X-XSRF-TOKEN')) headers.set('X-XSRF-TOKEN', token);
                                init.headers = headers;
                            }
                        }
                    }
                }
            } catch (e) { /* fall through and send the request unmodified */ }
            return originalFetch.call(this, input, init);
        };
    }

    // 2) Plain <form method="post"> submits (full-page navigation) — inject a hidden field.
    document.addEventListener('submit', function (evt) {
        var form = evt.target;
        if (!form || form.tagName !== 'FORM') return;
        var method = (form.getAttribute('method') || 'get').toLowerCase();
        if (method !== 'post') return;
        if (form.querySelector('input[name="_csrf"]')) return;
        var token = csrfToken();
        if (!token) return;
        var field = document.createElement('input');
        field.type = 'hidden';
        field.name = '_csrf';
        field.value = token;
        form.appendChild(field);
    }, true);

    // 2b) One submit at a time: a double click on a full-page POST form sent it twice — two
    //     assignments, two invites, AI credits spent twice. Runs last (bubble phase), so forms
    //     whose own script took over the submit (fetch, the confirm dialog) are left alone. The
    //     submit buttons are only marked busy, never disabled: a disabled submitter drops its
    //     name/value from the posted data. Released after a while, for forms that download a file
    //     instead of leaving the page, and when the page comes back from the back/forward cache.
    var SUBMIT_HOLD_MS = 8000;
    // Many forms' own onsubmit disables the button and swaps in "Sending…". Snapshot the submit
    // buttons first (capture phase runs before those handlers), so a page restored from the
    // back/forward cache gets working buttons back instead of a dead "Sending…" one.
    var snapped = [];
    document.addEventListener('submit', function (evt) {
        var form = evt.target;
        if (!form || form.tagName !== 'FORM') return;
        if ((form.getAttribute('method') || 'get').toLowerCase() !== 'post') return;
        var buttons = form.querySelectorAll('button[type="submit"], button:not([type]), input[type="submit"]');
        Array.prototype.forEach.call(buttons, function (b) {
            if (b.disabled || b.__iqSnap) return;
            b.__iqSnap = { html: b.tagName === 'BUTTON' ? b.innerHTML : null };
            snapped.push(b);
        });
    }, true);
    document.addEventListener('submit', function (evt) {
        var form = evt.target;
        if (!form || form.tagName !== 'FORM' || evt.defaultPrevented) return;
        if ((form.getAttribute('method') || 'get').toLowerCase() !== 'post') return;
        if (form.hasAttribute('data-allow-resubmit') || (form.getAttribute('target') || '').toLowerCase() === '_blank') return;
        var last = Number(form.getAttribute('data-submitted-at') || 0);
        if (last && Date.now() - last < SUBMIT_HOLD_MS) {
            evt.preventDefault();
            return;
        }
        form.setAttribute('data-submitted-at', String(Date.now()));
        var buttons = form.querySelectorAll('button[type="submit"], button:not([type]), input[type="submit"]');
        Array.prototype.forEach.call(buttons, function (b) { b.setAttribute('aria-busy', 'true'); b.classList.add('is-submitting'); });
        setTimeout(function () {
            form.removeAttribute('data-submitted-at');
            Array.prototype.forEach.call(buttons, function (b) { b.removeAttribute('aria-busy'); b.classList.remove('is-submitting'); });
        }, SUBMIT_HOLD_MS);
    });
    window.addEventListener('pageshow', function (e) {
        if (!e.persisted) return;
        Array.prototype.forEach.call(document.querySelectorAll('form[data-submitted-at]'), function (f) {
            f.removeAttribute('data-submitted-at');
        });
        Array.prototype.forEach.call(document.querySelectorAll('.is-submitting'), function (b) {
            b.removeAttribute('aria-busy'); b.classList.remove('is-submitting');
        });
        snapped.forEach(function (b) {
            var s = b.__iqSnap;
            b.__iqSnap = null;
            if (!s || !b.disabled) return;
            b.disabled = false;
            if (s.html !== null) b.innerHTML = s.html;
        });
        snapped = [];
    });

    // What this browser keeps for the signed-in account (recent searches, a resume draft with name and
    // phone, unsent interview answers, in-progress quiz/exam answers): cleared on sign-out, so the next
    // person on a shared computer doesn't see it. Device preferences (theme, list view) stay.
    function forgetAccountData() {
        var prefixes = ['iq.recentSearches', 'iq-form-draft:', 'intques-resume-draft:', 'iv-draft:', 'intques-asn-progress:', 'intques-quiz-progress:'];
        [window.localStorage, window.sessionStorage].forEach(function (store) {
            try {
                for (var i = store.length - 1; i >= 0; i--) {
                    var k = store.key(i);
                    if (k && prefixes.some(function (p) { return k.indexOf(p) === 0; })) store.removeItem(k);
                }
            } catch (e) { /* storage off */ }
        });
    }
    window.IntQuesForgetAccountData = forgetAccountData;

    // 3) Sign Out links (<a href="/logout" data-logout>) — signing out is a POST, so a link on
    //    another site can't do it. The click posts a form carrying the token; without a token (or
    //    with scripts off) the link's plain GET shows the "Sign out?" page instead.
    document.addEventListener('click', function (evt) {
        var link = evt.target && evt.target.closest ? evt.target.closest('a[data-logout]') : null;
        if (!link || evt.defaultPrevented || evt.button !== 0
                || evt.metaKey || evt.ctrlKey || evt.shiftKey || evt.altKey) return;
        var token = csrfToken();
        if (!token) return;
        evt.preventDefault();
        forgetAccountData();
        var form = document.createElement('form');
        form.method = 'post';
        form.action = link.getAttribute('href') || '/logout';
        form.style.display = 'none';
        var field = document.createElement('input');
        field.type = 'hidden';
        field.name = '_csrf';
        field.value = token;
        form.appendChild(field);
        document.body.appendChild(form);
        form.submit();
    });
})();

/* ── window.iqCopy(text): copy to the clipboard with fallbacks ─────────────────────────────────
   Lives here because this is the one script every page loads synchronously. navigator.clipboard
   is missing on plain http and some older/in-app browsers (WhatsApp, Instagram), and writeText can
   be refused; calling it bare either threw or failed silently, so "Copy link" did nothing. Order:
   Clipboard API → hidden-textarea execCommand('copy') → a prompt with the text selected for manual
   copying. The returned promise resolves only when the text really was copied, so callers' "Copied!"
   hint never shows for the prompt path (that promise just stays pending — nothing to report). */
(function () {
    if (window.iqCopy) return;
    function legacyCopy(text) {
        try {
            var ta = document.createElement('textarea');
            ta.value = text;
            ta.setAttribute('readonly', '');
            ta.style.position = 'fixed';
            ta.style.top = '-1000px';
            document.body.appendChild(ta);
            ta.select();
            var ok = document.execCommand('copy');
            ta.remove();
            return ok;
        } catch (e) {
            return false;
        }
    }
    window.iqCopy = function (text) {
        var viaApi = navigator.clipboard && navigator.clipboard.writeText
            ? navigator.clipboard.writeText(text)
            : Promise.reject(new Error('no clipboard API'));
        return viaApi.catch(function () {
            if (legacyCopy(text)) return;
            if (window.IntQuesConfirm && IntQuesConfirm.copyText) IntQuesConfirm.copyText('Copy this link', text);
            return new Promise(function () {});
        });
    };
})();
