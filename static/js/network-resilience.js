/**
 * Autosave scheduler for timed exam/assignment pages — periodic + debounced, skips entirely
 * while offline, and flushes immediately the moment the connection is confirmed back — so a
 * candidate never loses more than one interval's worth of answers to a dropped connection, and
 * a flaky connection never wastes attempts firing autosaves that are certain to fail.
 *
 * The connection-status banner itself (red "reconnecting…" with a live retry count, green "back
 * online") is a site-wide singleton — see connectivity-banner.js, loaded on every page via
 * layout/header.ftl — not something this scheduler owns. This module only decides *when* to
 * save and feeds its own save outcomes into that shared banner via reportSuccess()/
 * reportFailure(), so an exam/assignment page's autosave failures show the same banner a dropped
 * connection anywhere else on the site would.
 *
 * This only ever softens data loss around a real submit — it never replaces or delays the
 * actual submit-with-retry flow (see quiz-play.ftl/assignment-play.ftl's own submit logic).
 *
 * Usage:
 *   var net = new NetworkResilience({
 *       intervalMs: 20000,
 *       onSave: function () { ... return the autosave fetch()'s promise ... }
 *   });
 *   net.start();
 *   net.notifyChange();   // call after any answer edit — debounced, so rapid edits coalesce
 *   net.flushNow();       // e.g. right before a page-hide/visibility-change beacon save
 *   net.isOnline();
 *   net.stop();           // call when the attempt ends (submit/navigate away)
 */
(function (global) {
    'use strict';

    function isOnline() {
        return global.IntQuesConnectivity ? global.IntQuesConnectivity.isOnline()
            : (typeof navigator === 'undefined' || navigator.onLine !== false);
    }

    function NetworkResilience(opts) {
        opts = opts || {};
        this.intervalMs     = opts.intervalMs || 20000;
        this.debounceMs     = opts.debounceMs || 2500;
        this.onSave         = opts.onSave || function () {};
        this._timer         = null;
        this._debounceTimer = null;
        this._unsubscribe   = null;
        this._active        = false;
    }

    /** Runs onSave() and — when it returns a promise (the expected/documented contract) —
     *  reports the real outcome to the shared connectivity banner. A non-promise return is
     *  tolerated (fire-and-forget) but can't drive the banner. */
    NetworkResilience.prototype._runSave = function () {
        var result;
        try { result = this.onSave(); } catch (e) { result = null; }
        if (result && typeof result.then === 'function') {
            var conn = global.IntQuesConnectivity;
            result.then(function () { if (conn) conn.reportSuccess(); })
                  .catch(function () { if (conn) conn.reportFailure(); });
        }
    };

    NetworkResilience.prototype.start = function () {
        if (this._active) return;
        this._active = true;
        var self = this;

        if (global.IntQuesConnectivity) {
            var listener = function (online) {
                if (online) self.flushNow(); // don't wait for the next tick once back online
            };
            global.IntQuesConnectivity.onChange(listener);
            // Removed again in stop(): it used to stay registered, so coming back online after the
            // attempt was submitted still fired an autosave for an attempt that had already ended.
            this._unsubscribe = function () {
                if (global.IntQuesConnectivity.offChange) global.IntQuesConnectivity.offChange(listener);
            };
        }

        this._timer = setInterval(function () {
            if (isOnline()) self._runSave();
        }, this.intervalMs);
    };

    /** Call after any state change worth saving — debounced so a burst of edits (fast-clicking
     *  through answers) coalesces into one autosave instead of one per click. */
    NetworkResilience.prototype.notifyChange = function () {
        if (!this._active) return;
        var self = this;
        clearTimeout(this._debounceTimer);
        this._debounceTimer = setTimeout(function () {
            if (isOnline()) self._runSave();
        }, this.debounceMs);
    };

    /** Immediate save attempt, bypassing the debounce/interval. */
    NetworkResilience.prototype.flushNow = function () {
        clearTimeout(this._debounceTimer);
        if (this._active && isOnline()) this._runSave();
    };

    NetworkResilience.prototype.isOnline = isOnline;

    NetworkResilience.prototype.stop = function () {
        this._active = false;
        clearInterval(this._timer);
        clearTimeout(this._debounceTimer);
        if (this._unsubscribe) { this._unsubscribe(); this._unsubscribe = null; }
    };

    global.NetworkResilience = NetworkResilience;
})(window);
