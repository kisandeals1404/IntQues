/* Camera + microphone check, shown before an AI interview or a proctored assignment starts.
 *
 * "Allowed" is not enough: a covered or black camera, a muted or wrong microphone all pass a plain
 * permission prompt. The candidate can only continue once the camera is showing a real picture and
 * the microphone has picked up their voice.
 *
 *   IntQuesDeviceCheck.panel(container, opts) -> controller   // the check UI inside any element
 *       opts.requireSpeech  (default true)  mic passes only after it hears the candidate
 *       opts.requireFace    (default false) a third check: exactly one face must be in the picture (face-presence.js)
 *       opts.stream         use this stream instead of asking for one (e.g. the exam proctor's)
 *       opts.onChange(ok)   called whenever both-checks-passed flips
 *     controller.stream / controller.ok / controller.stop()
 *   IntQuesDeviceCheck.run({title, intro, confirmText, cancelText, requireSpeech, keepStream})
 *       -> Promise: false on cancel, else true (or the live MediaStream when keepStream)   // as a modal
 *   <form data-device-check="intro text" data-device-check-text="Start interview"> // auto-wired
 *
 * Nothing is recorded or uploaded here: the preview and the level meter run in this tab only.
 */
(function (global) {
    'use strict';

    var CAMERA_PASSES_NEEDED = 3;      // consecutive good frames (~0.75 s) before the camera counts
    var SPEECH_MS_NEEDED = 500;        // this much voice before the microphone counts
    var SPEECH_LEVEL = 0.035;          // RMS of a normal speaking voice, well above room noise

    function el(tag, cls, html) {
        var e = document.createElement(tag);
        if (cls) e.className = cls;
        if (html != null) e.innerHTML = html;
        return e;
    }

    function errorText(err) {
        var name = err && err.name;
        if (name === 'NotAllowedError' || name === 'SecurityError') {
            return 'Camera or microphone is blocked. Click the camera icon in your browser’s address bar, ' +
                'allow both, then press Try again.';
        }
        if (name === 'NotFoundError' || name === 'OverconstrainedError') {
            return 'No camera or microphone was found. Connect one (or switch to a laptop or phone that has both) and try again.';
        }
        if (name === 'NotReadableError' || name === 'AbortError') {
            return 'Your camera or microphone is being used by another app (Zoom, Teams, Meet…). Close it and try again.';
        }
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
            return 'This browser can’t use a camera and microphone. Please use the latest Chrome, Edge or Safari.';
        }
        return 'We couldn’t start your camera and microphone. Please try again.';
    }

    function panel(container, opts) {
        opts = opts || {};
        var requireSpeech = opts.requireSpeech !== false;
        // A voice interview can only be answered by voice: a browser that cannot turn speech into text is told now, before the
        // interview starts, instead of after the first question.
        var needRecognition = !!opts.requireRecognition && !(global.SpeechRecognition || global.webkitSpeechRecognition);
        var ctl = { stream: opts.stream || null, ok: false, stop: stop };
        // An AI interview needs the candidate on camera: a face must be seen before it can start, and only one.
        var needFace = !!opts.requireFace && !!global.IqFacePresence;
        // The detector is about 13 MB: start fetching it now, while the person is still reading the checks and allowing the camera.
        if (needFace && global.IqFacePresence.load) { try { global.IqFacePresence.load().catch(function () {}); } catch (x) { /* retried when the check starts */ } }
        // Assigned interviews: a second connected screen (Chrome and Edge can tell) must be switched off first.
        var needScreen = !!opts.requireSingleScreen && ('isExtended' in global.screen);
        var screenOk = !needScreen, screenTimer = null;
        var faceOk = false, faceGood = 0, faceBad = 0, faceDet = null, faceTimer = null;
        var cameraOk = false, micOk = false, heardMs = 0, goodFrames = 0;
        var timer = null, audioCtx = null, analyser = null, raf = null, lastTick = 0;
        var ownsStream = !opts.stream;

        var root = el('div', 'dc-panel');
        root.innerHTML =
            '<div class="dc-video"><video class="dc-video-el" autoplay playsinline muted></video>' +
            '<span class="dc-video-empty"><i class="fa-solid fa-video-slash" aria-hidden="true"></i> Camera off</span>' +
            '<span class="dc-video-tag">You</span></div>' +
            '<div class="dc-side">' +
            '<ul class="dc-checks" aria-live="polite">' +
            '<li class="dc-check" data-k="camera"><span class="dc-ico" aria-hidden="true"></span>' +
            '<span class="dc-check-text"><strong>Camera</strong><small>Starting…</small></span></li>' +
            '<li class="dc-check" data-k="mic"><span class="dc-ico" aria-hidden="true"></span>' +
            '<span class="dc-check-text"><strong>Microphone</strong><small>Starting…</small>' +
            '<span class="dc-meter" aria-hidden="true"><span></span></span></span></li>' +
            (needFace ? '<li class="dc-check" data-k="face"><span class="dc-ico" aria-hidden="true"></span>' +
            '<span class="dc-check-text"><strong>Your face</strong><small>Waiting for the camera…</small></span></li>' : '') +
            (needScreen ? '<li class="dc-check" data-k="screen"><span class="dc-ico" aria-hidden="true"></span>' +
            '<span class="dc-check-text"><strong>One screen</strong><small>Checking…</small></span></li>' : '') +
            '</ul>' +
            '<div class="dc-devices" hidden>' +
            '<label><span>Camera</span><select class="dc-select" data-kind="videoinput"></select></label>' +
            '<label><span>Microphone</span><select class="dc-select" data-kind="audioinput"></select></label>' +
            '</div>' +
            '<p class="dc-error" role="alert" hidden></p>' +
            '<button type="button" class="dc-retry" hidden><i class="fa-solid fa-rotate-right" aria-hidden="true"></i> Try again</button>' +
            '</div>';
        container.appendChild(root);

        var video = root.querySelector('.dc-video-el');
        var meterBar = root.querySelector('.dc-meter span');
        var errEl = root.querySelector('.dc-error');
        var retry = root.querySelector('.dc-retry');
        var devices = root.querySelector('.dc-devices');
        var canvas = document.createElement('canvas');
        canvas.width = 32; canvas.height = 24;
        var ctx2d = canvas.getContext('2d', { willReadFrequently: true });

        function setCheck(k, state, text) {
            var li = root.querySelector('.dc-check[data-k="' + k + '"]');
            li.setAttribute('data-state', state);
            li.querySelector('small').textContent = text;
        }

        function update() {
            var ok = cameraOk && micOk && (!needFace || faceOk) && screenOk;
            if (ok !== ctl.ok) {
                ctl.ok = ok;
                if (opts.onChange) opts.onChange(ok);
            }
        }

        function fail(err) {
            errEl.textContent = errorText(err);
            errEl.hidden = false;
            retry.hidden = false;
            root.classList.remove('has-video');
            setCheck('camera', 'bad', 'Not available');
            setCheck('mic', 'bad', 'Not available');
            cameraOk = micOk = faceOk = false;
            if (needFace) setCheck('face', 'bad', 'Needs the camera first');
            update();
        }

        // Camera: a live track whose frames are neither black nor one flat colour (lens covered,
        // privacy shutter closed, or a virtual camera showing nothing).
        function checkFrame() {
            var track = ctl.stream && ctl.stream.getVideoTracks()[0];
            if (!track || track.readyState !== 'live') {
                goodFrames = 0; cameraOk = false;
                setCheck('camera', 'bad', 'Camera was turned off. Turn it back on and press Try again.');
                retry.hidden = false;
                return;
            }
            if (!video.videoWidth) { setCheck('camera', 'wait', 'Waiting for the picture…'); return; }
            ctx2d.drawImage(video, 0, 0, 32, 24);
            var px = ctx2d.getImageData(0, 0, 32, 24).data, sum = 0, sq = 0, n = px.length / 4;
            for (var i = 0; i < px.length; i += 4) {
                var y = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
                sum += y; sq += y * y;
            }
            var mean = sum / n, sd = Math.sqrt(Math.max(0, sq / n - mean * mean));
            if (mean > 18 && sd > 8) {
                goodFrames++;
            } else {
                goodFrames = 0;
            }
            var was = cameraOk;
            cameraOk = goodFrames >= CAMERA_PASSES_NEEDED;
            if (cameraOk) setCheck('camera', 'ok', 'Working — keep your face in the frame');
            else if (mean <= 18) setCheck('camera', 'bad', 'The picture is dark. Uncover the camera or turn on a light.');
            else if (sd <= 8) setCheck('camera', 'bad', 'The picture is blank. Uncover the camera or pick another one below.');
            else setCheck('camera', 'wait', 'Checking the picture…');
            if (was !== cameraOk) update();
        }

        // Microphone: a live track that has heard about half a second of voice.
        function tickAudio(now) {
            raf = requestAnimationFrame(tickAudio);
            var dt = lastTick ? Math.min(100, now - lastTick) : 0;
            lastTick = now;
            var track = ctl.stream && ctl.stream.getAudioTracks()[0];
            if (!track || track.readyState !== 'live' || !analyser) {
                if (micOk) { micOk = false; update(); }
                setCheck('mic', 'bad', 'Microphone was turned off. Turn it back on and press Try again.');
                retry.hidden = false;
                return;
            }
            var buf = new Float32Array(analyser.fftSize);
            analyser.getFloatTimeDomainData(buf);
            var s = 0;
            for (var i = 0; i < buf.length; i++) s += buf[i] * buf[i];
            var rms = Math.sqrt(s / buf.length);
            meterBar.style.width = Math.min(100, Math.round(rms * 900)) + '%';
            if (track.muted) {
                setCheck('mic', 'bad', 'Your microphone is muted. Unmute it (check the mute key or switch on your headset).');
                return;
            }
            if (needRecognition) {
                setCheck('mic', 'bad', 'This browser cannot turn your voice into text, which the AI interview needs. Open IntQues in Chrome or Edge (on a computer or an Android phone).');
                return;
            }
            if (!requireSpeech) {
                if (!micOk) { micOk = true; setCheck('mic', 'ok', 'Working'); update(); }
                return;
            }
            if (micOk) return;
            if (rms > SPEECH_LEVEL) heardMs += dt;
            if (heardMs >= SPEECH_MS_NEEDED) {
                micOk = true;
                setCheck('mic', 'ok', 'Working — we can hear you');
                update();
            } else {
                setCheck('mic', heardMs > 0 ? 'wait' : 'idle', 'Say “Hello, I’m ready” out loud to test it');
            }
        }

        function listDevices() {
            if (!navigator.mediaDevices.enumerateDevices) return;
            navigator.mediaDevices.enumerateDevices().then(function (list) {
                var any = false;
                root.querySelectorAll('.dc-select').forEach(function (sel) {
                    var kind = sel.getAttribute('data-kind');
                    var track = kind === 'videoinput' ? ctl.stream.getVideoTracks()[0] : ctl.stream.getAudioTracks()[0];
                    var current = track && track.getSettings ? track.getSettings().deviceId : '';
                    var items = list.filter(function (d) { return d.kind === kind; });
                    sel.innerHTML = '';
                    items.forEach(function (d, i) {
                        var o = document.createElement('option');
                        o.value = d.deviceId;
                        o.textContent = d.label || (kind === 'videoinput' ? 'Camera ' : 'Microphone ') + (i + 1);
                        if (d.deviceId === current) o.selected = true;
                        sel.appendChild(o);
                    });
                    if (items.length > 1) any = true;
                });
                devices.hidden = !any;
            }).catch(function () {});
        }

        function attach(stream) {
            ctl.stream = stream;
            video.srcObject = stream;
            var p = video.play();
            if (p && p.catch) p.catch(function () {});
            root.classList.add('has-video');
            errEl.hidden = true;
            retry.hidden = true;
            goodFrames = 0; heardMs = 0; cameraOk = false; micOk = false; lastTick = 0;
            update();
            try {
                var AC = global.AudioContext || global.webkitAudioContext;
                audioCtx = audioCtx || new AC();
                if (audioCtx.state === 'suspended') {
                    // Rejects when the browser wants a tap first; Try again is that tap. Unhandled,
                    // it landed in the error log on every check.
                    var resumed = audioCtx.resume();
                    if (resumed && resumed.catch) resumed.catch(function () {});
                }
                analyser = audioCtx.createAnalyser();
                analyser.fftSize = 1024;
                audioCtx.createMediaStreamSource(stream).connect(analyser);
            } catch (e) { analyser = null; }
            clearInterval(timer);
            timer = setInterval(checkFrame, 250);
            if (needFace) startFace();
            cancelAnimationFrame(raf);
            raf = requestAnimationFrame(tickAudio);
            stream.getTracks().forEach(function (t) {
                t.addEventListener('ended', function () { checkFrame(); });
            });
            listDevices();
        }

        // Face: one face, in the picture, for a few looks in a row. A browser that cannot run the detector is let through
        // (and the reviewer is told): the check is there to stop an empty chair, not to lock out an old browser.
        function stopFace() { if (faceDet) { faceDet.stop(); faceDet = null; } clearTimeout(faceTimer); }
        function faceUnavailable() {
            stopFace();
            if (opts.strictFace) {
                // An assigned interview does not start without the face check: say how to fix it.
                faceOk = false; ctl.faceUnavailable = false;
                var whyNot = global.IqFacePresence && global.IqFacePresence.lastError;
                setCheck('face', 'bad', 'The face check could not start in this browser' + (whyNot ? ' (' + whyNot + ')' : '') + '. Use the latest Chrome or Edge on a laptop or desktop, allow the camera, then reload this page.');
                update();
                return;
            }
            ctl.faceUnavailable = true;
            faceOk = true;
            var whyNot = global.IqFacePresence && global.IqFacePresence.lastError;
            setCheck('face', 'ok', 'Face check isn’t available in this browser' + (whyNot ? ' (' + whyNot + ')' : ''));
            update();
        }
        function startFace() {
            stopFace();
            faceOk = false; faceGood = 0; faceBad = 0; ctl.faceUnavailable = false;
            setCheck('face', 'wait', 'Loading the face check…');
            faceTimer = setTimeout(faceUnavailable, opts.strictFace ? 120000 : 75000);
            faceDet = global.IqFacePresence.create(video, { everyMs: 500, onCount: function (n) {
                clearTimeout(faceTimer);
                if (n === 1) {
                    faceBad = 0; faceGood++;
                    if (faceGood >= 3 && !faceOk) { faceOk = true; ctl.faceSeen = true; setCheck('face', 'ok', 'We can see you'); update(); }
                    else if (!faceOk) setCheck('face', 'wait', 'Checking…');
                    return;
                }
                faceGood = 0; faceBad++;
                if (faceBad >= 2 && faceOk) { faceOk = false; update(); }
                if (!faceOk) setCheck('face', 'bad', n === 0
                    ? 'We can’t see your face. Sit facing the camera, in good light, and keep your whole face in the picture.'
                    : 'More than one person is in the picture. Only you should be on camera.');
            } });
            faceDet.start().catch(faceUnavailable);
        }

        function acquire(constraints) {
            errEl.hidden = true;
            retry.hidden = true;
            setCheck('camera', 'wait', 'Asking for access…');
            setCheck('mic', 'wait', 'Asking for access…');
            if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { fail(null); return; }
            navigator.mediaDevices.getUserMedia(constraints || {
                video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
                audio: { echoCancellation: true, noiseSuppression: true }
            }).then(function (s) {
                if (ctl.stream && ownsStream) ctl.stream.getTracks().forEach(function (t) { t.stop(); });
                ownsStream = true;
                attach(s);
            }).catch(fail);
        }

        root.querySelectorAll('.dc-select').forEach(function (sel) {
            sel.addEventListener('change', function () {
                var v = root.querySelector('.dc-select[data-kind="videoinput"]').value;
                var a = root.querySelector('.dc-select[data-kind="audioinput"]').value;
                acquire({ video: v ? { deviceId: { exact: v } } : true, audio: a ? { deviceId: { exact: a } } : true });
            });
        });
        retry.addEventListener('click', function () { acquire(); });

        function stop(keepStream) {
            stopFace();
            clearInterval(screenTimer);
            clearInterval(timer);
            cancelAnimationFrame(raf);
            if (audioCtx && audioCtx.close) { try { audioCtx.close(); } catch (e) {} }
            audioCtx = null;
            if (!keepStream && ownsStream && ctl.stream) ctl.stream.getTracks().forEach(function (t) { t.stop(); });
        }

        function screenLook() {
            var one = !global.screen.isExtended;
            screenOk = one;
            setCheck('screen', one ? 'ok' : 'bad', one ? 'One screen' : 'A second screen is connected. Disconnect it, or set your display to show on this screen only. This clears by itself.');
            update();
        }
        if (needScreen) { screenLook(); screenTimer = setInterval(screenLook, 1000); }

        if (opts.stream) attach(opts.stream); else acquire();
        return ctl;
    }

    /** The check as a blocking modal. Resolves true when the candidate continues, false on cancel. */
    function run(o) {
        o = o || {};
        return new Promise(function (resolve) {
            var overlay = el('div', 'dc-overlay');
            overlay.setAttribute('role', 'dialog');
            overlay.setAttribute('aria-modal', 'true');
            overlay.setAttribute('aria-labelledby', 'dcTitle');
            var box = el('div', 'dc-modal');
            box.innerHTML =
                '<div class="dc-head"><span class="dc-head-ico"><i class="fa-solid fa-video" aria-hidden="true"></i></span>' +
                '<div><h2 id="dcTitle" class="dc-title"></h2><p class="dc-intro"></p></div></div>' +
                '<div class="dc-body"></div>' +
                '<p class="dc-note"><i class="fa-solid fa-shield-halved" aria-hidden="true"></i> ' +
                (o.note || 'This check runs only on your device. Nothing is recorded.') + '</p>' +
                '<div class="dc-actions"><button type="button" class="dc-cancel"></button>' +
                '<button type="button" class="dc-go" disabled></button></div>';
            box.querySelector('.dc-title').textContent = o.title || 'Check your camera and microphone';
            box.querySelector('.dc-intro').textContent = o.intro || 'Both must be on and working before you begin.';
            box.querySelector('.dc-cancel').textContent = o.cancelText || 'Cancel';
            var go = box.querySelector('.dc-go');
            var label = o.confirmText || 'Continue';
            go.innerHTML = '<i class="fa-solid fa-lock" aria-hidden="true"></i> ' + label;
            overlay.appendChild(box);
            document.body.appendChild(overlay);
            document.body.classList.add('dc-open');
            var release = global.IntQuesFocusTrap ? global.IntQuesFocusTrap.activate(overlay) : null;

            var ctl = panel(box.querySelector('.dc-body'), {
                requireSpeech: o.requireSpeech !== false,
                requireRecognition: !!o.requireRecognition,
                requireFace: !!o.requireFace,
                strictFace: !!o.strictFace,
                requireSingleScreen: !!o.requireSingleScreen,
                onChange: function (ok) {
                    go.disabled = !ok;
                    go.innerHTML = '<i class="fa-solid ' + (ok ? 'fa-play' : 'fa-lock') + '" aria-hidden="true"></i> ' + label;
                    if (ok) go.focus();
                }
            });

            function close(result) {
                if (result && o.onFace) o.onFace({ seen: !!ctl.faceSeen, unavailable: !!ctl.faceUnavailable });
                ctl.stop(result && o.keepStream);
                if (release) release();
                document.body.classList.remove('dc-open');
                overlay.remove();
                resolve(result ? (o.keepStream ? ctl.stream : true) : false);
            }
            go.addEventListener('click', function () { if (ctl.ok) close(true); });
            box.querySelector('.dc-cancel').addEventListener('click', function () { close(false); });
            overlay.addEventListener('keydown', function (e) { if (e.key === 'Escape') close(false); });
        });
    }

    // Forms that start an interview: check devices first, then submit for real.
    document.addEventListener('submit', function (e) {
        var form = e.target;
        if (!(form instanceof HTMLFormElement) || !form.hasAttribute('data-device-check')) return;
        if (form.__dcPassed) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        run({
            title: form.getAttribute('data-device-check-title') || undefined,
            intro: form.getAttribute('data-device-check'),
            confirmText: form.getAttribute('data-device-check-text') || 'Continue'
        }).then(function (ok) {
            if (!ok) return;
            form.__dcPassed = true;
            if (form.requestSubmit) form.requestSubmit(); else form.submit();
        });
    }, true);

    global.IntQuesDeviceCheck = { panel: panel, run: run };
})(window);
