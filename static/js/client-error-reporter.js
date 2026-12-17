/**
 * Reports uncaught JS errors and unhandled promise rejections to the backend so a frontend
 * bug surfaces in /admin/errors + the support-team email alert the same way a server-side
 * 500 does, instead of only ever showing up in a browser console nobody is watching.
 *
 * Loaded unconditionally from <head>, right after csrf.js (see layout/header.ftl) — errors can
 * happen before any other script finishes loading, so this has to be armed as early as possible.
 */
(function () {
    'use strict';

    var ENDPOINT = '/api/client-errors';
    var MAX_REPORTS_PER_PAGE = 5;
    var sentCount = 0;
    var seenMessages = Object.create(null);

    // Errors thrown by browser extensions (ad blockers, password managers, privacy tools)
    // fire in the page's own global scope, so window's error/unhandledrejection listeners
    // catch them exactly like a real app bug — with no app code anywhere on the call stack
    // to blame it on. Filtering these out here (before the network call) keeps /admin/errors
    // and the support-inbox alert email focused on IntQues's own bugs.
    //
    // "Permissions check failed" specifically: seen from the assignment-play proctoring gate
    // (see exam-proctor.js), which prompts for camera/mic — a plausible trigger for a
    // permissions-snooping extension, but the string isn't thrown anywhere in this codebase
    // and exam-proctor.js's own getUserMedia call already has a .catch (assignment-play.ftl),
    // so it can't be the unhandled source.
    var NOISY_MESSAGE_SUBSTRINGS = [
        'Permissions check failed',
        // Chrome extension messaging error — fires when an extension's own background script
        // never replies to its own runtime.sendMessage; nothing to do with this page.
        'message channel closed before a response was received',
        'A listener indicated an asynchronous response by returning true',
        // Safari/older-browser quirk when window.onerror can't see a cross-origin script's
        // real message (extension content scripts included) — no actionable detail either way.
        'Script error.',
    ];

    function isExtensionOrBrowserNoise(message, stack) {
        var text = String(message || '');
        for (var i = 0; i < NOISY_MESSAGE_SUBSTRINGS.length; i++) {
            if (text.indexOf(NOISY_MESSAGE_SUBSTRINGS[i]) !== -1) return true;
        }
        // chrome-extension:// / moz-extension:// / safari-web-extension:// frames in the stack
        // mean the throw happened in extension code, not ours, regardless of the message text.
        return /-extension:\/\//.test(String(stack || ''));
    }

    function report(message, stack) {
        if (isExtensionOrBrowserNoise(message, stack)) return;
        if (sentCount >= MAX_REPORTS_PER_PAGE) return;
        var key = String(message).slice(0, 300);
        if (seenMessages[key]) return;
        seenMessages[key] = true;
        sentCount++;

        try {
            var body = JSON.stringify({
                message: key,
                stack: stack ? String(stack).slice(0, 8000) : undefined,
                // Path only: a query string can carry invite, reset or share tokens, which don't belong in an error log.
                url: (window.location.origin + window.location.pathname).slice(0, 500),
                platform: 'WEB',
            });
            if (navigator.sendBeacon) {
                navigator.sendBeacon(ENDPOINT, new Blob([body], { type: 'application/json' }));
            } else {
                fetch(ENDPOINT, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body, keepalive: true });
            }
        } catch (e) { /* never let error reporting itself throw */ }
    }

    window.addEventListener('error', function (event) {
        // Ignore resource load failures (broken image/script src) — event.error is only set
        // for actual script exceptions, not asset 404s, and those aren't actionable here.
        if (!event.error) return;
        report(event.message, event.error && event.error.stack);
    });

    window.addEventListener('unhandledrejection', function (event) {
        var reason = event.reason;
        var message = reason && reason.message ? reason.message : String(reason);
        var stack = reason && reason.stack ? reason.stack : undefined;
        report('Unhandled promise rejection: ' + message, stack);
    });
})();
