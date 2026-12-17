/**
 * Camera/microphone proctoring for assignment pages. Requests webcam+mic access, shows a
 * live preview, uploads snapshots at random unpredictable intervals to /api/proctor/snapshot,
 * and flags sustained loud audio (possible talking / second person) via a volume threshold.
 * No face-detection model — this is presence + audio only, kept dependency-free.
 *
 * Usage:
 *   var proctor = new ExamProctor({
 *       videoEl: previewVideoElement,
 *       onSnapshotUrl: function (url) { ... },   // called each time a snapshot finishes uploading
 *       onAnomaly:     function (type) { ... },  // e.g. 'loud-audio'
 *       onDeviceLost:  function (kind) { ... }    // 'video' | 'audio' — track ended/disconnected
 *   });
 *   proctor.requestAccess().then(function () { proctor.start(); });
 *   ...
 *   proctor.stop(); // releases the camera/mic
 */
(function (global) {
    'use strict';

    function ExamProctor(opts) {
        opts = opts || {};
        this.videoEl              = opts.videoEl || null;
        this.attemptId            = opts.attemptId || null;
        this.onSnapshotUrl        = opts.onSnapshotUrl || function () {};
        this.onAnomaly            = opts.onAnomaly     || function () {};
        this.onDeviceLost         = opts.onDeviceLost  || function () {};
        this.snapshotMinMs       = opts.snapshotMinMs || 25000;
        this.snapshotMaxMs       = opts.snapshotMaxMs || 90000;
        this.audioLoudThreshold   = opts.audioLoudThreshold   != null ? opts.audioLoudThreshold : 0.35;
        this.audioSustainMs       = opts.audioSustainMs       || 3000;
        this.audioAnomalyCooldownMs = opts.audioAnomalyCooldownMs || 20000;
        // Off for AI interviews, where the candidate is meant to be talking.
        this.monitorAudio         = opts.monitorAudio !== false;

        this.stream         = null;
        this._canvas         = document.createElement('canvas');
        this._snapshotTimer  = null;
        this._audioCtx       = null;
        this._analyser       = null;
        this._audioRafId     = null;
        this._loudSince      = null;
        this._lastAnomalyAt  = 0;
        this._running        = false;
    }

    ExamProctor.prototype.requestAccess = function () {
        var self = this;
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
            return Promise.reject(new Error('Camera/microphone access is not supported in this browser.'));
        }
        return navigator.mediaDevices.getUserMedia({
            video: { facingMode: 'user', width: { ideal: 320 }, height: { ideal: 240 } },
            audio: true
        }).then(function (stream) {
            self.stream = stream;
            if (self.videoEl) {
                self.videoEl.srcObject = stream;
                self.videoEl.muted = true;
                self.videoEl.setAttribute('playsinline', '');
            }
            return stream;
        });
    };

    ExamProctor.prototype.start = function () {
        if (!this.stream || this._running) return;
        this._running = true;
        this._watchDeviceLoss();
        this._startSnapshots();
        if (this.monitorAudio) this._startAudioMonitor();
    };

    ExamProctor.prototype._watchDeviceLoss = function () {
        var self = this;
        this.stream.getTracks().forEach(function (track) {
            track.addEventListener('ended', function () {
                if (!self._running) return;
                self.onDeviceLost(track.kind);
            });
        });
    };

    /** Captures at random, unpredictable intervals (within [snapshotMinMs, snapshotMaxMs])
     *  rather than a fixed cadence, so a student can't simply time when to look at the camera. */
    ExamProctor.prototype._startSnapshots = function () {
        var self = this;
        function scheduleNext() {
            var delay = self.snapshotMinMs + Math.random() * (self.snapshotMaxMs - self.snapshotMinMs);
            self._snapshotTimer = setTimeout(function () {
                self._takeSnapshot();
                if (self._running) scheduleNext();
            }, delay);
        }
        // Baseline shot shortly after start. Kept so stop() can cancel it: submitting in the first few
        // seconds otherwise still uploaded a snapshot after the attempt had ended.
        this._baselineTimer = setTimeout(function () { self._baselineTimer = null; if (self._running) self._takeSnapshot(); }, 3000);
        scheduleNext();
    };

    /** A photo right now (evidence of what was just flagged), at most one every 8 seconds. */
    ExamProctor.prototype.snapNow = function () {
        var now = Date.now();
        if (this._stopped || now - (this._lastNow || 0) < 8000) return;
        this._lastNow = now;
        this._takeSnapshot();
    };

    ExamProctor.prototype._takeSnapshot = function () {
        var video = this.videoEl;
        if (!video || video.readyState < 2) return;
        var canvas = this._canvas;
        canvas.width  = video.videoWidth  || 320;
        canvas.height = video.videoHeight || 240;
        var ctx = canvas.getContext('2d');
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        var self = this;
        canvas.toBlob(function (blob) {
            if (blob) self._uploadSnapshot(blob);
        }, 'image/jpeg', 0.6);
    };

    ExamProctor.prototype._uploadSnapshot = function (blob) {
        var self = this;
        var fd = new FormData();
        fd.append('image', blob, 'snapshot.jpg');
        fd.append('attemptId', this.attemptId || '');
        fetch('/api/proctor/snapshot', { method: 'POST', body: fd })
            .then(function (r) { return r.ok ? r.json() : null; })
            .then(function (d) { if (d && d.url) self.onSnapshotUrl(d.url); })
            .catch(function () { /* best-effort — a failed upload shouldn't interrupt the exam */ });
    };

    ExamProctor.prototype._startAudioMonitor = function () {
        var self = this;
        try {
            var AudioCtx = window.AudioContext || window.webkitAudioContext;
            if (!AudioCtx) return;
            this._audioCtx = new AudioCtx();
            // Created outside a tap (after the camera prompt resolves), the context can start
            // "suspended" under the autoplay rules: the analyser then reads silence for the whole exam.
            if (this._audioCtx.state === 'suspended' && this._audioCtx.resume) {
                this._audioCtx.resume().catch(function () { /* stays suspended: no audio flags */ });
            }
            var source = this._audioCtx.createMediaStreamSource(this.stream);
            this._analyser = this._audioCtx.createAnalyser();
            this._analyser.fftSize = 512;
            source.connect(this._analyser);
            var data = new Uint8Array(this._analyser.fftSize);

            function tick() {
                if (!self._running) return;
                self._analyser.getByteTimeDomainData(data);
                var sumSq = 0;
                for (var i = 0; i < data.length; i++) {
                    var v = (data[i] - 128) / 128;
                    sumSq += v * v;
                }
                var rms = Math.sqrt(sumSq / data.length);
                var now = Date.now();
                if (rms >= self.audioLoudThreshold) {
                    if (!self._loudSince) {
                        self._loudSince = now;
                    } else if (now - self._loudSince >= self.audioSustainMs &&
                               now - self._lastAnomalyAt >= self.audioAnomalyCooldownMs) {
                        self._lastAnomalyAt = now;
                        self._loudSince = now;
                        self.onAnomaly('loud-audio');
                    }
                } else {
                    self._loudSince = null;
                }
                self._audioRafId = requestAnimationFrame(tick);
            }
            tick();
        } catch (e) { /* Web Audio unavailable — snapshots still run without audio monitoring */ }
    };

    ExamProctor.prototype.stop = function () {
        this._running = false;
        if (this._snapshotTimer) { clearTimeout(this._snapshotTimer); this._snapshotTimer = null; }
        if (this._baselineTimer) { clearTimeout(this._baselineTimer); this._baselineTimer = null; }
        if (this._audioRafId)    { cancelAnimationFrame(this._audioRafId); this._audioRafId = null; }
        if (this._audioCtx) {
            try { this._audioCtx.close(); } catch (e) { /* already closed */ }
            this._audioCtx = null;
        }
        if (this.stream) {
            this.stream.getTracks().forEach(function (t) { t.stop(); });
            this.stream = null;
        }
    };

    global.ExamProctor = ExamProctor;
})(window);
