/*
 * Eye contact coach: runs entirely in the candidate's browser.
 * - MediaPipe Face Landmarker (Apache-2.0, self-hosted under /static/vendor/mediapipe, no CDN) looks at the self-view
 *   video about three times a second.
 * - Each look is reduced to two yes/no answers: "a face is in the picture" and "it is turned towards the camera and
 *   the eyes are not clearly off to the side or down". The picture itself is never stored, drawn or sent.
 * - Only running counts leave this file (peek/take): checks made, share looking, share in frame. The room sends those
 *   three numbers with each answer. No landmarks, no images.
 * The thresholds are a heuristic (head turn from nose position between the cheeks, eye direction from the model's
 * eye-look scores); they are tuned for a laptop or phone camera at arm's length, not a precise gaze tracker.
 */
(function () {
    'use strict';
    // An absolute URL: import() resolves a bare '/static/...' against the calling script's base URL, which some browsers report as
    // about:blank (scripts run through a wrapper or an in-app browser) — "Failed to resolve module specifier". With the origin it always works.
    var BASE = ((window.location && window.location.origin && window.location.origin !== 'null') ? window.location.origin : '') + '/static/vendor/mediapipe';
    var EVERY_MS = 350;
    // Nose tip, left/right cheek edge, forehead, chin in the 478-point mesh.
    var NOSE = 1, CHEEK_L = 234, CHEEK_R = 454, FOREHEAD = 10, CHIN = 152;

    function score(blend, name) {
        for (var i = 0; i < blend.length; i++) if (blend[i].categoryName === name) return blend[i].score;
        return 0;
    }

    /** Pure: one face (landmarks + eye-look blendshapes) → { face:true, look:boolean }. Exported for tests. */
    function judge(lm, blend) {
        if (!lm || lm.length < 455) return { face: false, look: false };
        var width = lm[CHEEK_R].x - lm[CHEEK_L].x;
        var height = lm[CHIN].y - lm[FOREHEAD].y;
        if (!(width > 0.04) || !(height > 0.04)) return { face: true, look: false }; // too small or sideways
        var yaw = (lm[NOSE].x - lm[CHEEK_L].x) / width;      // 0.5 = facing the camera
        var pitch = (lm[NOSE].y - lm[FOREHEAD].y) / height;  // about 0.55 to 0.65 when level
        var headOk = yaw > 0.36 && yaw < 0.64 && pitch > 0.42 && pitch < 0.76;
        var h = 0, v = 0;
        if (blend && blend.length) {
            var nearL = score(blend, 'eyeLookInLeft'), outL = score(blend, 'eyeLookOutLeft'), nearR = score(blend, 'eyeLookInRight'), outR = score(blend, 'eyeLookOutRight');
            var upL = score(blend, 'eyeLookUpLeft'), upR = score(blend, 'eyeLookUpRight'), dnL = score(blend, 'eyeLookDownLeft'), dnR = score(blend, 'eyeLookDownRight');
            h = (nearL + outR - outL - nearR) / 2;
            v = (upL + upR - dnL - dnR) / 2;
        }
        var eyesOk = Math.abs(h) < 0.32 && v > -0.4;
        return { face: true, look: headOk && eyesOk };
    }

    var loading = null;
    function load() {
        if (loading) return loading;
        loading = import(BASE + '/vision_bundle.mjs').then(function (m) {
            return m.FilesetResolver.forVisionTasks(BASE + '/wasm').then(function (fileset) {
                return m.FaceLandmarker.createFromOptions(fileset, {
                    baseOptions: { modelAssetPath: BASE + '/face_landmarker.task', delegate: 'CPU' },
                    runningMode: 'VIDEO', numFaces: 1, outputFaceBlendshapes: true
                });
            });
        });
        loading.catch(function () { loading = null; });
        return loading;
    }

    /** video: the self-view <video>; active(): true while looks should count (e.g. not while the interviewer is thinking). */
    function create(video, active) {
        var samples = 0, faceN = 0, lookN = 0, timer = null, running = false, lastTs = 0, landmarker = null;
        function tick() {
            timer = null;
            if (!running) return;
            try {
                var on = (!active || active()) && !document.hidden && video && video.readyState >= 2 && video.videoWidth > 0;
                if (on && landmarker) {
                    var ts = Math.max(performance.now(), lastTs + 1);
                    lastTs = ts;
                    var res = landmarker.detectForVideo(video, ts);
                    var lm = res && res.faceLandmarks && res.faceLandmarks[0];
                    var bl = res && res.faceBlendshapes && res.faceBlendshapes[0] && res.faceBlendshapes[0].categories;
                    var j = judge(lm, bl);
                    samples++; if (j.face) faceN++; if (j.look) lookN++;
                }
            } catch (e) { /* a dropped frame is fine */ }
            if (running) timer = setTimeout(tick, EVERY_MS);
        }
        return {
            start: function () {
                return load().then(function (l) { landmarker = l; running = true; if (!timer) timer = setTimeout(tick, EVERY_MS); });
            },
            stop: function () { running = false; if (timer) { clearTimeout(timer); timer = null; } },
            /** Counts so far this answer, as the three numbers the server keeps. null while too few to mean anything. */
            peek: function () {
                if (samples < 5) return null;
                return { gazeSamples: samples, gazeLookPct: Math.round(100 * lookN / samples), gazeFacePct: Math.round(100 * faceN / samples) };
            },
            reset: function () { samples = 0; faceN = 0; lookN = 0; }
        };
    }

    window.IqEyeContact = { create: create, judge: judge, load: load };
})();
