/* AI mock interview room (interview-room.ftl).
 * Voice: the browser's own speech recognition (free; en-IN) and speech synthesis. Where recognition
 * isn't available (Firefox, some in-app browsers), typing is the fallback. Only text is sent to the server.
 * Camera and microphone must stay on (device-check.js) like a real video interview: the candidate sees
 * themselves in the corner of the call, and the interview pauses behind a check if either turns off.
 * The camera is never recorded or uploaded, except the occasional photos of a proctored assignment. */
(function () {
    'use strict';
    var root = document.querySelector('.iv-room');
    if (!root) return;
    var id = root.dataset.id;
    var endsAt = new Date(root.dataset.endsAt).getTime();
    // endsAt is the server's clock: a phone running a few minutes fast ended the interview early, and
    // one running slow kept answering after the server had stopped taking answers. Offset once at load.
    var clockOffset = (parseInt(root.dataset.serverNow, 10) - Date.now()) || 0;
    function serverNow() { return Date.now() + clockOffset; }
    var qEl = document.getElementById('ivQuestion');
    var topicEl = document.getElementById('ivTopic');
    var countEl = document.getElementById('ivCount');
    var answer = document.getElementById('ivAnswer');
    var micBtn = document.getElementById('ivMic');
    // Captions (the question as text) are off, as in a real interview; the candidate can switch them on.
    (function () {
        var cc = document.getElementById('ivCC');
        if (!cc) return;
        function set(on) { root.classList.toggle('iv-cc', on); cc.setAttribute('aria-pressed', on ? 'true' : 'false'); }
        var saved = false; try { saved = localStorage.getItem('iq-iv-cc') === '1'; } catch (x) { /* storage off */ }
        set(saved);
        cc.addEventListener('click', function () { var on = !root.classList.contains('iv-cc'); set(on); try { localStorage.setItem('iq-iv-cc', on ? '1' : '0'); } catch (x) { /* storage off */ } });
    })();
    var sendBtn = document.getElementById('ivSend');
    var sendHTML = sendBtn.innerHTML, sendCounting = false; // the Submit button counts the pause down (see showSendCount)
    var endBtn = document.getElementById('ivEnd');
    var closeBtn = document.getElementById('ivClose');
    var status = document.getElementById('ivStatus');
    var errEl = document.getElementById('ivError');
    var timerEl = document.querySelector('#ivTimer span');
    var busy = false, finished = false, usedVoice = false, autoEnded = false;
    // Where to go when leaving: an assigned interview belongs to the candidate's assignments.
    var backUrl = root.dataset.back || '/interviews';
    var assigned = backUrl === '/assignments';

    // ── Room settings (admin: InterviewExperience, passed as data-* on the room) and the user's own choices ──
    var ds = root.dataset;
    var strictMode = ds.ivMode === 'STRICT';
    // The language pack (spoken lines, command patterns, speech locale) comes from the server (InterviewLanguages), so no
    // language is wired into this script. A line or pattern the pack doesn't have is simply not used, never said in the wrong language.
    var PACK = {};
    try { var packEl = document.getElementById('ivLangPack'); if (packEl) PACK = JSON.parse(packEl.textContent) || {}; } catch (x) { PACK = {}; }
    var LT = PACK.text || {}, LPAT = PACK.patterns || {};
    var SPEECH_LOCALE = PACK.speechLocale || 'en-IN';
    var SPEECH_LANG = SPEECH_LOCALE.toLowerCase().split('-')[0];
    function patt(name) { try { return LPAT[name] ? new RegExp(LPAT[name], 'i') : null; } catch (x) { return null; } }
    function matches(re, t) { return !!re && re.test(t); }
    function say(key, strict) { var v = strict && LT[key + 'Strict'] ? LT[key + 'Strict'] : LT[key]; return typeof v === 'string' ? v : ''; }
    function sayList(key, strict) { var v = strict && LT[key + 'Strict'] ? LT[key + 'Strict'] : LT[key]; return Array.isArray(v) ? v : []; }
    var cfg = {
        lobby: ds.lobby !== 'false', breath: Math.max(0, parseInt(ds.breath, 10) || 0), nod: ds.nod !== 'false',
        autoSend: true, // there is no Submit button: the answer is sent when the candidate stops speaking
         silenceMs: Math.max(2, Math.min(15, parseInt(ds.silence, 10) || 5)) * 1000,
        lowBwAuto: ds.lowbwAuto !== 'false', first: ds.first === 'true', eye: ds.eye !== 'false',
        // Pacing (admin: Interview experience > Pacing).
        cancelBar: ds.cancelbar !== 'false', cancelMs: Math.max(1, Math.min(6, parseInt(ds.cancelbarS, 10) || 3)) * 1000,
        thinkMs: Math.max(5, Math.min(30, parseInt(ds.thinkS, 10) || 12)) * 1000,
        moreTimeMs: Math.max(8, Math.min(60, parseInt(ds.moretimeS, 10) || 15)) * 1000,
        skipOfferMs: Math.max(8, Math.min(60, parseInt(ds.skipofferS, 10) || 20)) * 1000
    };
    function stored(key) { try { return localStorage.getItem(key); } catch (x) { return null; } }
    function store(key, val) { try { localStorage.setItem(key, val); } catch (x) { /* storage off */ } }
    var lastSpeechAt = Date.now(); // last time the candidate was heard: recognised text or typing (never the microphone level)
    var lastTextAt = 0; // last time the recogniser changed the answer text (it arrives a second or two after the words)

    // ── On-screen interviewer (sections/interviewer-avatar.ftl) ──────────────
    var stage = document.getElementById('ivStage');
    var stageLabel = stage.querySelector('.iv-stage-label');
    var hearHint = document.getElementById('ivReplay'); // shown only when the browser blocked the first reading
    var hearingTimer = null;
    if (cfg.nod) stage.classList.add('iv-nodcues');
    function setStage(state, label) {
        stage.dataset.state = state;
        stageLabel.textContent = label;
    }
    function settle() { // back to rest after speaking/thinking: listening if the mic is on, else waiting
        if (listening) setStage('listening', 'Listening…'); else setStage('idle', finished ? 'Scoring…' : 'Your turn');
    }
    function needsTap(on) {
        stage.classList.toggle('needs-tap', on);
        root.classList.toggle('needs-tap', on);
        hearHint.hidden = !on;
    }

    // ── Your voice: live mic level ───────────────────────────────────────────
    // Read from the same camera+mic stream the device check opened (nothing is recorded). A scrolling
    // waveform in the answer panel while Speak is on, and a level indicator + green frame on your tile
    // whenever you're audible — so it's obvious the interviewer can hear you.
    var wave = document.getElementById('ivWave');
    var WAVE_N = 36, SELF_SHAPE = [0.55, 0.85, 1, 0.8, 0.5];
    function makeBars(el, n) {
        var out = [];
        if (!el) return out;
        for (var i = 0; i < n; i++) { var b = document.createElement('i'); el.appendChild(b); out.push(b); }
        return out;
    }
    var waveEls = makeBars(wave && wave.querySelector('.ivz-wave-bars'), WAVE_N);
    var selfEls = makeBars(document.getElementById('ivSelfWave'), SELF_SHAPE.length);
    var levels = [], meter = null;
    // Audible time while answering by voice: sent with the answer for the speaking pace on the report.
    var voicedMs = 0;
    function startMeter(stream) {
        stopMeter();
        var AC = window.AudioContext || window.webkitAudioContext;
        if (!AC || !stream || !stream.getAudioTracks().length) return;
        try {
            var ctx = new AC();
            var analyser = ctx.createAnalyser();
            analyser.fftSize = 1024;
            ctx.createMediaStreamSource(stream).connect(analyser);
            meter = { ctx: ctx, analyser: analyser, buf: new Float32Array(analyser.fftSize), raf: 0, last: 0 };
            meter.raf = requestAnimationFrame(meterFrame);
        } catch (x) { meter = null; }
    }
    function stopMeter() {
        if (!meter) return;
        cancelAnimationFrame(meter.raf);
        try { meter.ctx.close(); } catch (x) { /* already closed */ }
        meter = null;
        levels = [];
        drawLevel(0);
    }
    function meterFrame(t) {
        if (!meter) return;
        meter.raf = requestAnimationFrame(meterFrame);
        if (t - meter.last < 50) return; // ~20 updates a second is smooth enough for bars
        meter.last = t;
        meter.analyser.getFloatTimeDomainData(meter.buf);
        var sum = 0;
        for (var i = 0; i < meter.buf.length; i++) sum += meter.buf[i] * meter.buf[i];
        var db = 20 * Math.log10(Math.sqrt(sum / meter.buf.length) + 1e-8);
        drawLevel(Math.min(1, Math.max(0, (db + 55) / 38))); // ~-55 dB room hush .. ~-17 dB clear speech
    }
    function drawLevel(level) {
        levels.push(level);
        if (levels.length > WAVE_N) levels.shift();
        stage.classList.toggle('is-voice', level > 0.2);
        // The microphone level only draws the waveform and totals the speaking time. It never decides whether the candidate is
        // still answering: background noise (a fan, a virtual microphone) must not count as talking. The pause before an
        // answer is sent, and the "no rush" prompts, count from the WORDS (recognised text or typing).
        if (listening && level > 0.2) voicedMs += 50;
        trackPause(level > 0.2);
        if (wave && !wave.hidden && !lightMode) {
            for (var i = 0; i < WAVE_N; i++) {
                var v = levels[levels.length - WAVE_N + i] || 0;
                waveEls[i].style.transform = 'scaleY(' + (0.08 + 0.92 * v).toFixed(3) + ')';
            }
        }
        for (var j = 0; j < selfEls.length; j++) {
            selfEls[j].style.transform = 'scaleY(' + Math.max(0.15, level * SELF_SHAPE[j]).toFixed(3) + ')';
        }
    }

    // ── Timer ────────────────────────────────────────────────────────────────
    var warned = false, totalSec = Math.max(0, Math.round((endsAt - serverNow()) / 1000));
    function tick() {
        var left = Math.max(0, Math.round((endsAt - serverNow()) / 1000));
        timerEl.textContent = Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0');
        document.getElementById('ivTimer').classList.toggle('iv-timer--low', left <= 60);
        // "About two minutes left": said once, only in a longer interview and never over the candidate or the interviewer.
        if (left <= 120 && left > 100 && !warned && !!say('twoMinutes', strictMode) && !finished && !busy && !autoEnded && totalSec >= 360 && stage.dataset.state !== 'speaking' && !stage.classList.contains('needs-tap')) {
            warned = true;
            speak(say('twoMinutes', strictMode), { resume: true });
        }
        if (left === 0 && !finished && !busy && !autoEnded) {
            // Time's up: submit what's there (if anything), then score. Only once: if that call fails,
            // the candidate retries with the button instead of the ticker re-posting every second.
            autoEnded = true;
            if (answer.value.trim()) send(); else finish();
        }
    }
    setInterval(tick, 1000); tick();

    // ── Speech out ───────────────────────────────────────────────────────────
    // Browsers ship free neural voices (Edge: "Microsoft Neerja Online (Natural)", Chrome: Google's
    // network voices, Safari: Siri/enhanced voices) next to robotic ones, and the default is often the
    // robotic one. Pick the most natural female voice, preferring Indian English, as Priya's voice.
    var NATURAL = /natural|neural|online|enhanced|premium|siri|google/i;
    var FEMALE = /neerja|heera|swara|kajal|veena|lekha|aditi|raveena|aria|jenny|sonia|libby|natasha|clara|emma|ava|samantha|karen|moira|tessa|serena|zira|female|google uk english female|google us english/i;
    var MALE = /prabhat|ravi|rishi|hemant|madhur|guy|ryan|davis|david|mark|daniel|george|james|male|thomas|fred|alex\b/i;
    var voice = null;
    // The interviewer's voice style (data-voice-* on the stage): gender, accent order, which of the matching voices, pitch, pace.
    var VS = stage.dataset || {};
    var vGender = (VS.voiceGender || 'F').toUpperCase();
    var vAccents = (VS.voiceAccents || 'en-in').split(',');
    var vSlot = parseInt(VS.voiceSlot || '0', 10) || 0;
    // Softened: device voices at pitch/rate 1.0 sound clipped and harsh, so the interviewer speaks a little slower and lower.
    var vPitch = (parseFloat(VS.voicePitch || '1.02') || 1.02) * 0.97;
    var vRate = (parseFloat(VS.voiceRate || '0.98') || 0.98) * 0.93;
    function voiceScore(v) {
        var lang = (v.lang || '').toLowerCase().replace('_', '-'), name = v.name || '';
        if (lang.indexOf(SPEECH_LANG) !== 0) return -1;
        var s = 0;
        if (SPEECH_LANG === 'en') {
            var ai = vAccents.indexOf(lang);
            if (ai >= 0) s += Math.max(2, 6 - ai * 2); else if (lang === 'en-in' || lang === 'en-gb' || lang === 'en-us' || lang === 'en-au') s += 1;
        } else if (lang === SPEECH_LOCALE.toLowerCase().replace('_', '-')) {
            s += 3; // the exact locale of the interview
        }
        if (NATURAL.test(name)) s += 8;
        var isF = FEMALE.test(name), isM = MALE.test(name);
        if (vGender === 'F') { if (isF) s += 5; if (isM) s -= 6; } else { if (isM) s += 5; if (isF) s -= 6; }
        if (v.localService === false) s += 1; // cloud voices are the neural ones
        return s;
    }
    function pickVoice() {
        if (!('speechSynthesis' in window)) return;
        var ranked = [];
        window.speechSynthesis.getVoices().forEach(function (v) {
            var s = voiceScore(v);
            if (s >= 0) ranked.push({ v: v, s: s });
        });
        ranked.sort(function (a, b) { return b.s - a.s; });
        // Two interviewers of the same gender use different voices where the device has more than one good one.
        var top = ranked.length ? ranked[0].s : 0, good = ranked.filter(function (r) { return r.s >= top - 4; });
        var pick = good[Math.min(vSlot, Math.max(0, good.length - 1))] || ranked[0];
        if (pick) voice = pick.v;
    }
    if ('speechSynthesis' in window) {
        pickVoice();
        // Chrome loads its voice list asynchronously.
        window.speechSynthesis.addEventListener && window.speechSynthesis.addEventListener('voiceschanged', pickVoice);
    }

    // Lip sync: where the voice reports word boundaries (most natural voices do), each word opens the
    // mouth for about as long as it takes to say; otherwise the CSS talking loop runs.
    var mouthOpen = stage.querySelector('.iv-face-mouth-open') ? stage.querySelectorAll('.iv-face-mouth-open') : [];
    var lipLow = stage.querySelector('.iv-face-lip-low');
    var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    function mouthWord(word) {
        if (reduceMotion) return;
        if (!lipLow || !lipLow.animate) return;
        stage.classList.add('is-lipsync');
        var ms = Math.min(520, 90 + word.length * 55), open = Math.min(1, 0.45 + word.length * 0.08);
        var opts = { duration: ms, easing: 'ease-in-out' };
        Array.prototype.forEach.call(mouthOpen, function (el) {
            el.animate([{ transform: 'scaleY(0.25)' }, { transform: 'scaleY(' + open + ')' }, { transform: 'scaleY(0.3)' }], opts);
        });
        lipLow.animate([{ transform: 'translateY(0.8px)' }, { transform: 'translateY(' + (0.8 + 2.6 * open).toFixed(2) + 'px)' }, { transform: 'translateY(1px)' }], opts);
    }

    // One utterance per sentence: Chrome cuts long utterances off after ~15 s on its network voices,
    // and short ones keep the boundary events (and the mouth) in step.
    function sentences(text) {
        var parts = text.match(/[^.!?]+[.!?]*\s*/g) || [text];
        return parts.map(function (p) { return p.trim(); }).filter(Boolean);
    }
    var speechToken = 0;
    // opts.resume: the mic was on, so turn it back on when the line ends (the mic is off while the
    // interviewer talks, or it would write the question into the answer). opts.question: this is a
    // question, so start the think-time clock when it ends. opts.onDone runs once when speech ends.
    function speak(text, opts) {
        opts = opts || {};
        if (!('speechSynthesis' in window) || !text) { settle(); if (opts.question) armThink(); return; }
        var synth = window.speechSynthesis;
        synth.cancel();
        var resume = !!opts.resume && listening;
        var wasListening = listening;
        if (listening) stopListening();
        var token = ++speechToken, started = false, doneOnce = false, attempt = 0, lastLife = Date.now(), watch = null;
        var begun = Date.now(), limit = Math.max(9000, text.length * 110 + 5000);
        function done() {
            if (doneOnce) return; doneOnce = true;
            clearInterval(watch);
            stage.classList.remove('is-lipsync');
            settle();
            if (opts.onDone) { try { opts.onDone(); } catch (x) { /* never block the room */ } }
            // Hands-free: with Auto-send on, the mic opens by itself once a question has been read, so nothing needs a tap.
            var handsFree = !!opts.question && autoOn && !!Rec;
            if ((resume || handsFree) && !finished && !busy && !listening) startListening();
            if (opts.question) armThink();
            // Safety net: if the mic did not open for any reason, show the Speak button so the candidate is never stuck.
            if (opts.question) setTimeout(function () { if (!listening && !busy && !finished && Rec) root.classList.add('iv-mic-needed'); }, 1500);
        }
        // The voice said it was speaking but nothing could be heard (or it never began): try once more with the browser's own
        // default voice; if that is silent too, put the words on screen for this one line so the candidate is never left guessing.
        function stalled() {
            if (token !== speechToken || doneOnce) return;
            synth.cancel();
            if (attempt === 0) { attempt = 1; started = false; lastLife = Date.now(); begun = Date.now(); play(true); return; }
            needsTap(true);
            done();
            if (opts.question) issue({ key: 'voice', title: 'We couldn’t play the interviewer’s voice',
                body: 'Check that your volume is up and the right speakers are chosen. The question is: “' + text + '”',
                primary: { text: 'Try again', fn: function () { needsTap(false); speak(text, { question: true }); } }, secondary: { text: 'Continue without sound' },
                report: 'voice silent' });
        }
        function play(plain) {
            var queue = sentences(text);
            stage.classList.remove('is-lipsync');
            queue.forEach(function (part, i) {
                var u = new SpeechSynthesisUtterance(part);
                u.lang = (!plain && voice) ? voice.lang : SPEECH_LOCALE;
                if (!plain && voice) u.voice = voice;
                u.rate = vRate; u.pitch = vPitch;
                if (i === 0) u.onstart = function () { if (token !== speechToken) return; started = true; lastLife = Date.now(); needsTap(false); setStage('speaking', 'Speaking…'); };
                u.onboundary = function (e2) {
                    if (token !== speechToken) return;
                    lastLife = Date.now();
                    if (e2.name && e2.name !== 'word') return;
                    var word = part.slice(e2.charIndex, e2.charIndex + (e2.charLength || 6)).split(/\s/)[0] || 'word';
                    mouthWord(word);
                };
                u.onend = function () { if (token !== speechToken) return; lastLife = Date.now(); if (i === queue.length - 1) done(); };
                u.onerror = function (e2) {
                    if (token !== speechToken) return;
                    // Chrome refuses speech until the page has had a tap; offer the replay button instead.
                    if (e2.error === 'not-allowed') needsTap(true);
                    if (e2.error === 'interrupted' || e2.error === 'canceled') return;
                    if (e2.error === 'synthesis-failed' || e2.error === 'synthesis-unavailable' || e2.error === 'network' || e2.error === 'voice-unavailable') { stalled(); return; }
                    done();
                };
                synth.speak(u);
            });
        }
        // Chrome drops a speak() that comes straight after cancel(), and the recogniser releases the audio device a moment after stop():
        // both leave the next line silent while the page still believes it is speaking. A short pause avoids them.
        setTimeout(function () {
            if (token !== speechToken || doneOnce) return;
            if (synth.paused) synth.resume();
            play(false);
            lastLife = Date.now();
        }, wasListening ? 280 : 120);
        // Watchdog: a paused engine is resumed; no sign of life (start, word, end) for too long means it is stuck.
        watch = setInterval(function () {
            if (token !== speechToken || doneOnce) { clearInterval(watch); return; }
            if (synth.paused) synth.resume();
            var quietFor = Date.now() - lastLife;
            if ((!started && Date.now() - begun > 4500) || (started && quietFor > 9000) || Date.now() - begun > limit) stalled();
        }, 1000);
    }
    function quiet() { speechToken++; stage.classList.remove('is-lipsync'); window.speechSynthesis && window.speechSynthesis.cancel(); }
    // Leaving the page (Back, a link, closing the tab) didn't stop the interviewer: browsers keep a
    // queued speechSynthesis utterance going, so the question went on being read out on the next page.
    window.addEventListener('pagehide', quiet);
    document.getElementById('ivReplay').addEventListener('click', function () { needsTap(false); speak(qEl.textContent, { question: true }); });

    // ── Think time and spoken "repeat" ─────────────────────────────────────
    // Canned lines only (no AI call). After the question ends, if nothing is heard or typed for ~12 s,
    // the interviewer says once that there is no rush. A strict interviewer does not reassure.
    var thinkTimer = null, thoughtDone = false;
    // Counted from the WORDS (spoken or typed), never from the microphone level: a fan, a virtual microphone or breathing must
    // not hold the prompt back. Checked every second until both lines have been said, so one early return can't cancel it.
    // The strict interviewer gets a shorter, businesslike version of the same two prompts.
    function armThink() {
        clearInterval(thinkTimer);
        if (finished) return;
        var since = Date.now(), step = 0, saidAt = 0;
        lastSpeechAt = Math.max(lastSpeechAt, since - 500);
        thinkTimer = setInterval(function () {
            if (finished || step >= 2) { clearInterval(thinkTimer); return; }
            if (busy || checking || answer.value.trim() || stage.getAttribute('data-state') === 'speaking') return;
            var idle = Date.now() - Math.max(since, lastTextAt);
            if (step === 0 && idle >= cfg.moreTimeMs) {
                step = 1; saidAt = Date.now(); thoughtDone = true;
                var moreLine = say('moreTime', strictMode);
                if (moreLine) speak(moreLine, { resume: true });
            } else if (step === 1 && Date.now() - saidAt >= cfg.skipOfferMs) {
                step = 2;
                var offerLine = say('skipOffer', strictMode);
                if (offerLine) speak(offerLine, { resume: true });
            }
        }, 1000);
    }
    var REPEAT_RE = patt('repeat');
    // A very short final utterance (6 words or fewer) that asks to hear the question again.
    function isRepeatRequest(text) {
        var t = (text || '').toLowerCase().replace(/[.,?!;:]/g, ' ').replace(/\s+/g, ' ').trim();
        return !!t && t.split(' ').length <= 6 && matches(REPEAT_RE, t);
    }

    // ── Nod cues (visual only) ───────────────────────────────────────────────
    // While the candidate speaks, the interviewer nods once at a pause (> 700 ms after at least ~0.8 s of
    // voice), at most every 3.5 s, instead of nodding on a loop. Driven by the mic level already measured.
    var voiceRun = 0, lastVoiceAt = 0, lastNodAt = 0;
    function trackPause(voiced) {
        if (!cfg.nod || !listening || lightMode) return;
        var now = Date.now();
        if (voiced) { if (!lastVoiceAt || now - lastVoiceAt > 700) voiceRun = 0; voiceRun += 50; lastVoiceAt = now; return; }
        if (voiceRun >= 800 && now - lastVoiceAt > 700 && now - lastNodAt > 3500) {
            voiceRun = 0; lastNodAt = now;
            stage.classList.remove('is-nod'); void stage.offsetWidth; stage.classList.add('is-nod');
            setTimeout(function () { stage.classList.remove('is-nod'); }, 900);
        }
    }

    // ── Light mode (slow network / low-end device) ──────────────────────────
    // Stops the always-on animations (head sway, drift, breathing, nod loop, grain overlay, waveform drawing);
    // blinking and the mouth keep moving. Nothing is downloaded by the room in either mode.
    var lightMode = false;
    var lightBtn = document.getElementById('ivLight');
    function lowEndDevice() {
        var c = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
        return !!((c && (c.saveData || /^(slow-2g|2g|3g)$/.test(c.effectiveType || ''))) ||
            (navigator.deviceMemory && navigator.deviceMemory <= 2) || (navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 2));
    }
    function setLight(on) {
        lightMode = on;
        root.classList.toggle('iv-light', on);
        if (lightBtn) lightBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
    var savedLight = stored('iq-iv-light');
    setLight(savedLight === '1' ? true : savedLight === '0' ? false : (cfg.lowBwAuto && lowEndDevice()));
    if (lightBtn) lightBtn.addEventListener('click', function () { setLight(!lightMode); store('iq-iv-light', lightMode ? '1' : '0'); });

    // ── Speech in ────────────────────────────────────────────────────────────
    var Rec = window.SpeechRecognition || window.webkitSpeechRecognition;
    var rec = null, listening = false, baseText = '';
    var micLabel = micBtn.querySelector('.ivz-ctl-label') || micBtn.querySelector('span');
    if (!Rec) {
        micBtn.hidden = true;
        // No typing fallback: an AI interview is spoken, so a device that can't listen can't run it.
        root.classList.add('iv-unsupported-on');
        var unsupportedEl = document.getElementById('ivUnsupported');
        if (unsupportedEl) unsupportedEl.hidden = false;
        status.textContent = '';
    } else {
        rec = new Rec();
        rec.lang = SPEECH_LOCALE; rec.continuous = true; rec.interimResults = true;
        rec.onresult = function (e) {
            var finalText = '', interim = '';
            for (var i = e.resultIndex; i < e.results.length; i++) {
                if (e.results[i].isFinal) finalText += e.results[i][0].transcript; else interim += e.results[i][0].transcript;
            }
            lastTextAt = Date.now(); lastSpeechAt = Date.now(); // the pause counts from the words, not the sound level
            cancelledAuto = false; addPrompted = false;
            // "Can you repeat that?" as the first thing said: ask again aloud instead of answering it.
            if (finalText && !baseText && isRepeatRequest(finalText)) {
                answer.value = ''; hideSilence();
                status.textContent = 'Repeating the question…';
                speak(qEl.textContent, { resume: true, question: true });
                return;
            }
            if (finalText) baseText = (baseText + ' ' + finalText).trim();
            answer.value = (baseText + ' ' + interim).trim();
            clearTimeout(draftTimer); draftTimer = setTimeout(saveDraft, 600);
            stage.classList.add('is-hearing');
            clearTimeout(hearingTimer);
            hearingTimer = setTimeout(function () { stage.classList.remove('is-hearing'); }, 900);
        };
        var recRetries = 0;
        rec.onerror = function (e) {
            var code = (e && e.error) || 'unknown';
            if (code === 'no-speech' || code === 'aborted') return; // onend restarts the recogniser
            var msg = null;
            if (code === 'not-allowed' || code === 'service-not-allowed') {
                msg = 'The microphone is blocked. Allow it in your browser’s address bar, then tap Speak.';
            } else {
                // A hiccup (network blip, the mic busy for a moment): try again by itself, twice, before giving up.
                if (listening && recRetries < 2) {
                    recRetries++;
                    setTimeout(function () { if (listening) { try { rec.start(); } catch (x) { /* running */ } } }, 700);
                    return;
                }
                msg = code === 'audio-capture' ? 'No microphone was found. Check that it is connected and chosen in your browser, then tap Speak.'
                    : code === 'network' ? 'Voice input needs an internet connection. Check it, then tap Speak.'
                    : (code === 'language-not-supported' || code === 'phrases-not-supported') ? 'This browser can’t recognise speech here. Try Google Chrome.'
                    : 'Voice input stopped (' + code + '). Tap Speak to try again.';
            }
            stopListening();
            handsFreeBroken = true; if (typeof syncAuto === 'function') syncAuto(); micBtn.hidden = false;
            root.classList.add('iv-mic-needed');
            status.textContent = msg;
            if (!finished) issue({ key: 'mic', title: (code === 'not-allowed' || code === 'service-not-allowed') ? 'Microphone is blocked' : 'Voice input problem', body: msg, primary: { text: 'OK' }, report: code === 'network' || code === 'audio-capture' ? null : 'recognition ' + code });
        };
        rec.addEventListener('result', function () { recRetries = 0; });
        rec.onend = function () { if (listening) { try { rec.start(); } catch (x) { stopListening(); } } };
    }
    // Words the question is likely to be answered with (product and technology names, acronyms), offered to the recogniser
    // where the browser supports contextual hints, so "Kubernetes" is not heard as "cuber nets". Silently skipped elsewhere.
    function vocabularyHints() {
        var seen = {}, out = [];
        function add(t) { t = (t || '').trim(); var k = t.toLowerCase(); if (t.length > 1 && t.length < 40 && !seen[k]) { seen[k] = 1; out.push(t); } }
        var text = (qEl ? qEl.textContent : '') || '';
        (text.match(/\b[A-Z][A-Za-z0-9]*(?:[ .][A-Z][A-Za-z0-9]*)+\b|\b[A-Z]{2,}[a-z0-9]*\b|\b[a-z]+[A-Z][A-Za-z0-9]+\b|\b\w+(?:\.\w+)+\b|\b[A-Z][a-z]+[0-9]+\b|\b[A-Z][a-z0-9]+[A-Z][A-Za-z0-9]*\b/g) || []).forEach(add);
        var topicEl = document.getElementById('ivTopic');
        if (topicEl) add(topicEl.textContent);
        return out.slice(0, 40);
    }
    function applyHints() {
        try {
            if (!rec || typeof window.SpeechRecognitionPhrase !== 'function' || !('phrases' in rec)) return;
            var hints = vocabularyHints();
            if (hints.length) rec.phrases = hints.map(function (h) { return new window.SpeechRecognitionPhrase(h, 5.0); });
        } catch (x) { /* hints are an extra, never a reason to fail */ }
    }
    function startListening() {
        if (!rec) return;
        quiet();
        baseText = answer.value.trim();
        // (No vocabulary hints: setting rec.phrases makes some Chrome versions refuse to start recognition at all.)
        try { rec.start(); } catch (x) { /* already running */ }
        listening = true; usedVoice = true;
        if (meter && meter.ctx.state === 'suspended') meter.ctx.resume().catch(function () {});
        if (wave) wave.hidden = false;
        setStage('listening', 'Listening…');
        root.classList.remove('iv-mic-needed');
        micBtn.classList.add('is-on'); micBtn.setAttribute('aria-pressed', 'true');
        micLabel.textContent = 'Stop';
        status.textContent = ''; // the waveform and the tile already say it is listening
    }
    function stopListening() {
        listening = false;
        if (rec) { try { rec.stop(); } catch (x) { /* not running */ } }
        micBtn.classList.remove('is-on'); micBtn.setAttribute('aria-pressed', 'false');
        micLabel.textContent = 'Speak';
        if (wave) wave.hidden = true;
        hideSilence();
        if (status.textContent === 'Listening…') status.textContent = '';
        stage.classList.remove('is-hearing');
        if (stage.dataset.state === 'listening') settle();
    }
    micBtn.addEventListener('click', function () { listening ? stopListening() : startListening(); });

    // ── Auto-send after silence ─────────────────────────────────────────────
    // With voice answers and Auto-send on, once text has arrived and then nothing new (no recognised words,
    // no voice level above the speaking threshold, no typing) for the configured seconds, the answer is sent.
    // A thin bar shows the last seconds; tapping it cancels until the candidate speaks again. Never sends an
    // empty or one-word answer, never while the interviewer is speaking or a request is running.
    var autoBtn = document.getElementById('ivAuto');
    var silenceBtn = document.getElementById('ivSilence'), silenceFill = document.getElementById('ivSilenceFill'), silenceText = document.getElementById('ivSilenceText');
    // A spoken interview always sends the answer by itself once the candidate stops talking: nobody should have to press
    // Submit after every answer. (It used to be a switch, so a device that had once turned it off needed a click each time.)
    var handsFreeBroken = false, autoOn = true, cancelledAuto = false, silenceTimer = null;
    // A real interview is spoken. Where the browser can listen, the answer box is read-only captions of what was said;
    // typing is only the fallback when voice input isn't available or has failed.
    function syncTyping() {
        // Voice only: the transcript is never shown, and nothing can be typed or pasted.
        var voiceOnly = !!Rec;
        answer.readOnly = true;
        root.classList.toggle('iv-voice-only', voiceOnly);
    }
    var heardEl = document.getElementById('ivHeard'), heardShown = -1;
    // The answer clock: from the first words until the answer is sent. About 2 minutes is a good answer; past 2.5 the practice
    // interviewer suggests wrapping up (a strict interview just keeps time).
    var clockEl = document.getElementById('ivClock'), clockTime = document.getElementById('ivClockTime'), clockCap = document.getElementById('ivClockCap'),
        clockFill = document.getElementById('ivClockFill'), answerStartAt = 0;
    function updateClock(n) {
        if (!clockEl) return;
        if (n === 0 || busy || finished) { answerStartAt = 0; clockEl.hidden = true; return; }
        if (!answerStartAt) answerStartAt = Date.now();
        var secs = Math.floor((Date.now() - answerStartAt) / 1000), over = secs >= 150;
        clockEl.hidden = false;
        clockTime.textContent = Math.floor(secs / 60) + ':' + (secs % 60 < 10 ? '0' : '') + (secs % 60);
        clockFill.style.width = Math.min(100, Math.round(secs / 120 * 100)) + '%';
        clockEl.classList.toggle('is-long', over);
        clockCap.textContent = over && !strictMode ? (say('clockWrap') || '') : (say('clockAim') || '');
    }
    function updateHeard() {
        if (!heardEl) return;
        var n = wordCount(answer.value);
        updateClock(n);
        if (n === heardShown) return;
        heardShown = n;
        heardEl.hidden = n === 0;
        heardEl.textContent = (say('heardWords') || '{n}').replace('{n}', n);
    }
    function syncAuto() { syncTyping(); root.classList.toggle('iv-handsfree', !!(autoOn && Rec && !handsFreeBroken)); if (autoBtn) autoBtn.setAttribute('aria-pressed', autoOn ? 'true' : 'false'); if (!autoOn) hideSilence(); }
    if (Rec) syncAuto();
    syncTyping();
    // After the candidate has spoken and goes quiet, the Submit button itself counts the pause down ("Submitting in 4s · tap
    // to cancel"). A tap cancels the automatic send (the mic stays on); then they press Submit when they are done, or keep talking.
    function showSendCount(secs) {
        var text = (say('sendingIn') || 'Submitting in {n}s · tap to cancel').replace('{n}', secs);
        if (!sendCounting) { sendCounting = true; sendBtn.classList.add('is-counting'); sendBtn.innerHTML = '<i class="fa-solid fa-hourglass-half" aria-hidden="true"></i> <span></span>'; }
        sendBtn.lastChild.textContent = text;
    }
    function clearSendCount() {
        if (!sendCounting) return;
        sendCounting = false; sendBtn.classList.remove('is-counting'); sendBtn.innerHTML = sendHTML;
    }
    function hideSilence() { if (silenceBtn) silenceBtn.hidden = true; clearSendCount(); }
    if (silenceBtn) silenceBtn.addEventListener('click', function () { cancelledAuto = true; hideSilence(); status.textContent = say('sendCancelled') || ''; });
    function wordCount(t) { return (t.trim().match(/\S+/g) || []).length; }
    // "Let me think", "give me a moment", "hmm": the candidate said they are thinking, so wait much longer.
    var THINK_RE = patt('think');
    var addPrompted = false, thinkAckedFor = '';
    // The configured pause (admin: Interview experience), the same for everyone, unless they said they are thinking.
    // A full answer (10+ words, not "let me think") is judged finished after 60% of the configured pause (never under 2 s): people
    // who have said their piece were waiting the whole pause for nothing. Short answers and thinking pauses keep the full wait.
    function silenceFor(text) {
        var t = text.trim();
        if (matches(THINK_RE, t)) return Math.max(cfg.thinkMs, cfg.silenceMs);
        return wordCount(t) >= 10 ? Math.max(2000, Math.round(cfg.silenceMs * 0.6)) : cfg.silenceMs;
    }
    // Said aloud to finish ("that's it", "I'm done"), or to skip the question: acted on after a short beat, not the full pause.
    var FINISH_RE = patt('finish');
    var SKIP_RE = patt('skip');
    var SKIP_ANSWER = say('skipAnswer');
    silenceTimer = setInterval(function () {
        updateHeard();
        // Even a one-word answer ("No.") can be completed: the pause alone decides, and any new word restarts it.
        var ready = autoOn && Rec && listening && !busy && !finished && !cancelledAuto && !stage.classList.contains('needs-tap') &&
            stage.dataset.state !== 'speaking' && wordCount(answer.value) >= 1;
        if (!ready) { hideSilence(); return; }
        var wait = silenceFor(answer.value), quiet = Date.now() - lastSpeechAt, left = wait - quiet;
        if (quiet < 900 || Date.now() - lastTextAt < 800) { hideSilence(); return; } // still talking, or the text is still settling
        var txt = answer.value.trim();
        if (quiet >= 1200 && SKIP_ANSWER && matches(SKIP_RE, txt)) { answer.value = SKIP_ANSWER; baseText = SKIP_ANSWER; send(); return; }
        if (quiet >= 1200 && matches(FINISH_RE, txt)) { send(); return; }
        // They said they are thinking: acknowledge once instead of counting down.
        if (matches(THINK_RE, txt) && thinkAckedFor !== txt && quiet > 1500 && say('thinkAck', strictMode)) {
            thinkAckedFor = txt; hideSilence();
            speak(say('thinkAck', strictMode), { resume: true, onDone: function () { lastSpeechAt = Date.now(); } });
            return;
        }
        if (left <= 0) { hideSilence(); send(); return; }
        // The pause itself is the signal, like a person finishing their turn. The Submit button shows how long is left and a
        // tap cancels the send (they can also just keep talking). In every mode, but not while they said they are thinking.
        if (cfg.cancelBar && !matches(THINK_RE, txt)) showSendCount(Math.max(1, Math.ceil(left / 1000)));
        else hideSilence();
    }, 150);

    // ── Waiting room and breathing countdown ────────────────────────────────
    function showLobby() {
        return new Promise(function (resolve) {
            var box = document.getElementById('ivLobby'), go = document.getElementById('ivLobbyStart'), clock = document.getElementById('ivLobbyClock');
            if (!box || !go) { resolve(); return; }
            var left = Math.max(0, Math.round((endsAt - serverNow()) / 60000));
            if (clock) clock.textContent = 'Your interview time starts when you press Start and the first question is read out.';
            box.hidden = false; go.focus();
            go.addEventListener('click', function () { box.hidden = true; resolve(); }, { once: true });
        });
    }
    function showBreath(seconds) {
        return new Promise(function (resolve) {
            var box = document.getElementById('ivBreath'), label = document.getElementById('ivBreathLabel'), leftEl = document.getElementById('ivBreathLeft'), skip = document.getElementById('ivBreathSkip');
            if (!box) { resolve(); return; }
            var t0 = Date.now(), fin = false, iv;
            function end() { if (fin) return; fin = true; clearInterval(iv); box.hidden = true; resolve(); }
            function frame() {
                var el = (Date.now() - t0) / 1000, rem = Math.ceil(seconds - el);
                if (rem <= 0) { end(); return; }
                label.textContent = Math.floor(el / 4) % 2 === 0 ? 'Breathe in' : 'Breathe out';
                leftEl.textContent = rem + 's';
            }
            box.hidden = false; frame(); iv = setInterval(frame, 250);
            skip.focus();
            skip.addEventListener('click', end, { once: true });
        });
    }

    // ── Server calls ─────────────────────────────────────────────────────────
    function post(url, body) {
        return fetch(url, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) })
            .then(function (r) {
                return r.json().catch(function () { return {}; }).then(function (j) {
                    if (!r.ok) { var e = new Error(j.message || 'Something went wrong.'); e.retry = !!j.retry || r.status >= 500; e.status = r.status; throw e; }
                    return j;
                });
            }, function () {
                // fetch itself failed (connection dropped): say so, and keep the answer for a resend.
                var e = new Error('Connection lost.'); e.retry = true; e.net = true; throw e;
            });
    }
    function showError(msg) { errEl.textContent = msg; errEl.hidden = !msg; }
    function setBusy(on, label) {
        busy = on;
        sendBtn.disabled = on; endBtn.disabled = on; answer.readOnly = true;
        if (closeBtn) closeBtn.disabled = on;
        status.textContent = on ? label : '';
        if (on) setStage('thinking', finished ? 'Scoring…' : 'Thinking…'); else settle();
    }

    // ── Integrity signals: pasted text, leaving the interview screen ─────────
    // Counted per answer and sent with it; an organisation sees them as signals to review (never scored).
    var pastedChars = 0, awayCount = 0, awayMs = 0, awaySince = 0;
    // An interview answer is spoken or typed by the candidate, never pasted: the paste is refused (and still counted).
    function refuse(why) { status.textContent = why; showError(''); }
    answer.addEventListener('paste', function (e) {
        var text = (e.clipboardData || window.clipboardData) ? (e.clipboardData || window.clipboardData).getData('text') : '';
        pastedChars += (text || '').length;
        e.preventDefault();
        refuse('Pasting isn’t allowed in an interview. Say your answer' + (answer.readOnly ? '.' : ' or type it.'));
    });
    answer.addEventListener('drop', function (e) { e.preventDefault(); refuse('Dropping text in isn’t allowed in an interview.'); });
    answer.addEventListener('cut', function (e) { e.preventDefault(); });
    answer.addEventListener('beforeinput', function (e) {
        if (e.inputType === 'insertFromPaste' || e.inputType === 'insertFromDrop' || e.inputType === 'insertFromYank' || e.inputType === 'insertReplacementText') {
            e.preventDefault();
            refuse('Pasting isn’t allowed in an interview.');
        }
    });
    function goneAway() {
        if (awaySince || finished || busy || checking) return;
        awaySince = Date.now(); awayCount++;
    }
    function cameBack() {
        if (!awaySince) return;
        if (document.visibilityState === 'hidden' || !document.hasFocus()) return;
        awayMs += Date.now() - awaySince; awaySince = 0;
    }
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') goneAway(); else cameBack(); });
    window.addEventListener('blur', goneAway);
    window.addEventListener('focus', cameBack);
    function signals() {
        var away = awayMs + (awaySince ? Date.now() - awaySince : 0);
        return { pastedChars: pastedChars, awayCount: awayCount, awayMs: away };
    }
    function resetSignals() { pastedChars = 0; awayCount = 0; awayMs = 0; awaySince = 0; if (eye) eye.reset(); }

    // While the next question is being prepared the interviewer says one short line, like a person would,
    // instead of leaving a silent gap. Canned lines only (no AI call); a strict interviewer stays neutral.


    var ackAt = 0, ackIdx = Math.floor(Math.random() * 6);
    function ackLine() {
        if (finished || !('speechSynthesis' in window)) return;
        var list = sayList('acks', strictMode);
        if (!list.length) return;
        ackIdx = (ackIdx + 1) % list.length;
        ackAt = Date.now();
        speak(list[ackIdx], {});
    }
    // The next question waits for the line to finish instead of cutting it off.
    function afterAck(fn) {
        var tries = 0;
        (function wait() {
            var speaking = ackAt && Date.now() - ackAt < 4000 && window.speechSynthesis && window.speechSynthesis.speaking;
            if (speaking && tries++ < 30) { setTimeout(wait, 100); return; }
            var spokeAck = !!ackAt; ackAt = 0;
            if (spokeAck) setTimeout(fn, 450); else fn(); // a short beat, as a person would take before the next question
        })();
    }

    // How the answer landed, in a person's words (the server only says "strong" or "weak", never a number).

    var reactIdx = 0;
    function reactionLine(kind) {
        var list = kind === 'strong' ? sayList('reactStrong') : kind === 'weak' ? sayList('reactWeak') : [];
        return list.length ? list[reactIdx++ % list.length] : '';
    }
    // Pace: spoken answers are timed (audible seconds), so a rushed or very slow delivery gets one quiet on-screen tip.
    var paceHints = 0;
    function paceHint(text, ms) {
        var words = wordCount(text);
        if (paceHints >= 2 || words < 25 || ms < 10000) return '';
        var wpm = words / (ms / 60000);
        if (wpm > 185) return 'You were speaking quite fast. Slow down a little and pause between points.';
        if (wpm < 85) return 'You were speaking slowly. A steadier pace sounds more confident.';
        return '';
    }

    function send() {
        if (busy || finished) return; // Ctrl+Enter while the interviewer is thinking would resend the same answer
        var text = answer.value.trim();
        if (!text) {
            if (rec && !listening && !finished) { showError(''); startListening(); status.textContent = 'Listening… say your answer, then tap Submit.'; return; }
            showError(rec ? 'Nothing heard yet. Say your answer out loud, then tap Submit. “I don’t know” is a fine answer too.' : 'Say your answer first.');
            return;
        }
        stopListening(); showError(''); addPrompted = false; thinkAckedFor = '';
        setBusy(true, 'Interviewer is thinking…');
        var sentKey = draftKey();
        var body = usedVoice ? { answer: text, typed: false, speakingMs: voicedMs } : { answer: text, typed: true };
        var ackTimer = setTimeout(function () { ackLine(); }, 1100);
        var pace = usedVoice ? paceHint(text, voicedMs) : '';
        var sig = signals();
        body.pastedChars = sig.pastedChars; body.awayCount = sig.awayCount; body.awayMs = sig.awayMs;
        var gz = usedVoice && eye ? eye.peek() : null; // eye contact: three percentages, spoken answers only
        if (gz) { body.gazeSamples = gz.gazeSamples; body.gazeLookPct = gz.gazeLookPct; body.gazeFacePct = gz.gazeFacePct; }
        post('/api/interviews/' + encodeURIComponent(id) + '/answer', body)
            .then(function (step) {
                clearTimeout(ackTimer);
                answer.value = ''; baseText = ''; usedVoice = false; voicedMs = 0;
                resetSignals();
                clearDraft(sentKey);
                if (step.done) { finish(); return; }
                qEl.textContent = step.question; topicEl.textContent = step.topic || '';
                countEl.textContent = 'Question ' + step.questionNumber;
                setBusy(false);
                thoughtDone = false; lastSpeechAt = Date.now();
                // If no acknowledgement was needed while waiting, the reaction to the answer leads into the question.
                var lead = ackAt ? '' : reactionLine(step.reaction);
                afterAck(function () { speak((lead ? lead + ' ' : '') + step.question, { question: true }); });
                if (pace) { paceHints++; if (window.IqToast) IqToast.show(pace, 'info', { duration: 8000 }); }
                answer.focus();
            })
            .catch(function (e) {
                // The answer stays in the box — nothing is lost; resend when ready.
                clearTimeout(ackTimer); quiet();
                setBusy(false);
                showError(e.retry ? e.message + ' Your answer is kept — tap Submit again.' : e.message);
                if (e.net) netDown();
                else if (e.status === 401 || e.status === 403) issue({ key: 'auth', title: 'You were signed out',
                    body: 'Please log in again. Your interview is saved and will be waiting for you.', primary: { text: 'Log in', fn: function () { window.location.href = '/login?next=' + encodeURIComponent(window.location.pathname); } } });
                else issue({ key: 'send', title: e.status === 429 ? 'Slow down a little' : 'We couldn’t send your answer',
                    body: (e.message || 'Something went wrong.') + ' Your answer is kept, nothing is lost.',
                    primary: { text: 'Try again', fn: function () { send(); } }, secondary: { text: 'Close' },
                    report: e.status >= 500 ? 'answer ' + e.status + ' ' + e.message : null });
            });
    }

    // The progress page after the interview: the report takes a while to write, so say what is happening (steps move on a
    // timer, the bar eases towards 92% and only the real answer from the server completes it).
    var reportTimer = null;
    function showReportProgress() {
        var box = document.getElementById('ivReport');
        if (!box) return;
        var fill = document.getElementById('ivReportFill'), bar = document.getElementById('ivReportBar'), note = document.getElementById('ivReportNote');
        var steps = box.querySelectorAll('#ivReportSteps li');
        var started = Date.now();
        box.hidden = false;
        function setStep(active) {
            steps.forEach(function (li, i) {
                var icon = li.querySelector('i');
                li.className = i < active ? 'is-done' : i === active ? 'is-active' : '';
                icon.className = i < active ? 'fa-solid fa-circle-check' : i === active ? 'fa-solid fa-circle-notch fa-spin' : 'fa-regular fa-circle';
            });
        }
        function tick() {
            var t = (Date.now() - started) / 1000;
            var pct = Math.round(92 * (1 - Math.exp(-t / 14)));
            fill.style.width = pct + '%'; bar.setAttribute('aria-valuenow', String(pct));
            setStep(t < 4 ? 1 : t < 12 ? 2 : 3);
            if (note && t > 40) note.hidden = false;
        }
        tick();
        clearInterval(reportTimer);
        reportTimer = setInterval(tick, 500);
    }
    function hideReportProgress() {
        clearInterval(reportTimer);
        var box = document.getElementById('ivReport');
        if (box) box.hidden = true;
    }
    function completeReportProgress() {
        clearInterval(reportTimer);
        var fill = document.getElementById('ivReportFill'), bar = document.getElementById('ivReportBar'), sub = document.getElementById('ivReportSub');
        if (fill) fill.style.width = '100%';
        if (bar) bar.setAttribute('aria-valuenow', '100');
        var steps = document.querySelectorAll('#ivReportSteps li');
        steps.forEach(function (li) { li.className = 'is-done'; var i = li.querySelector('i'); if (i) i.className = 'fa-solid fa-circle-check'; });
        if (sub) sub.textContent = 'Your report is ready.';
    }

    function finish() {
        if (finished) return;
        finished = true; stopListening();
        quiet();
        // A real interviewer closes the call: the thank-you plays while the report is being scored.
        var bye = say('closing', strictMode);
        if (bye) speak(bye, {});
        // The interview is over: camera off, no more photos, nothing more to flag.
        if (proctor) { proctor.stop(); proctor = null; }
        if (presence) { presence.stop(); presence = null; }
        if (guard) guard.disarm();
        stopMeter();
        if (selfVid && selfVid.srcObject) selfVid.srcObject.getTracks().forEach(function (t) { t.stop(); });
        setBusy(true, '');
        showReportProgress();
        post('/api/interviews/' + encodeURIComponent(id) + '/finish')
            .then(function (j) {
                if (window.iqTrack) iqTrack('interview_finish');
                completeReportProgress();
                // Over: no answer text should stay behind in this browser (a shared computer).
                try { Object.keys(localStorage).forEach(function (k) { if (k.indexOf('iv-draft:' + id + ':') === 0) localStorage.removeItem(k); }); } catch (x) { /* storage off */ }
                // The report page also routes an unscored (no answers) interview back to the right list.
                setTimeout(function () { window.location.href = j.reportUrl || backUrl; }, 450);
            })
            .catch(function (e) {
                hideReportProgress();
                finished = false; setBusy(false); settle();
                showError(e.message + ' Tap “End & get report” to try again.');
                if (e.net) netDown();
                else issue({ key: 'finish', title: 'We couldn’t finish the interview',
                    body: (e.message || 'Something went wrong.') + ' Your answers are safe. Try again to get your report.',
                    primary: { text: 'Try again', fn: function () { finish(); } }, secondary: { text: 'Close' }, report: e.status >= 500 ? 'finish ' + e.status : null, always: true });
            });
    }

    // ── Draft: a reload or a crashed tab mustn't lose an answer in progress ───────────────
    // Kept per question in this browser only; cleared once the server has the answer.
    function draftKey() { return 'iv-draft:' + id + ':' + (countEl.textContent || ''); }
    function saveDraft() { try { if (answer.value.trim()) localStorage.setItem(draftKey(), answer.value); else localStorage.removeItem(draftKey()); } catch (x) { /* storage off */ } }
    function clearDraft(key) { try { localStorage.removeItem(key || draftKey()); } catch (x) { /* storage off */ } }
    try {
        var saved = localStorage.getItem(draftKey());
        if (saved && !answer.value) { answer.value = saved; status.textContent = 'Your unsent answer was restored.'; }
    } catch (x) { /* storage off */ }
    var draftTimer = null;
    answer.addEventListener('input', function () { lastSpeechAt = Date.now(); lastTextAt = Date.now(); hideSilence(); clearTimeout(draftTimer); draftTimer = setTimeout(saveDraft, 400); });

    sendBtn.addEventListener('click', function () {
        if (sendCounting) { cancelledAuto = true; clearSendCount(); status.textContent = say('sendCancelled') || ''; return; }
        send();
    });
    // End (bottom bar) and the close button (top corner) both leave the call: the interview is scored on
    // what was answered, like hanging up a real one. Nothing is lost without asking first.
    function confirmEnd() {
        if (busy || finished) return;
        if (window.IntQuesConfirm && IntQuesConfirm.show) {
            IntQuesConfirm.show({ title: 'End the interview?', body: 'You’ll get a report on the questions answered so far. The interview can’t be resumed after this.', confirmText: 'End & get report', cancelText: 'Stay in interview', danger: true }).then(function (ok) { if (ok) finish(); });
        } else { finish(); } // the dialog script is site-wide; without it the click that asked to end still ends it
    }
    endBtn.addEventListener('click', confirmEnd);
    if (closeBtn) closeBtn.addEventListener('click', confirmEnd);

    // ── Full screen, like a video call ───────────────────────────────────────
    var fullBtn = document.getElementById('ivFull');
    var docEl = document.documentElement;
    var canFull = !!(document.fullscreenEnabled && docEl.requestFullscreen);
    /** On a computer the interview must stay in full screen (a phone has no full screen to stay in). */
    // A phone or tablet has no full screen to stay in. A computer always does — even one with a touch screen, which is why this does
    // not go by "(pointer: coarse)" alone: that is also true for some touch monitors and laptops whose mouse the browser does not count first.
    function isPhoneLike() {
        var ua = navigator.userAgent || '';
        if (navigator.userAgentData && navigator.userAgentData.mobile === true) return true;
        if (/Android|iPhone|iPad|iPod|Mobile/i.test(ua)) return true;
        var mm = window.matchMedia;
        return !!(mm && mm('(pointer: coarse)').matches && !mm('(any-pointer: fine)').matches && Math.min(screen.width, screen.height) < 600);
    }
    function fullRequired() { return canFull && !isPhoneLike(); }
    function isFull() { return !!document.fullscreenElement; }
    function enterFull() {
        if (!canFull || isFull()) return;
        try {
            var p = docEl.requestFullscreen({ navigationUI: 'hide' });
            // In full screen Chrome and Edge can hand Esc to the page: leaving then takes a long press instead of a tap.
            if (p && p.then) p.then(function () { try { if (navigator.keyboard && navigator.keyboard.lock) navigator.keyboard.lock(['Escape']).catch(function () {}); } catch (e2) { /* optional */ } });
            if (p && p.catch) p.catch(function () {});
        } catch (x) { /* not allowed here */ }
    }
    function syncFull() {
        if (!fullBtn) return;
        var on = isFull();
        fullBtn.setAttribute('aria-label', on ? 'Exit full screen' : 'Full screen');
        fullBtn.title = on ? 'Exit full screen' : 'Full screen';
        fullBtn.innerHTML = '<i class="fa-solid ' + (on ? 'fa-compress' : 'fa-expand') + '" aria-hidden="true"></i>';
    }
    if (fullBtn && canFull && fullRequired()) fullBtn.hidden = true; // leaving full screen is a violation, so no button offers it
    else if (fullBtn && canFull) {
        fullBtn.hidden = false;
        fullBtn.addEventListener('click', function () {
            if (isFull()) { var p = document.exitFullscreen(); if (p && p.catch) p.catch(function () {}); } else enterFull();
        });
        document.addEventListener('fullscreenchange', syncFull);
    }
    answer.addEventListener('keydown', function (e) { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) send(); });

    // ── Camera + microphone (self-view in the corner of the call) ───────────
    var selfBox = document.getElementById('ivSelf');
    var selfVid = selfBox && selfBox.querySelector('video');
    var devicesOk = false, checking = false, asked = false;
    // Proctored assignment: camera photos at random times go to the organisation (exam-proctor.js,
    // /api/proctor/snapshot), exactly as in a proctored exam. Consent was given before starting.
    var proctorAttempt = root.dataset.proctorAttempt || null;
    var proctor = null;
    var camState = document.getElementById('ivCamState');
    function setCam(on) {
        if (!camState) return;
        camState.classList.toggle('is-off', !on);
        camState.querySelector('.ivz-ctl-label').textContent = on ? 'Camera on' : 'Camera off';
        camState.querySelector('i').className = 'fa-solid ' + (on ? 'fa-video' : 'fa-video-slash');
    }
    setCam(false);
    // ── Eye contact coach (opt-in, on this device only; see eye-contact.js) ──────────────
    // Downloads about 7 MB once (browser-cached), then checks the self-view about 3 times a second. Only three
    // percentages per answer are sent with the answer; nothing from the camera is stored or uploaded.
    var eye = null, eyeWanted = false, eyeBtn = document.getElementById('ivEye'), eyeLabel = document.getElementById('ivEyeLabel');
    function eyeSay(text, pressed, disabled) {
        if (eyeLabel) eyeLabel.textContent = text;
        if (eyeBtn) { eyeBtn.setAttribute('aria-pressed', pressed ? 'true' : 'false'); eyeBtn.disabled = !!disabled; }
    }
    function eyeStart() {
        if (eye || !eyeWanted || !devicesOk || !selfVid) return;
        eyeSay('Loading eye coach…', true, true);
        var c = window.IqEyeContact.create(selfVid, function () { return !busy && !finished; });
        c.start().then(function () { eye = c; eyeSay('Eye coach on', true, false); })
            .catch(function () { eyeWanted = false; eyeSay('Eye coach not available', false, true); });
    }
    if (eyeBtn && cfg.eye && window.IqEyeContact && typeof WebAssembly === 'object') {
        eyeBtn.hidden = false;
        eyeWanted = stored('iq-iv-eye') === '1';
        eyeBtn.addEventListener('click', function () {
            if (eye) { eye.stop(); eye = null; eyeWanted = false; store('iq-iv-eye', '0'); eyeSay('Eye contact coach', false, false); return; }
            eyeWanted = true; store('iq-iv-eye', '1'); eyeStart();
        });
    }
    // ── Proctoring: an interview is a real call, so leaving it is not allowed ────────────────────────────
    // The exam guard (exam-integrity.js) reports each event to the server, which counts the strikes (a reload cannot
    // reset them) and ends the interview at the limit: what was answered is scored and the organisation sees it was ended
    // for violations. The face check runs in the browser (face-presence.js); a face leaving the picture is reported but
    // never ends the interview, a second face is a strike. Nothing from the camera is sent except the proctored photos.
    var MAX_STRIKES = 3;
    var guard = null, presence = null, faceInfo = null, closing = false, alertEl = null, toastEl = null, toastTimer = null;
    function ivToast(text, ms) {
        if (!toastEl) {
            toastEl = document.createElement('div');
            toastEl.className = 'ivz-toast'; toastEl.setAttribute('role', 'status'); toastEl.setAttribute('aria-live', 'polite');
            document.body.appendChild(toastEl);
        }
        toastEl.textContent = text; toastEl.classList.add('is-on');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(function () { toastEl.classList.remove('is-on'); }, ms || 6000);
    }
    function closeAlert() { if (alertEl) { alertEl.remove(); alertEl = null; } }
    /** A popup that must be read: title, text, a "Violation n of 3" meter, and a button (none = a wait screen). */
    function showAlert(o) {
        closeAlert();
        var ov = document.createElement('div');
        ov.className = 'ivz-alert'; ov.setAttribute('role', 'alertdialog'); ov.setAttribute('aria-modal', 'true'); ov.setAttribute('aria-labelledby', 'ivzAlertTitle');
        var box = document.createElement('div'); box.className = 'ivz-alert-box' + (o.fatal ? ' is-fatal' : '');
        var ico = document.createElement('div'); ico.className = 'ivz-alert-ico';
        ico.innerHTML = '<i class="fa-solid ' + (o.fatal ? 'fa-ban' : 'fa-triangle-exclamation') + '" aria-hidden="true"></i>';
        var h = document.createElement('h2'); h.id = 'ivzAlertTitle'; h.textContent = o.title;
        var p = document.createElement('p'); p.textContent = o.body;
        box.appendChild(ico); box.appendChild(h); box.appendChild(p);
        if (o.meter) {
            var m = document.createElement('div'); m.className = 'ivz-alert-meter'; m.setAttribute('aria-label', o.meter);
            for (var i = 0; i < MAX_STRIKES; i++) { var d = document.createElement('span'); if (i < o.count) d.className = 'on'; m.appendChild(d); }
            var mt = document.createElement('b'); mt.textContent = o.meter; box.appendChild(m); box.appendChild(mt);
        }
        if (o.note) { var n = document.createElement('p'); n.className = 'ivz-alert-note'; n.textContent = o.note; box.appendChild(n); }
        if (o.detail) { var dt = document.createElement('p'); dt.className = 'ivz-alert-detail'; dt.textContent = o.detail; box.appendChild(dt); }
        ov.dataset.kind = o.kind || 'rule'; if (o.key) ov.dataset.key = o.key;
        if (o.button) {
            var b = document.createElement('button'); b.type = 'button'; b.className = 'ivz-alert-btn'; b.textContent = o.button;
            b.addEventListener('click', function () { closeAlert(); if (o.onClose) o.onClose(); });
            box.appendChild(b);
            if (o.secondary) {
                var b2 = document.createElement('button'); b2.type = 'button'; b2.className = 'ivz-alert-btn ivz-alert-btn--ghost'; b2.textContent = o.secondary.text;
                b2.addEventListener('click', function () { closeAlert(); if (o.secondary.fn) o.secondary.fn(); });
                box.appendChild(b2);
            }
            setTimeout(function () { b.focus(); }, 0);
        } else {
            var w = document.createElement('div'); w.className = 'ivz-alert-wait'; w.innerHTML = '<i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i>';
            box.appendChild(w);
        }
        ov.appendChild(box); document.body.appendChild(ov); alertEl = ov;
    }
    // ── Technical problems: the candidate is always told, in plain words, with a way forward ─────────────────────────
    // A popup (never a silent failure): what happened, whether their answer is safe, and a button to try again. A proctoring popup
    // that is already open comes first; this one then follows. Sent to the support team as well, so a recurring glitch is found.
    function issue(o) {
        if (finished && !o.always) return;
        if (alertEl && alertEl.dataset.kind !== 'issue') {
            o.waits = (o.waits || 0) + 1;
            if (o.waits < 15) setTimeout(function () { issue(o); }, 2000);
            return;
        }
        if (alertEl && alertEl.dataset.key === o.key) return;
        var primary = o.primary || { text: 'OK' };
        showAlert({
            kind: 'issue', key: o.key, title: o.title, body: o.body, detail: o.detail,
            button: primary.text, onClose: primary.fn, secondary: o.secondary
        });
        if (o.report) {
            // Reaches /admin/errors through the page's error reporter (rate limited there).
            setTimeout(function () { throw new Error('Interview room: ' + o.key + ' - ' + String(o.report).slice(0, 160) + ' | ' + (navigator.userAgent || '').slice(0, 80)); }, 0);
        }
    }
    function closeIssue(key) { if (alertEl && alertEl.dataset.kind === 'issue' && (!key || alertEl.dataset.key === key)) closeAlert(); }
    // The connection: told once when it drops, and again (briefly) when it is back.
    var netIsDown = false, beatFails = 0;
    function netDown() {
        if (netIsDown || finished) return;
        netIsDown = true;
        issue({ key: 'net', title: 'No connection to IntQues',
            body: 'We can’t reach the server right now. Check your internet connection. The interview carries on by itself when it is back; your clock keeps running and your answers are kept.',
            primary: { text: 'OK' } });
    }
    function netUp() {
        beatFails = 0;
        if (!netIsDown) return;
        netIsDown = false; closeIssue('net');
        ivToast('You are back online.');
    }
    window.addEventListener('offline', netDown);
    window.addEventListener('online', netUp);
    // A script error inside the room itself (not a browser extension's): say so once in a while, never a flood.
    var glitchAt = 0, glitchShown = 0;
    function glitch(why) {
        var now = Date.now();
        // The reports this room and the face check send on purpose (thrown to reach the error reporter) are not new problems.
        if (/(Interview room:|Face check could not load)/.test(String(why || '')) || /ResizeObserver/.test(String(why || ''))) return;
        if (finished || glitchShown >= 2 || now - glitchAt < 60000) return;
        glitchAt = now; glitchShown++;
        issue({ key: 'glitch', title: 'Something went wrong',
            body: 'A technical problem happened in the interview room. Your answers so far are saved. If the interviewer stops responding, reload this page and you will continue where you left off.',
            primary: { text: 'OK' }, secondary: { text: 'Reload page', fn: function () { window.location.reload(); } }, detail: String(why || '').slice(0, 90) });
    }
    function ownScript(src) { src = String(src || ''); return src.indexOf('/static/js/') >= 0 || src.indexOf(location.origin) === 0 && src.indexOf('/static/') >= 0; }
    window.addEventListener('error', function (ev) { if (ev && ownScript(ev.filename)) glitch(ev.message); });
    window.addEventListener('unhandledrejection', function (ev) {
        var r = ev && ev.reason; var st = r && r.stack ? String(r.stack) : '';
        if (ownScript(st) || /\/static\/js\//.test(st)) glitch(r && r.message);
    });
    /** A photo of the moment something was flagged: only assigned and job interviews have a proctor, so practice never takes one. */
    function evidence() { if (proctor && proctor.snapNow) { try { proctor.snapNow(); } catch (x) { /* best effort */ } } }
    function warnViolation(type, message, count, max) {
        if (finished || closing) return;
        evidence();
        showAlert({
            title: 'Not allowed during the interview', body: message, count: count, meter: 'Violation ' + count + ' of ' + max,
            note: 'At ' + max + ' the interview ends and is reported to ' + (assigned ? 'the organisation' : 'your record') + ' as a violation.',
            button: 'I understand, continue',
            onClose: function () { if (guard) guard.acknowledge(); enterFull(); }
        });
    }
    /** The strike limit was reached (the server has ended and scored the interview, or is about to). */
    function endForViolations(message, faceLost, type) {
        if (closing) return;
        faceBack();
        closing = true; finished = true;
        stopListening(); quiet();
        evidence();
        if (proctor) { var pr = proctor; proctor = null; setTimeout(function () { pr.stop(); }, 1500); }
        if (presence) { presence.stop(); presence = null; }
        stopMeter();
        if (selfVid && selfVid.srcObject) selfVid.srcObject.getTracks().forEach(function (t) { t.stop(); });
        if (document.fullscreenElement) { try { document.exitFullscreen(); } catch (x) { /* nothing to leave */ } }
        showAlert({
            fatal: true, title: 'Interview ended',
            body: (type === 'camera-lost' || type === 'mic-lost')
                ? 'Your ' + (type === 'camera-lost' ? 'camera' : 'microphone') + ' was turned off during the interview, so it has been cancelled and reported as a violation. The answers you gave are being scored.'
                : faceLost
                ? 'Your face was not visible on the camera for more than ' + FACE_LIMIT + ' seconds, so this interview has been cancelled and reported as a violation. The answers you gave are being scored.'
                : (message ? message + ' ' : '') + 'You reached ' + MAX_STRIKES + ' violations, so this interview has been ended and reported as a violation. The answers you gave are being scored.'
        });
        var gone = false;
        function go(url) {
            if (gone) return; gone = true;
            try { Object.keys(localStorage).forEach(function (k) { if (k.indexOf('iv-draft:' + id + ':') === 0) localStorage.removeItem(k); }); } catch (x) { /* storage off */ }
            window.location.href = url || ('/interviews/' + encodeURIComponent(id));
        }
        // The server answers the last report once it has ended and scored the interview; if that answer is lost, ask it to finish.
        closing = { go: go };
        setTimeout(function () {
            post('/api/interviews/' + encodeURIComponent(id) + '/finish').then(function (j) { go(j.reportUrl); }).catch(function () { go(); });
        }, 12000);
    }
    // The face must stay on camera. It is reported as gone after about 6 seconds without one (face-presence.js), with a gentle
    // toast; after FACE_COUNT seconds a red countdown shows, and at FACE_LIMIT seconds the interview is cancelled and reported
    // as a violation.
    var FACE_COUNT = 15, FACE_LIMIT = 30, FACE_SEEN_MS = 6000;
    var faceAbsent = false, missTimer = null, faceGoneAt = 0, faceBar = null;
    function faceBarText(left) {
        if (!faceBar) {
            faceBar = document.createElement('div');
            faceBar.className = 'ivz-facebar'; faceBar.setAttribute('role', 'alert');
            document.body.appendChild(faceBar);
        }
        faceBar.innerHTML = '<i class="fa-solid fa-user-slash" aria-hidden="true"></i><span><b>We can’t see your face.</b> Look at the camera now: the interview is cancelled in <b>' + left + 's</b>.</span>';
    }
    function faceBarOff() { if (faceBar) { faceBar.remove(); faceBar = null; } }
    function faceTick() {
        if (!faceAbsent || !guard || finished || closing || checking) { faceBarOff(); return; }
        var gone = Math.floor((Date.now() - faceGoneAt) / 1000), left = Math.max(0, FACE_LIMIT - gone);
        if (left <= 0) { faceBarOff(); closeAlert(); guard.registerFatal('face-lost'); return; }
        if (gone >= FACE_COUNT) faceBarText(left);
        missTimer = setTimeout(faceTick, 500);
    }
    function faceGone() {
        if (faceAbsent) return;
        faceAbsent = true; faceGoneAt = Date.now() - FACE_SEEN_MS;
        ivToast('We can’t see you. Please sit in front of the camera and keep your face in the picture.');
        clearTimeout(missTimer); faceTick();
    }
    function faceBack() { faceAbsent = false; clearTimeout(missTimer); faceBarOff(); }
    function startProctoring(stream) {
        if (!guard && window.ExamIntegrity) {
            guard = new ExamIntegrity({
                maxViolations: MAX_STRIKES, attemptId: id, skipFullscreen: !fullRequired(), trackBlur: true, armed: false,
                reportUrl: '/api/interviews/' + encodeURIComponent(id) + '/violation',
                onWarning: warnViolation,
                onTerminate: function (type, message) { endForViolations(message, type === 'face-lost', type); },
                onServer: function (d) { if (d && d.terminated) { if (!closing) endForViolations(); if (closing && closing.go) setTimeout(closing.go, 1800); } }
            });
            // Strikes already on record (a reload does not give them back).
            guard.violationCount = parseInt(root.dataset.strikes, 10) || 0;
            guard.start();
        }
        if (guard) guard.arm();
        if (presence) { presence.stop(); presence = null; }
        if (assigned && window.IqFacePresence && selfVid) {
            presence = IqFacePresence.create(selfVid, {
                everyMs: 1000, noFaceMs: 6000, multiSamples: 5,
                active: function () { return !finished && !checking; },
                onEvent: function (ev) {
                    if (!guard || finished) return;
                    if (ev === 'no-face') { guard.note('no-face'); evidence(); faceGone(); }
                    else if (ev === 'face-back') { guard.note('face-back'); faceBack(); }
                    else if (ev === 'looking-away') { guard.note('looking-away'); evidence(); ivToast('Please look at the screen. Looking away for long is reported.'); }
                    else if (ev === 'looking-back') guard.note('looking-back');
                    else if (ev === 'multiple-faces') guard.register('multiple-faces');
                }
            });
            presence.start().catch(function () { presence = null; });
        }
    }

    // If the browser did not go full screen (or it was left some other way), a popup asks for it again: nothing else can be done meanwhile.
    function demandFull() {
        if (!fullRequired() || !devicesOk || finished || closing || checking || alertEl || isFull()) return;
        showAlert({
            title: 'Full screen is required',
            body: 'This interview must stay in full screen, the way a real one stays on the call. Go back to full screen to continue.',
            button: 'Go full screen',
            onClose: enterFull
        });
    }
    setInterval(demandFull, 500);
    document.addEventListener('fullscreenchange', function () { setTimeout(demandFull, 0); });

    // The proctoring heartbeat (assigned interviews): every 10 s the server hears how many faces the camera shows. It cancels the
    // interview itself after 45 s without one, and treats a room that goes quiet while answers keep arriving as tampered with.
    function beat() {
        if (!assigned || !guard || !devicesOk || finished || closing) return;
        var faces = presence ? presence.count() : -1;
        fetch('/api/interviews/' + encodeURIComponent(id) + '/heartbeat?faces=' + faces, { method: 'POST', credentials: 'same-origin' })
            .then(function (r) { if (!r.ok) throw new Error('heartbeat ' + r.status); return r.json(); })
            .then(function (d) { netUp(); if (d && d.terminated && !closing && !finished) endForViolations(); })
            .catch(function () { if (++beatFails >= 3) netDown(); /* the next beat tries again */ });
    }
    setInterval(beat, 10000);
    // A second screen plugged in or switched on during an assigned interview is a violation; elsewhere it is only noted.
    var screenSeen = false;
    setInterval(function () {
        if (!guard || !devicesOk || finished || closing || checking || !window.screen || !('isExtended' in window.screen)) return;
        if (!window.screen.isExtended) { screenSeen = false; return; }
        if (screenSeen) return;
        screenSeen = true;
        if (assigned) guard.register('second-screen'); else guard.note('second-screen-seen');
    }, 2000);

    function useDevices(stream) {
        devicesOk = true;
        setTimeout(eyeStart, 0);
        startProctoring(stream);
        setCam(true);
        startMeter(stream);
        if (selfVid) { selfVid.srcObject = stream; var p = selfVid.play(); if (p && p.catch) p.catch(function () {}); selfBox.hidden = false; }
        if (proctorAttempt && window.ExamProctor && selfVid) {
            if (proctor) { proctor.stream = null; proctor.stop(); }
            proctor = new ExamProctor({ videoEl: selfVid, attemptId: proctorAttempt, monitorAudio: false });
            proctor.stream = stream;
            proctor.start();
        }
        stream.getTracks().forEach(function (t) {
            t.addEventListener('ended', function () {
                // Turning the camera or microphone off in the middle of an interview is a strike (fatal when assigned, as in a proctored exam).
                // In an assigned interview, as in a proctored exam, that ends the interview at once.
                if (guard && !finished && devicesOk && assigned) guard.registerFatal(t.kind === 'video' ? 'camera-lost' : 'mic-lost');
                else if (guard && !finished && devicesOk) guard.register(t.kind === 'video' ? 'camera-blocked' : 'mic-blocked');
                devicesLost();
            });
        });
    }
    function devicesLost() {
        if (!devicesOk || finished || closing) return;
        devicesOk = false;
        setCam(false);
        if (selfBox) selfBox.hidden = true;
        if (proctor) { proctor.stop(); proctor = null; }
        if (presence) { presence.stop(); presence = null; }
        faceBack();
        stopMeter();
        quiet();
        stopListening();
        requireDevices('Your camera or microphone turned off. Turn both back on to continue — the clock is still running.');
    }
    function requireDevices(intro) {
        if (!window.IntQuesDeviceCheck || checking) return Promise.resolve(true);
        checking = true;
        if (guard) guard.disarm(); // nothing done while the check is open is a violation
        return IntQuesDeviceCheck.run({
            title: asked ? 'Camera or microphone is off' : 'Ready when you are',
            intro: intro,
            confirmText: 'Continue interview',
            cancelText: 'Leave for now',
            // The first check also makes sure the candidate is heard ("say hello"): a dead or muted microphone is found here, not
            // after the first question. Coming back after the devices were lost, it only needs the devices on again.
            requireSpeech: !asked,
            requireRecognition: true,
            // An assigned interview needs the candidate on camera, alone, before it starts (and again after the camera comes back).
            // Practice interviews do not check the face at all: the camera is on, that is all.
            requireFace: !!assigned,
            strictFace: !!assigned,
            requireSingleScreen: !!assigned,
            onFace: function (r) { faceInfo = r; },
            keepStream: true,
            note: (proctorAttempt
                ? 'Like a real video interview, keep your camera and microphone on. This interview is proctored: camera photos are taken at random times and shared with the organisation.'
                : 'Like a real video interview, keep your camera and microphone on. Your camera is shown only to you and is never recorded.')
                + ' The interview runs in full screen: leaving it, opening another tab or app, pasting or a second person on camera are violations, and ' + MAX_STRIKES + ' end the interview. Your face must stay on camera: if it is missing for more than ' + FACE_LIMIT + ' seconds the interview is cancelled.'
                + (assigned ? ' Pasted answers and time spent away from this screen are shared with the organisation.' : '')
        }).then(function (stream) {
            checking = false;
            asked = true;
            if (!stream) { window.location.href = backUrl; return false; }
            enterFull(); // still inside the Continue click, so the browser allows it
            useDevices(stream);
            // For the reviewer: the face was seen before the interview began (or this browser could not check).
            if (guard && faceInfo) guard.note(faceInfo.unavailable ? 'face-check-unavailable' : 'face-verified');
            return true;
        });
    }

    // Check devices, then read the first question aloud: the Continue click also lets the browser speak.
    requireDevices('Your interviewer is ready. Check that your camera and microphone are on, then continue — the first question will be read aloud.')
        .then(function (ok) {
            if (ok === false) return;
            // Waiting room, then a calm breath, then the first question. Only before the first question: a
            // reload mid-interview goes straight back in. The interview clock started when the session was
            // created, and POST /begin restarts it once the lobby and breath are done, so none of this comes out of
            // the candidate's minutes. The server accepts begin only within 3 minutes of creating the interview, so
            // the lobby and breath are skipped when more than ~2 minutes have already gone.
            var startedAt = new Date(root.dataset.startedAt).getTime();
            var enough = cfg.first && (!startedAt || serverNow() - startedAt < 120000);
            var chain = Promise.resolve();
            if (cfg.first && enough && cfg.lobby) chain = chain.then(showLobby);
            if (cfg.first && enough && cfg.breath > 0) chain = chain.then(function () { return showBreath(Math.min(cfg.breath, 30)); });
            chain.then(function () {
                if (!cfg.first) return;
                return fetch('/api/interviews/' + id + '/begin', { method: 'POST', credentials: 'same-origin' })
                    .then(function (r) { return r.ok ? r.json() : null; })
                    .then(function (j) { if (j && j.endsAt) { endsAt = new Date(j.endsAt).getTime(); } })
                    .catch(function () { /* the original clock stays: nothing is lost */ });
            }).then(function () {
                setTimeout(function () {
                    var ask = function () { speak(qEl.textContent, { question: true }); };
                    // The first thing a real interviewer does is say hello, not read out a question.
                    if (cfg.first && 'speechSynthesis' in window && say('greeting', strictMode)) {
                        speak(say('greeting', strictMode), { onDone: function () { setTimeout(ask, 500); } });
                    } else ask();
                }, 300);
            });
        });
})();
