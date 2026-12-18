/*
 * Face presence for AI interviews: "is exactly one face in front of the camera?" — runs in the candidate's browser.
 * - Uses the same self-hosted MediaPipe Face Landmarker as the eye-contact coach (no CDN), looking at the self-view
 *   about once a second. Each look is reduced to a face COUNT (0, 1, 2…). No picture or landmark leaves this file.
 * - Watch turns those counts into events: 'no-face' (nobody in the picture for a while), 'face-back', and
 *   'multiple-faces' (a second person). Events are for the reviewer / the strike rules, decided elsewhere.
 * Best-effort: a deterrent that raises the bar, not proof; it cannot see a second screen or someone out of frame.
 */
(function () {
    'use strict';
    // An absolute URL: import() resolves a bare '/static/...' against the calling script's base URL, which some browsers report as
    // about:blank (scripts run through a wrapper or an in-app browser) — "Failed to resolve module specifier". With the origin it always works.
    var BASE = ((window.location && window.location.origin && window.location.origin !== 'null') ? window.location.origin : '') + '/static/vendor/mediapipe';
    var loading = null;

    function load() {
        if (loading) return loading;
        loading = import(BASE + '/vision_bundle.mjs').then(function (m) {
            return m.FilesetResolver.forVisionTasks(BASE + '/wasm').then(function (fileset) {
                return m.FaceLandmarker.createFromOptions(fileset, {
                    baseOptions: { modelAssetPath: BASE + '/face_landmarker.task', delegate: 'CPU' },
                    runningMode: 'VIDEO', numFaces: 2, outputFaceBlendshapes: false
                });
            });
        });
        loading.catch(function (e) {
            loading = null;
            // Say why (shown by the device check, and reported once so /admin/errors shows which browsers cannot run it).
            var why = String((e && e.message) || e || 'unknown').replace(/\s+/g, ' ').slice(0, 120);
            if (window.IqFacePresence) window.IqFacePresence.lastError = why;
            setTimeout(function () { throw new Error('Face check could not load: ' + why + ' | ' + (navigator.userAgent || '').slice(0, 90)); }, 0);
        });
        return loading;
    }

    /** Pure: turns a stream of face counts into events. feed(count, nowMs) → array of event names (usually empty). */
    function Watch(opts) {
        opts = opts || {};
        this.noFaceMs = opts.noFaceMs || 6000;   // nobody in the picture this long = 'no-face'
        this.multiSamples = opts.multiSamples || 3; // this many looks in a row with 2+ faces = 'multiple-faces'
        this.awayMs = opts.awayMs || 8000;       // head turned away from the screen this long = 'looking-away'
        this.noSince = null; this.noFired = false; this.multiRun = 0; this.multiFired = false;
        this.awaySince = null; this.awayFired = false;
    }
    /** Pure: how far the head is turned, from three landmarks (nose tip, left and right cheek edge): 0 = facing the screen,
     *  about 0.5 = side-on. Null when it cannot be told. */
    function turn(nose, left, right) {
        if (!nose || !left || !right) return null;
        var w = right.x - left.x;
        if (!(Math.abs(w) > 1e-6)) return null;
        return Math.abs((nose.x - left.x) / w - 0.5);
    }
    Watch.prototype.feed = function (count, now, turned) {
        var out = [];
        if (count === 1 && turned != null) {
            if (turned > 0.2) {
                if (this.awaySince == null) this.awaySince = now;
                if (!this.awayFired && now - this.awaySince >= this.awayMs) { this.awayFired = true; out.push('looking-away'); }
            } else {
                if (this.awayFired) out.push('looking-back');
                this.awaySince = null; this.awayFired = false;
            }
        } else if (count !== 1) {
            // No face or two: not a head turn (those have their own events); a turn that was on ends here.
            if (this.awayFired) out.push('looking-back');
            this.awaySince = null; this.awayFired = false;
        }
        if (count === 0) {
            if (this.noSince == null) this.noSince = now;
            if (!this.noFired && now - this.noSince >= this.noFaceMs) { this.noFired = true; out.push('no-face'); }
        } else {
            if (this.noFired) out.push('face-back');
            this.noSince = null; this.noFired = false;
        }
        if (count >= 2) {
            this.multiRun++;
            if (!this.multiFired && this.multiRun >= this.multiSamples) { this.multiFired = true; out.push('multiple-faces'); }
        } else { this.multiRun = 0; this.multiFired = false; }
        return out;
    };

    /**
     * video: the self-view <video>. opts.everyMs (default 1000), opts.active(): false pauses looking.
     * onCount(n) after every look (n = faces); onEvent(name) from the Watch. start() resolves when the model is loaded,
     * rejects if it cannot be (old browser, no WebAssembly, offline): callers decide what that means.
     */
    function create(video, opts) {
        opts = opts || {};
        var every = opts.everyMs || 1000, timer = null, running = false, landmarker = null, lastTs = 0;
        var watch = new Watch(opts), last = -1;
        function tick() {
            timer = null;
            if (!running) return;
            try {
                var on = (!opts.active || opts.active()) && !document.hidden && video && video.readyState >= 2 && video.videoWidth > 0;
                if (on && landmarker) {
                    var ts = Math.max(performance.now(), lastTs + 1);
                    lastTs = ts;
                    var res = landmarker.detectForVideo(video, ts);
                    last = (res && res.faceLandmarks) ? res.faceLandmarks.length : 0;
                    var lm = last === 1 ? res.faceLandmarks[0] : null;
                    var turned = lm ? turn(lm[1], lm[234], lm[454]) : null;
                    if (opts.onCount) opts.onCount(last);
                    if (opts.onEvent) watch.feed(last, Date.now(), turned).forEach(opts.onEvent);
                }
            } catch (e) { /* a dropped frame is fine */ }
            if (running) timer = setTimeout(tick, every);
        }
        return {
            start: function () {
                if (typeof WebAssembly !== 'object') return Promise.reject(new Error('no WebAssembly'));
                return load().then(function (l) { landmarker = l; running = true; if (!timer) timer = setTimeout(tick, every); });
            },
            stop: function () { running = false; if (timer) { clearTimeout(timer); timer = null; } },
            count: function () { return last; }
        };
    }

    window.IqFacePresence = { create: create, Watch: Watch, turn: turn, load: load };
})();
