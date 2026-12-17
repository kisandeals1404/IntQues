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
    var BASE = '/static/vendor/mediapipe';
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
        loading.catch(function () { loading = null; });
        return loading;
    }

    /** Pure: turns a stream of face counts into events. feed(count, nowMs) → array of event names (usually empty). */
    function Watch(opts) {
        opts = opts || {};
        this.noFaceMs = opts.noFaceMs || 6000;   // nobody in the picture this long = 'no-face'
        this.multiSamples = opts.multiSamples || 3; // this many looks in a row with 2+ faces = 'multiple-faces'
        this.noSince = null; this.noFired = false; this.multiRun = 0; this.multiFired = false;
    }
    Watch.prototype.feed = function (count, now) {
        var out = [];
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
                    if (opts.onCount) opts.onCount(last);
                    if (opts.onEvent) watch.feed(last, Date.now()).forEach(opts.onEvent);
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

    window.IqFacePresence = { create: create, Watch: Watch, load: load };
})();
