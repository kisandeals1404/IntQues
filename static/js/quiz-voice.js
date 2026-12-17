/*
 * Quiz voice mode (quiz-play.ftl): reads each question and its options aloud, then listens for the
 * answer — "B", "option C", "the third one" or part of the option text — plus "next", "back",
 * "repeat", "skip" and "stop voice". Practice mode reads the result and explanation and moves on by
 * itself, so a whole quiz can be done hands-free. Uses only the browser's own speech engines
 * (speechSynthesis + SpeechRecognition): no audio leaves the device beyond what the browser's
 * recogniser itself does. Where the browser can't listen, it still reads aloud.
 *
 * The page provides window.qplayVoiceApi = { state(), pick(letter), next(), prev(), skip() } and
 * calls IQQuizVoice.onQuestion() / onFeedback(info) / onPicked(letter) / onFinished().
 */
(function () {
    'use strict';
    var synth = window.speechSynthesis;
    var Rec = window.SpeechRecognition || window.webkitSpeechRecognition;
    var KEY = 'iq-quiz-voice';
    var on = false, rec = null, listening = false, speakingToken = 0, pendingTimer = null;
    var btn, pill, pillText, pillReplaces = null;

    function api() { return window.qplayVoiceApi; }
    function save(v) { try { localStorage.setItem(KEY, v ? '1' : '0'); } catch (e) { /* storage off */ } }

    function pickVoice(u) {
        if (!synth) return;
        var vs = synth.getVoices() || [];
        var v = vs.filter(function (x) { return /^en[-_]IN/i.test(x.lang); })[0] || vs.filter(function (x) { return /^en/i.test(x.lang); })[0];
        if (v) u.voice = v;
    }

    function speak(text, then) {
        stopListening();
        if (!synth) { if (then) then(); return; }
        synth.cancel();
        var token = ++speakingToken;
        var u = new SpeechSynthesisUtterance(text);
        pickVoice(u);
        u.rate = 1;
        u.onend = u.onerror = function () { if (token === speakingToken && on && then) then(); };
        setPill('Reading…');
        synth.speak(u);
    }

    function setPill(t) { if (pillText) pillText.textContent = t; }

    function questionText() {
        var s = api().state();
        if (!s) return '';
        var parts = ['Question ' + (s.idx + 1) + ' of ' + s.total + '.', s.question];
        s.options.forEach(function (o) { parts.push(o.display + '. ' + o.text + '.'); });
        return parts.join(' ');
    }

    function readQuestion() {
        if (!on) return;
        var s = api().state();
        if (!s) return;
        if (s.locked) { speak('Question ' + (s.idx + 1) + ' is already answered. Say next to continue.', listen); return; }
        speak(questionText(), listen);
    }

    /* ── Listening ─────────────────────────────────────────── */
    var ORDINALS = { first: 0, one: 0, '1': 0, second: 1, two: 1, '2': 1, third: 2, three: 2, '3': 2, fourth: 3, four: 3, '4': 3, last: 3 };
    var LETTER_WORDS = { a: 'A', ay: 'A', eh: 'A', b: 'B', be: 'B', bee: 'B', c: 'C', see: 'C', sea: 'C', d: 'D', dee: 'D', de: 'D' };

    function norm(t) { return String(t || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim(); }

    function interpret(transcript) {
        var t = norm(transcript);
        if (!t) return null;
        // Saying an option word for word picks it, before the command words below: an option such
        // as "Pass by value" or "Back propagation" used to be heard as skip / go back.
        var st = api().state();
        if (st) {
            var exactOpt = st.options.filter(function (x) { return norm(x.text) === t; })[0];
            if (exactOpt) return { letter: exactOpt.letter, display: exactOpt.display };
        }
        if (/\b(stop voice|voice off|turn off voice|stop listening)\b/.test(t)) return { cmd: 'off' };
        if (/\b(repeat|again|say that again|read again)\b/.test(t)) return { cmd: 'repeat' };
        if (/\b(next|continue|move on)\b/.test(t)) return { cmd: 'next' };
        if (/\b(previous|back|go back)\b/.test(t)) return { cmd: 'prev' };
        if (/\b(skip|pass)\b/.test(t)) return { cmd: 'skip' };
        var s = api().state();
        if (!s) return null;
        var words = t.split(' ');
        // "option b", "answer c", "b", "it's d"
        for (var i = 0; i < words.length; i++) {
            var w = words[i];
            var prev = words[i - 1];
            if (LETTER_WORDS[w] && (words.length <= 3 || prev === 'option' || prev === 'answer' || prev === 'is' || prev === 'letter')) {
                var disp = LETTER_WORDS[w];
                var o = s.options.filter(function (x) { return x.display === disp; })[0];
                if (o) return { letter: o.letter, display: o.display };
            }
            if (ORDINALS.hasOwnProperty(w) && (words.length <= 3 || /option|one|answer/.test(t))) {
                // "last" is the last option there is: a True/False question has only two.
                var o2 = s.options[w === 'last' ? s.options.length - 1 : ORDINALS[w]];
                if (o2) return { letter: o2.letter, display: o2.display };
            }
        }
        // Spoke (part of) the option text: best word overlap.
        var best = null, bestScore = 0;
        s.options.forEach(function (o) {
            var ow = norm(o.text).split(' ').filter(function (x) { return x.length > 1; });
            if (!ow.length) return;
            var hit = ow.filter(function (x) { return words.indexOf(x) >= 0; }).length;
            var score = hit / ow.length;
            if (norm(o.text) === t) score = 2;
            if (score > bestScore) { bestScore = score; best = o; }
        });
        if (best && bestScore >= 0.6) return { letter: best.letter, display: best.display };
        return null;
    }

    function listen() {
        if (!on) return;
        if (!Rec) { setPill('Read-aloud only'); return; }
        stopListening();
        rec = new Rec();
        rec.lang = 'en-IN';
        rec.interimResults = false;
        rec.maxAlternatives = 3;
        rec.continuous = false;
        var heard = false;
        rec.onresult = function (e) {
            heard = true;
            var alts = e.results[0];
            var action = null, said = alts[0].transcript;
            for (var i = 0; i < alts.length && !action; i++) action = interpret(alts[i].transcript);
            handle(action, said);
        };
        rec.onerror = function (e) {
            listening = false;
            if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
                setPill('Mic blocked — tap to answer');
                return;
            }
        };
        rec.onend = function () {
            listening = false;
            // Silence: listen again (the browser stops after a few quiet seconds).
            if (on && !heard && !synth.speaking) pendingTimer = setTimeout(listen, 300);
        };
        try { rec.start(); listening = true; setPill('Listening…'); } catch (e) { /* already started */ }
    }

    function stopListening() {
        clearTimeout(pendingTimer);
        if (rec) { try { rec.onend = null; rec.abort(); } catch (e) { /* ignore */ } }
        rec = null; listening = false;
    }

    function handle(action, said) {
        var a = api();
        if (!action) { speak('Sorry, I heard "' + said + '". Say A, B, C or D, or say repeat.', listen); return; }
        if (action.cmd === 'off') { setOn(false); return; }
        if (action.cmd === 'repeat') { readQuestion(); return; }
        if (action.cmd === 'next') { a.next(); return; }
        if (action.cmd === 'prev') { a.prev(); return; }
        if (action.cmd === 'skip') { if (!a.skip()) a.next(); return; }
        var s = a.state();
        if (s.locked) { speak('This one is already answered. Say next.', listen); return; }
        a.pick(action.letter);
    }

    /* ── Hooks from the page ───────────────────────────────── */
    function onQuestion() { if (on) { clearTimeout(pendingTimer); pendingTimer = setTimeout(readQuestion, 250); } }
    function onPicked(letter) {
        if (!on) return;
        var s = api().state();
        if (s.mode === 'EXAM') {
            var o = s.options.filter(function (x) { return x.letter === letter; })[0];
            speak('Got it, ' + (o ? o.display : letter) + '.', function () { pendingTimer = setTimeout(function () { api().next(); }, 400); });
        } else {
            stopListening(); setPill('Checking…');
        }
    }
    function onFeedback(info) {
        if (!on) return;
        var text = info.correct ? 'Correct!' : 'Not quite. The answer is ' + info.correctDisplay + ': ' + info.correctText + '.';
        if (info.explanation) text += ' ' + info.explanation;
        speak(text, function () { pendingTimer = setTimeout(function () { api().next(); }, 700); });
    }
    function onFinished() { if (on) { stopListening(); speak('That was the last question. Your results are on screen.'); } }

    /* ── UI ────────────────────────────────────────────────── */
    function setOn(v) {
        on = !!v;
        save(on);
        if (btn) { btn.classList.toggle('is-on', on); btn.setAttribute('aria-pressed', String(on)); }
        if (pill) pill.hidden = !on;
        if (pillReplaces) pillReplaces.hidden = on;
        if (!on) { stopListening(); speakingToken++; if (synth) synth.cancel(); return; }
        if (window.qplayVoiceCancelAutoAdvance) window.qplayVoiceCancelAutoAdvance();
        readQuestion();
    }

    function init(opts) {
        if (!synth || !api()) return;
        var right = document.querySelector((opts && opts.mount) || '.qplay-tb-right');
        if (!right) return;
        btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'qplay-tb-palette-btn qplay-voice-btn';
        btn.setAttribute('aria-pressed', 'false');
        btn.setAttribute('aria-label', 'Voice mode: read questions aloud and answer by voice');
        btn.innerHTML = '<i class="fa-solid fa-microphone" aria-hidden="true"></i><span class="qplay-tb-palette-label">Voice</span>';
        btn.addEventListener('click', function () { setOn(!on); });
        right.insertBefore(btn, right.firstChild);

        pill = document.createElement('div');
        pill.className = 'qplay-voice-pill';
        pill.hidden = true;
        pill.setAttribute('role', 'status');
        pill.setAttribute('aria-live', 'polite');
        pill.innerHTML = '<span class="qplay-voice-dot" aria-hidden="true"></span><span class="qplay-voice-text"></span>' +
            '<button type="button" class="qplay-voice-repeat" aria-label="Read the question again"><i class="fa-solid fa-rotate-right" aria-hidden="true"></i></button>' +
            '<button type="button" class="qplay-voice-off" aria-label="Turn voice mode off"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>';
        pillText = pill.querySelector('.qplay-voice-text');
        pill.querySelector('.qplay-voice-repeat').addEventListener('click', readQuestion);
        pill.querySelector('.qplay-voice-off').addEventListener('click', function () { setOn(false); });
        // Inside the Prev / Next bar when the page has one (in place of the "4 / 20" counter) —
        // floating over the page it covered the answer options.
        var inlineHost = opts && opts.pillInline ? document.querySelector(opts.pillInline) : null;
        if (inlineHost) {
            pill.classList.add('qplay-voice-pill--inline');
            pillReplaces = opts.pillReplaces ? document.querySelector(opts.pillReplaces) : null;
            if (pillReplaces) inlineHost.insertBefore(pill, pillReplaces); else if (inlineHost.children.length > 1) inlineHost.insertBefore(pill, inlineHost.lastElementChild); else inlineHost.appendChild(pill);
        } else {
            document.body.appendChild(pill);
        }

        // First time only: point at the (label-less on phones) mic button.
        var HINT = 'iq-quiz-voice-hint';
        var seenHint = true;
        try { seenHint = localStorage.getItem(HINT) === '1'; localStorage.setItem(HINT, '1'); } catch (e) { /* storage off */ }
        if (!seenHint) {
            var tip = document.createElement('div');
            tip.className = 'qplay-voice-tip';
            tip.setAttribute('role', 'note');
            tip.textContent = 'New: tap the mic to hear each question and answer out loud.';
            document.body.appendChild(tip);
            var r = btn.getBoundingClientRect();
            // Keep the tip on screen wherever the mic sits (right of the quiz top bar, left of the My
            // Courses header on phones), with its arrow under the mic.
            var vw = document.documentElement.clientWidth, w = tip.offsetWidth, mid = r.left + r.width / 2;
            var left = Math.min(Math.max(12, mid - w + 28), vw - w - 12);
            tip.style.top = (r.bottom + 10) + 'px';
            tip.style.left = left + 'px';
            tip.style.setProperty('--tip-arrow-x', Math.min(Math.max(10, mid - left - 6), w - 22) + 'px');
            var hide = function () { if (tip.parentNode) tip.parentNode.removeChild(tip); };
            setTimeout(hide, 7000);
            // It sits over the question text, so the first tap anywhere (e.g. picking an answer) closes it.
            document.addEventListener('pointerdown', hide, { once: true, capture: true });
            btn.addEventListener('click', hide);
            tip.addEventListener('click', hide);
        }

        // Voices load asynchronously in Chrome.
        if (synth.onvoiceschanged !== undefined) synth.onvoiceschanged = function () {};
        window.addEventListener('pagehide', function () { stopListening(); synth.cancel(); });
        document.addEventListener('visibilitychange', function () {
            if (!on) return;
            if (document.hidden) { stopListening(); speakingToken++; synth.cancel(); return; }
            // Back on the tab: pick up again. Voice mode used to stay silent here while the pill
            // still said "Listening…", until the learner turned it off and on.
            clearTimeout(pendingTimer);
            pendingTimer = setTimeout(readQuestion, 300);
        });
    }

    // Remembered choice is offered, not auto-started: speech needs a tap first in most browsers.
    function wasOn() { try { return localStorage.getItem(KEY) === '1'; } catch (e) { return false; } }

    window.IQQuizVoice = {
        init: init,
        isOn: function () { return on; },
        start: function () { setOn(true); },
        onQuestion: onQuestion,
        onPicked: onPicked,
        onFeedback: onFeedback,
        onFinished: onFinished,
        wasOn: wasOn,
        _interpret: interpret
    };
})();
