/* flashcard-boost.js — shared "learn it, don't just read it" helpers for the flashcard study pages
 * (flashcard-study.ftl; shared with the organisation course pages). Exposes window.FcBoost:
 *
 *   fmt(text)                  escaped HTML; `backtick` spans become <code>, newlines become <br>
 *   pref(key, fallback) / setPref(key, value)   try/catch-wrapped localStorage
 *   buildQuiz(cards, max)      MCQs made from the deck itself (other cards' answers are the wrong
 *                              options) — zero AI cost, works on every existing course
 *   quickCheck(root, opts)     renders the Test-yourself flow (intro → questions → score) into root
 *   voices.list() / voices.pick(name)   English speech voices, best neural/natural one first
 *   media(meta, handlers)      lock-screen / headset controls via the Media Session API
 *
 * Pure browser JS (ES5-safe), no dependencies, no network calls of its own.
 */
(function () {
    'use strict';

    function escapeHtml(s) {
        return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (ch) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
        });
    }

    /* AI-written cards wrap code in backticks (see AiContentPrompt) — show those as code chips
       rather than literal ` marks. Everything is escaped first, so this can never inject markup. */
    function fmt(text) {
        var html = escapeHtml(text);
        html = html.replace(/`([^`\n]{1,200})`/g, '<code class="fc-code">$1</code>');
        return html.replace(/\r?\n/g, '<br>');
    }

    /* Plain text for speech: drop the backticks so the voice doesn't say "backtick". */
    function speakable(text) {
        return String(text || '').replace(/`/g, '');
    }

    function pref(key, fallback) {
        try { var v = localStorage.getItem(key); return v === null ? fallback : v; } catch (e) { return fallback; }
    }
    function setPref(key, value) {
        try { localStorage.setItem(key, String(value)); } catch (e) { /* storage off — session-only */ }
    }

    function shuffle(arr) {
        var a = arr.slice();
        for (var i = a.length - 1; i > 0; i--) {
            var j = Math.floor(Math.random() * (i + 1));
            var t = a[i]; a[i] = a[j]; a[j] = t;
        }
        return a;
    }

    function norm(s) { return String(s || '').toLowerCase().replace(/\s+/g, ' ').trim(); }

    /* One question per card (up to max). Wrong options are other cards' answers from the same
       topic, preferring ones of similar length so the right answer doesn't stand out just by being
       the longest. Needs at least 4 distinct answers to make a fair 4-option question. */
    function buildQuiz(cards, max) {
        var pool = [];
        var seen = {};
        (cards || []).forEach(function (c) {
            if (!c || !c.front || !c.back) return;
            var k = norm(c.back);
            if (seen[k]) return;
            seen[k] = true;
            pool.push(c);
        });
        if (pool.length < 4) return [];
        var picked = shuffle(pool).slice(0, Math.max(1, max || 5));
        return picked.map(function (c) {
            var len = c.back.length;
            var others = pool.filter(function (o) { return o !== c; });
            others.sort(function (a, b) { return Math.abs(a.back.length - len) - Math.abs(b.back.length - len); });
            var wrong = shuffle(others.slice(0, 6)).slice(0, 3);
            var options = shuffle([{ text: c.back, correct: true }].concat(wrong.map(function (w) {
                return { text: w.back, correct: false };
            })));
            return { card: c, options: options };
        });
    }

    function el(tag, cls, html) {
        var e = document.createElement(tag);
        if (cls) e.className = cls;
        if (html !== undefined) e.innerHTML = html;
        return e;
    }

    var reduceMotion = false;
    try { reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { /* old browser */ }

    function confetti(host) {
        if (reduceMotion || !host) return;
        var layer = el('div', 'fcq-confetti');
        layer.setAttribute('aria-hidden', 'true');
        var colors = ['#ff6a00', '#ff8c3a', '#7c3aed', '#22c55e', '#facc15', '#ec4899'];
        for (var i = 0; i < 36; i++) {
            var p = el('span');
            p.style.left = (Math.random() * 100) + '%';
            p.style.background = colors[i % colors.length];
            p.style.animationDelay = (Math.random() * 0.35) + 's';
            p.style.animationDuration = (1.1 + Math.random() * 0.9) + 's';
            p.style.transform = 'rotate(' + Math.round(Math.random() * 360) + 'deg)';
            layer.appendChild(p);
        }
        host.appendChild(layer);
        setTimeout(function () { if (layer.parentNode) layer.parentNode.removeChild(layer); }, 2600);
    }

    /* Test-yourself flow.
       opts: { cards, max, heading, intro, startLabel, skipLabel, onSkip, continueLabel, onContinue,
               onRate(card, correct), onFinish(score, total) }
       Returns { destroy() }. Keyboard: 1-4 / A-D choose, Enter = next. */
    function quickCheck(root, opts) {
        opts = opts || {};
        var questions = buildQuiz(opts.cards, opts.max || 5);
        var qi = 0, score = 0, streak = 0, best = 0, answered = false, missed = [];
        var alive = true;

        function clear() { root.innerHTML = ''; }

        function actionsRow(buttons) {
            var row = el('div', 'fcq-actions');
            buttons.forEach(function (b) {
                if (!b) return;
                var btn = el('button', 'fcq-btn ' + (b.primary ? 'fcq-btn--primary' : 'fcq-btn--ghost'), b.html);
                btn.type = 'button';
                if (b.id) btn.id = b.id;
                btn.addEventListener('click', b.onClick);
                row.appendChild(btn);
            });
            return row;
        }

        function showIntro() {
            clear();
            var box = el('div', 'fcq-card fcq-intro');
            if (!questions.length) {
                box.innerHTML = '<div class="fcq-intro-icon" aria-hidden="true">🧩</div>' +
                    '<h2 class="fcq-title">Not enough cards to test yet</h2>' +
                    '<p class="fcq-sub">Test mode needs at least 4 cards with different answers in this topic.</p>';
                box.appendChild(actionsRow([opts.onContinue && {
                    primary: true, html: escapeHtml(opts.continueLabel || 'Continue'), onClick: opts.onContinue
                }]));
                root.appendChild(box);
                return;
            }
            box.innerHTML = '<div class="fcq-intro-icon" aria-hidden="true">⚡</div>' +
                '<h2 class="fcq-title">' + escapeHtml(opts.heading || 'Test yourself') + '</h2>' +
                '<p class="fcq-sub">' + escapeHtml(opts.intro ||
                    (questions.length + ' quick questions from this topic.')) + '</p>' +
                '<div class="fcq-intro-chips"><span><i class="fa-solid fa-list-check" aria-hidden="true"></i>' +
                questions.length + ' questions</span><span><i class="fa-regular fa-clock" aria-hidden="true"></i>~' +
                Math.max(1, Math.round(questions.length * 0.25)) + ' min</span><span><i class="fa-solid fa-brain" aria-hidden="true"></i>Builds memory</span></div>';
            box.appendChild(actionsRow([
                { primary: true, id: 'fcq-start', html: '<i class="fa-solid fa-bolt" aria-hidden="true"></i> ' + escapeHtml(opts.startLabel || 'Start'), onClick: function () { qi = 0; showQuestion(); } },
                opts.onSkip && { html: escapeHtml(opts.skipLabel || 'Skip'), onClick: opts.onSkip }
            ]));
            root.appendChild(box);
            var start = document.getElementById('fcq-start');
            if (start) try { start.focus({ preventScroll: true }); } catch (e) { /* old browser */ }
        }

        function progressBar() {
            var bar = el('div', 'fcq-progress');
            for (var i = 0; i < questions.length; i++) {
                var cls = i < qi ? (questions[i].wasCorrect ? ' is-right' : ' is-wrong') : (i === qi ? ' is-current' : '');
                bar.appendChild(el('span', 'fcq-progress-seg' + cls));
            }
            return bar;
        }

        var shownAt = 0;
        function showQuestion() {
            clear();
            answered = false;
            shownAt = Date.now();
            var q = questions[qi];
            var box = el('div', 'fcq-card fcq-question');
            var head = el('div', 'fcq-head');
            head.innerHTML = '<span class="fcq-count">Question ' + (qi + 1) + ' of ' + questions.length + '</span>' +
                '<span class="fcq-streak' + (streak >= 2 ? ' is-on' : '') + '" aria-live="polite">' +
                (streak >= 2 ? '🔥 ' + streak + ' in a row' : '') + '</span>';
            box.appendChild(head);
            box.appendChild(progressBar());
            box.appendChild(el('div', 'fcq-q', fmt(q.card.front)));
            if (q.card.hint) {
                var hintBtn = el('button', 'fcq-hint-btn', '<i class="fa-regular fa-lightbulb" aria-hidden="true"></i> Hint');
                hintBtn.type = 'button';
                hintBtn.addEventListener('click', function () {
                    hintBtn.outerHTML = '<div class="fcq-hint"><i class="fa-regular fa-lightbulb" aria-hidden="true"></i> ' + fmt(q.card.hint) + '</div>';
                });
                box.appendChild(hintBtn);
            }
            var list = el('div', 'fcq-options');
            list.setAttribute('role', 'group');
            list.setAttribute('aria-label', 'Answer options');
            q.options.forEach(function (o, i) {
                var b = el('button', 'fcq-opt', '<span class="fcq-opt-key">' + 'ABCD'.charAt(i) + '</span><span class="fcq-opt-text">' + fmt(o.text) + '</span>');
                b.type = 'button';
                b.addEventListener('click', function () { choose(i); });
                list.appendChild(b);
            });
            box.appendChild(list);
            box.appendChild(el('div', 'fcq-feedback'));
            root.appendChild(box);
        }

        function choose(i, fromKey) {
            if (answered || !alive) return;
            // A double-click on Next: its second click landed on an option of the question that just
            // appeared under the pointer and answered it unseen. Taps that fast are ignored.
            if (!fromKey && Date.now() - shownAt < 350) return;
            answered = true;
            var q = questions[qi];
            var right = q.options[i].correct;
            q.wasCorrect = right;
            if (right) { score++; streak++; best = Math.max(best, streak); } else { streak = 0; missed.push(q.card); }
            if (opts.onRate) { try { opts.onRate(q.card, right); } catch (e) { /* rating is best-effort */ } }

            var btns = root.querySelectorAll('.fcq-opt');
            for (var k = 0; k < btns.length; k++) {
                btns[k].disabled = true;
                if (q.options[k].correct) btns[k].classList.add('is-correct');
                else if (k === i) btns[k].classList.add('is-wrong');
                else btns[k].classList.add('is-dim');
            }
            var streakEl = root.querySelector('.fcq-streak');
            if (streakEl) {
                streakEl.textContent = streak >= 2 ? '🔥 ' + streak + ' in a row' : '';
                streakEl.classList.toggle('is-on', streak >= 2);
            }
            var fb = root.querySelector('.fcq-feedback');
            var praise = ['Nice!', 'Correct!', 'Spot on!', 'You got it!', 'Sharp!'];
            var html = right
                ? '<div class="fcq-verdict is-right"><i class="fa-solid fa-circle-check" aria-hidden="true"></i> ' + praise[Math.floor(Math.random() * praise.length)] + '</div>'
                : '<div class="fcq-verdict is-wrong"><i class="fa-solid fa-circle-xmark" aria-hidden="true"></i> Not quite.</div>';
            if (q.card.example) {
                html += '<div class="fcq-example"><span>Example</span>' + fmt(q.card.example) + '</div>';
            }
            fb.innerHTML = html;
            fb.setAttribute('role', 'status');
            var last = qi === questions.length - 1;
            var next = el('button', 'fcq-btn fcq-btn--primary fcq-next', last
                ? 'See my score <i class="fa-solid fa-flag-checkered" aria-hidden="true"></i>'
                : 'Next <i class="fa-solid fa-arrow-right" aria-hidden="true"></i>');
            next.type = 'button';
            next.addEventListener('click', advance);
            fb.appendChild(next);
            try { next.focus({ preventScroll: true }); } catch (e) { /* old browser */ }
            if (!right && navigator.vibrate) { try { navigator.vibrate(40); } catch (e) { /* unsupported */ } }
        }

        function advance() {
            if (!answered) return;
            if (qi < questions.length - 1) { qi++; showQuestion(); } else { showResult(); }
        }

        function showResult() {
            clear();
            var total = questions.length;
            var pct = Math.round(score / total * 100);
            var tier = pct === 100 ? ['🏆', 'Perfect score!', 'You really know this topic.']
                : pct >= 80 ? ['🎉', 'Great job!', 'Almost all of it stuck. Review the misses below.']
                : pct >= 50 ? ['💪', 'Getting there', 'A quick re-read of the misses will lock them in.']
                : ['📚', 'Keep going', 'Read through the cards once more, then try again — it gets easier fast.'];
            var box = el('div', 'fcq-card fcq-result');
            var deg = Math.round(pct * 3.6);
            box.innerHTML =
                '<div class="fcq-ring" style="--fcq-deg:' + deg + 'deg" role="img" aria-label="Score ' + score + ' of ' + total + '">' +
                    '<div class="fcq-ring-inner"><strong>' + score + '/' + total + '</strong><span>' + pct + '%</span></div></div>' +
                '<h2 class="fcq-title">' + tier[0] + ' ' + tier[1] + '</h2>' +
                '<p class="fcq-sub">' + tier[2] + (best >= 3 ? ' Best streak: 🔥 ' + best + '.' : '') + '</p>';
            if (missed.length) {
                var ml = el('div', 'fcq-missed');
                ml.appendChild(el('div', 'fcq-missed-title', 'Review these (' + missed.length + ')'));
                missed.forEach(function (c) {
                    var item = el('div', 'fcq-missed-item');
                    item.innerHTML = '<div class="fcq-missed-q">' + fmt(c.front) + '</div><div class="fcq-missed-a">' + fmt(c.back) + '</div>';
                    ml.appendChild(item);
                });
                box.appendChild(ml);
            }
            box.appendChild(actionsRow([
                opts.onContinue && { primary: true, html: escapeHtml(opts.continueLabel || 'Continue') + ' <i class="fa-solid fa-arrow-right" aria-hidden="true"></i>', onClick: opts.onContinue },
                { html: '<i class="fa-solid fa-rotate-right" aria-hidden="true"></i> Try again', onClick: function () {
                    questions = buildQuiz(opts.cards, opts.max || 5);
                    qi = 0; score = 0; streak = 0; best = 0; missed = [];
                    showQuestion();
                } }
            ]));
            root.appendChild(box);
            if (pct >= 80) confetti(box);
            if (opts.onFinish) { try { opts.onFinish(score, total); } catch (e) { /* best-effort */ } }
        }

        function onKey(e) {
            if (!alive || !root.offsetParent) return;
            var t = e.target;
            if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
            // Ctrl/Cmd+C (copy) and Ctrl/Cmd+A (select all) must not answer C / A.
            if (e.ctrlKey || e.metaKey || e.altKey) return;
            var map = { '1': 0, '2': 1, '3': 2, '4': 3, 'a': 0, 'b': 1, 'c': 2, 'd': 3 };
            var k = String(e.key || '').toLowerCase();
            if (root.querySelector('.fcq-question') && map.hasOwnProperty(k) && !answered) {
                e.preventDefault(); e.stopPropagation(); choose(map[k], true);
            } else if (k === 'enter' && answered && root.querySelector('.fcq-question')) {
                e.preventDefault(); e.stopPropagation(); advance();
            }
        }
        // Capture phase so the study page's own arrow/Space handler doesn't also fire.
        document.addEventListener('keydown', onKey, true);

        showIntro();
        return {
            destroy: function () { alive = false; document.removeEventListener('keydown', onKey, true); clear(); },
            size: questions.length
        };
    }

    /* ── Voices ── Browsers load voices asynchronously; list() is empty until 'voiceschanged'. */
    var voices = {
        list: function () {
            if (!('speechSynthesis' in window)) return [];
            var all = window.speechSynthesis.getVoices() || [];
            var en = all.filter(function (v) { return /^en([-_]|$)/i.test(v.lang || ''); });
            function score(v) {
                var n = (v.name || '') + ' ' + (v.voiceURI || '');
                var s = 0;
                if (/natural|neural|online|premium|enhanced/i.test(n)) s += 10;
                if (/google/i.test(n)) s += 6;
                if (/en[-_]IN/i.test(v.lang)) s += 4;
                if (/en[-_](GB|US)/i.test(v.lang)) s += 2;
                if (v.localService === false) s += 1;
                return s;
            }
            return en.sort(function (a, b) { return score(b) - score(a); });
        },
        pick: function (name) {
            var list = voices.list();
            if (!list.length) return null;
            if (name) {
                for (var i = 0; i < list.length; i++) if (list[i].name === name) return list[i];
            }
            return list[0];
        },
        onReady: function (cb) {
            if (!('speechSynthesis' in window)) return;
            if (voices.list().length) cb();
            try { window.speechSynthesis.addEventListener('voiceschanged', cb); } catch (e) {
                window.speechSynthesis.onvoiceschanged = cb;
            }
        }
    };

    /* Lock-screen / Bluetooth-headset play, pause, next, previous while Listen mode runs. */
    var mediaHandlersSet = false;
    function media(meta, handlers) {
        if (!('mediaSession' in navigator)) return;
        try {
            if (meta && typeof window.MediaMetadata === 'function') {
                navigator.mediaSession.metadata = new window.MediaMetadata({
                    title: meta.title || 'Flashcards', artist: meta.artist || 'IntQues', album: meta.album || ''
                });
            }
            if (handlers && !mediaHandlersSet) {
                mediaHandlersSet = true;
                ['play', 'pause', 'nexttrack', 'previoustrack'].forEach(function (a) {
                    if (handlers[a]) { try { navigator.mediaSession.setActionHandler(a, handlers[a]); } catch (e) { /* unsupported action */ } }
                });
            }
            if (meta && meta.state) navigator.mediaSession.playbackState = meta.state;
        } catch (e) { /* Media Session is a nice-to-have */ }
    }

    window.FcBoost = {
        fmt: fmt, speakable: speakable, escapeHtml: escapeHtml,
        pref: pref, setPref: setPref,
        buildQuiz: buildQuiz, quickCheck: quickCheck,
        voices: voices, media: media
    };
})();
