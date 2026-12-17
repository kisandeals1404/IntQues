/**
 * Shared anti-fraud guard for timed exam / assignment pages.
 * Blocks copy/paste/right-click and common devtools shortcuts, and detects
 * tab-switching, fullscreen exit, and devtools being opened. Every detected
 * event is a "violation" — after `maxViolations` the caller is told to
 * terminate the attempt. Best-effort deterrent only: none of this can stop
 * a determined user with a second device, but it raises the bar and gives
 * something concrete to log server-side.
 *
 * Usage:
 *   var guard = new ExamIntegrity({
 *       maxViolations: 3,
 *       attemptId: 'abc123',   // when set, each violation is also POSTed to the server
 *                               // immediately (see reportUrl) so a page reload can't wipe
 *                               // the accumulated count — see AssignmentService#recordViolation.
 *       onWarning:   function (type, message, count, max) { ... },
 *       onTerminate: function (type, message) { ... }
 *   });
 *   guard.start();
 *   ...
 *   guard.stop();           // call when the attempt ends (submit/navigate away)
 *   guard.getReport();      // { violationCount, terminated, violationLog }
 */
(function (global) {
    'use strict';

    var LABELS = {
        'tab-switch':      'You switched tabs or windows.',
        'window-blur':     'You left this window: another window or app was in front.',
        'camera-lost':     'Your camera was turned off or disconnected.',
        'mic-lost':        'Your microphone was turned off or disconnected.',
        'second-screen':   'A second screen is connected. Use only this screen during the interview.',
        'face-lost':       'Your face was not visible on the camera for more than 30 seconds.',
        'fullscreen-exit': 'You exited fullscreen mode.',
        'copy':            'Copying question content is not allowed.',
        'paste':           'Pasting content is not allowed.',
        'cut':             'Cutting content is not allowed.',
        'context-menu':    'Right-click is disabled during the exam.',
        'devtools-key':    'Developer tools shortcuts are disabled.',
        'print':           'Printing is disabled during the exam.',
        'loud-audio':      'Sustained loud audio was detected — talking or a second person nearby is not allowed.',
        'camera-blocked':  'Your camera was turned off or disconnected.',
        'multiple-faces':  'More than one person was seen on your camera. Only you may be in the picture.',
        'mic-blocked':     'Your microphone was turned off or disconnected.'
    };

    var DEVTOOLS_KEYS = { i: 1, j: 1, c: 1 };

    function ExamIntegrity(opts) {
        opts = opts || {};
        this.maxViolations = opts.maxViolations || 3;
        this.onWarning      = opts.onWarning   || function () {};
        this.onTerminate    = opts.onTerminate || function () {};
        this.attemptId      = opts.attemptId   || null;
        this.reportUrl      = opts.reportUrl   || '/api/proctor/violation';
        this.onServer       = opts.onServer    || null;   // called with the server's JSON answer to each report (interviews: strikes / terminated)
        this.trackBlur = !!opts.trackBlur;                 // also count another window taking focus (side by side, second screen, Alt+Tab), and leaving the moment the page is hidden
        this.skipFullscreen = !!opts.skipFullscreen;       // screens that do not require fullscreen (a phone cannot) never count leaving it
        this.violationCount = 0;
        this.violationLog   = [];
        this.terminated     = false;
        this._active        = false;
        this._lastAt        = 0;
        this._wasHidden     = false;
        // armed:false = listeners are on but nothing counts yet (the "Ready to Begin?" screen); arm() on Start.
        this._armed         = opts.armed !== false;
        this.pending        = [];   // warning texts the student has not dismissed yet: every counted violation is shown
        this._handlers      = [];
    }

    /** Fire-and-forget POST — a failed/blocked report must never interrupt the exam, and the
     *  client-side count/log above still work as a fallback for this session either way. */
    ExamIntegrity.prototype._report = function (type) {
        if (!this.attemptId || typeof fetch !== 'function') return;
        try {
            var self = this;
            fetch(this.reportUrl, {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                body: 'attemptId=' + encodeURIComponent(this.attemptId) + '&type=' + encodeURIComponent(type)
            }).then(function (r) { return r.ok ? r.json() : null; })
              .then(function (d) { if (d && self.onServer) self.onServer(d, type); })
              .catch(function () {});
        } catch (e) { /* ignore — best-effort only */ }
    };

    /** Starts counting. Called when the student clicks Start / Resume; nothing before that is a violation. */
    ExamIntegrity.prototype.arm = function () { this._armed = true; this._lastAt = 0; };
    /** Stops counting without removing the listeners (a device check or a dialog is open: nothing then is a violation). */
    ExamIntegrity.prototype.disarm = function () { this._armed = false; this._wasHidden = false; };
    /** Reports an event that is not a strike (the face left the picture…): logged for the reviewer, never counted here. */
    ExamIntegrity.prototype.note = function (type) { if (this._active && this._armed && !this.terminated) this._report(type); };
    /** The student dismissed the warning: the next one starts a fresh list. */
    ExamIntegrity.prototype.acknowledge = function () { this.pending = []; };

    ExamIntegrity.prototype.register = function (type) {
        if (!this._active || !this._armed || this.terminated) return;
        var now = Date.now();
        if (now - this._lastAt < 700) return; // debounce rapid-fire duplicate events
        this._lastAt = now;

        this.violationCount++;
        this.violationLog.push(type + '@' + now);
        this._report(type);

        var message = LABELS[type] || 'Suspicious activity detected.';
        if (this.violationCount >= this.maxViolations) {
            this.terminated = true;
            this.onTerminate(type, message);
        } else {
            this.pending.push(message);
            this.onWarning(type, message, this.violationCount, this.maxViolations, this.pending.slice());
        }
    };

    /** Skips the warning budget entirely — for events serious enough (camera/mic lost while
     *  mandatory) that a single occurrence should end the attempt, not count toward maxViolations. */
    ExamIntegrity.prototype.registerFatal = function (type) {
        if (!this._active || !this._armed || this.terminated) return;
        this.terminated = true;
        this.violationCount++;
        this.violationLog.push(type + '@' + Date.now());
        this._report(type);
        this.onTerminate(type, LABELS[type] || 'Suspicious activity detected.');
    };

    ExamIntegrity.prototype._on = function (target, evt, fn, capture) {
        target.addEventListener(evt, fn, capture);
        this._handlers.push([target, evt, fn, capture]);
    };

    ExamIntegrity.prototype.start = function () {
        if (this._active) return;
        this._active = true;
        var self = this;

        // On touch devices a long-press (the normal way to select text / scroll-hold) raises 'contextmenu'
        // — that is not a right-click, so it is blocked but never counted as a violation.
        var isTouch = !!(global.matchMedia && global.matchMedia('(pointer: coarse)').matches);
        this._on(document, 'contextmenu', function (e) { e.preventDefault(); if (!isTouch) self.register('context-menu'); });
        this._on(document, 'copy',  function (e) { e.preventDefault(); self.register('copy'); });
        this._on(document, 'cut',   function (e) { e.preventDefault(); self.register('cut'); });
        this._on(document, 'paste', function (e) { e.preventDefault(); self.register('paste'); });
        this._on(document, 'dragstart', function (e) { e.preventDefault(); });

        this._on(document, 'keydown', function (e) {
            var k = e.key || '';
            var lower = k.toLowerCase();
            var isDevtoolsCombo = k === 'F12' || ((e.ctrlKey || e.metaKey) && e.shiftKey && DEVTOOLS_KEYS[lower]);
            var isViewSource    = (e.ctrlKey || e.metaKey) && lower === 'u';
            var isSave          = (e.ctrlKey || e.metaKey) && lower === 's';
            var isPrint         = (e.ctrlKey || e.metaKey) && lower === 'p';

            if (isDevtoolsCombo || isViewSource || isSave) {
                e.preventDefault();
                self.register('devtools-key');
            } else if (isPrint) {
                e.preventDefault();
                self.register('print');
            }
        });

        // trackBlur: leaving counts at the moment it happens (not when the person comes back), whether the page was hidden
        // (another tab, minimised) or only lost focus (another window beside it, a second screen, Alt+Tab). One strike per
        // time away.
        var away = false, blurTimer = null;
        function leave(type) {
            if (away || !self._armed || self.terminated) return;
            away = true;
            self.register(type);
        }
        function back() { away = false; clearTimeout(blurTimer); blurTimer = null; }
        this._on(document, 'visibilitychange', function () {
            if (document.hidden) {
                if (self.trackBlur) { leave('tab-switch'); return; }
                self._wasHidden = true;
            } else if (self.trackBlur) {
                back();
            } else if (self._wasHidden) {
                self._wasHidden = false;
                self.register('tab-switch');
            }
        });
        if (this.trackBlur) {
            this._on(global, 'blur', function () {
                clearTimeout(blurTimer);
                // A moment's grace: a click into the browser's own bar or a system popup is not "leaving".
                blurTimer = setTimeout(function () {
                    blurTimer = null;
                    if (!document.hidden && !document.hasFocus()) leave('window-blur');
                }, 1500);
            });
            this._on(global, 'focus', back);
        }

        var fsHandler = function () {
            var inFs = !!(document.fullscreenElement || document.webkitFullscreenElement);
            if (!inFs) self.register('fullscreen-exit');
        };
        if (!this.skipFullscreen) {
            this._on(document, 'fullscreenchange', fsHandler);
            this._on(document, 'webkitfullscreenchange', fsHandler);
        }

        // No window-size (outer vs inner) "dev tools open" heuristic: Chrome side panels, browser zoom and vertical tabs
        // all change that gap, so it flagged honest students. Only the explicit shortcuts above (F12, Ctrl+Shift+I/J/C,
        // Ctrl+U) count; they are blocked and counted when pressed.
    };

    ExamIntegrity.prototype.stop = function () {
        this._active = false;
        this._handlers.forEach(function (h) { h[0].removeEventListener(h[1], h[2], h[3]); });
        this._handlers = [];
    };

    ExamIntegrity.prototype.getReport = function () {
        return {
            violationCount: this.violationCount,
            terminated:     this.terminated,
            violationLog:   this.violationLog
        };
    };

    global.ExamIntegrity = ExamIntegrity;
})(window);
