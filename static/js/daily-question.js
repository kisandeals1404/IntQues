/* Question of the day card (templates/sections/daily-question.ftl): tap an option, the server
 * records it (signed-in) or just checks it (signed-out) and returns the answer + explanation.
 * The answer key is never in the page before that. All text is set with textContent. */
(function () {
    'use strict';
    var card = document.querySelector('[data-dq]');
    if (!card || card.dataset.dqReady) return;
    card.dataset.dqReady = '1';

    var opts = Array.prototype.slice.call(card.querySelectorAll('[data-dq-opt]'));
    var result = card.querySelector('[data-dq-result]');
    var verdict = card.querySelector('[data-dq-verdict]');
    var expl = card.querySelector('[data-dq-expl]');
    var errorEl = card.querySelector('[data-dq-error]');
    var streakEl = card.querySelector('[data-dq-streak]');
    var busy = false;

    function showError(message) {
        if (!errorEl) return;
        errorEl.textContent = message || '';
        errorEl.hidden = !message;
    }

    function send(method, url, payload) {
        return fetch(url, {
            method: method,
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
            body: JSON.stringify(payload)
        }).catch(function () {
            // Offline / dropped connection: the browser's own text ("Failed to fetch") meant nothing.
            throw new Error('You seem to be offline. Check your connection and try again.');
        }).then(function (res) {
            return res.json().catch(function () { return {}; }).then(function (data) {
                if (!res.ok) {
                    var err = new Error(data.error || 'Something went wrong. Please try again.');
                    err.data = data;
                    throw err;
                }
                return data;
            });
        });
    }

    function reveal(q) {
        opts.forEach(function (btn) {
            var key = btn.getAttribute('data-dq-opt');
            var mark = btn.querySelector('.dq-mark');
            btn.disabled = true;
            btn.classList.remove('is-pending');
            if (key === q.correctAnswer) {
                btn.classList.add('is-correct');
                if (mark) mark.innerHTML = '<i class="fa-solid fa-check"></i>';
            } else if (key === q.selectedAnswer) {
                btn.classList.add('is-wrong');
                if (mark) mark.innerHTML = '<i class="fa-solid fa-xmark"></i>';
            }
        });
        if (verdict) {
            verdict.textContent = (q.correct ? 'Correct' : 'Not quite') + (q.pointsEarned > 0 ? ' · +' + q.pointsEarned + ' points' : '');
            verdict.classList.toggle('dq-verdict--wrong', !q.correct);
        }
        if (expl) {
            expl.textContent = q.explanation || '';
            expl.hidden = !q.explanation;
        }
        if (streakEl && q.streak > 0) {
            var n = streakEl.querySelector('[data-dq-streak-n]');
            if (n) n.textContent = q.streak;
            streakEl.hidden = false;
        }
        card.classList.add('is-answered');
        if (q.correct) card.classList.add('dq-pop');
        if (result) result.hidden = false;
    }

    function onPick(btn) {
        if (busy || btn.disabled) return;
        busy = true;
        showError('');
        btn.classList.add('is-pending');
        opts.forEach(function (b) { b.disabled = true; });
        send('POST', '/api/daily-question/answer', { questionId: card.getAttribute('data-question-id'), selectedAnswer: btn.getAttribute('data-dq-opt') })
            .then(function (data) {
                if (!data.question || !data.question.answered) throw new Error('There is no question today. Check back tomorrow.');
                reveal(data.question);
            })
            .catch(function (err) {
                // The card was for an earlier day (tab left open overnight): show today's question instead.
                if (err.data && err.data.stale && err.data.question) {
                    swapQuestion(err.data.question);
                } else {
                    btn.classList.remove('is-pending');
                    opts.forEach(function (b) { b.disabled = false; });
                }
                showError(err.message);
            })
            .then(function () { busy = false; });
    }

    function bind(btn) {
        btn.addEventListener('click', function () { onPick(btn); });
    }

    /** Redraws the card for a different question (text only, nothing from the server is treated as markup). */
    function swapQuestion(q) {
        var box = card.querySelector('[data-dq-opts]');
        var meta = card.querySelector('[data-dq-meta]');
        var title = card.querySelector('[data-dq-question]');
        if (!box || !title) { location.reload(); return; }
        card.setAttribute('data-question-id', q.questionId);
        card.classList.remove('is-answered', 'dq-pop');
        if (meta) meta.textContent = [q.courseName, q.topic, q.difficulty].filter(Boolean).join(' \u00b7 ');
        title.textContent = q.question;
        box.textContent = '';
        opts = (q.options || []).map(function (o) {
            var btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'dq-opt';
            btn.setAttribute('data-dq-opt', o.key);
            [['dq-key', o.key], ['dq-text', o.text], ['dq-mark', '']].forEach(function (part) {
                var span = document.createElement('span');
                span.className = part[0];
                span.textContent = part[1];
                if (part[0] !== 'dq-text') span.setAttribute('aria-hidden', 'true');
                btn.appendChild(span);
            });
            box.appendChild(btn);
            bind(btn);
            return btn;
        });
        if (result) result.hidden = true;
        var more = card.querySelector('[data-dq-more]');
        if (more && q.practiceUrl) {
            more.setAttribute('href', q.practiceUrl);
            more.textContent = 'Practice more' + (q.courseName ? ' ' + q.courseName : '') + ' \u2192';
        }
        if (q.answered) reveal(q);
    }

    opts.forEach(bind);

    // Reminder settings (signed-in only).
    var toggle = card.querySelector('[data-dq-settings-toggle]');
    var panel = card.querySelector('[data-dq-settings]');
    if (toggle && panel) {
        toggle.addEventListener('click', function () {
            panel.hidden = !panel.hidden;
            toggle.setAttribute('aria-expanded', String(!panel.hidden));
        });
        var remind = panel.querySelector('[data-dq-remind]');
        var email = panel.querySelector('[data-dq-email]');
        [remind, email].forEach(function (box) {
            if (!box) return;
            box.addEventListener('change', function () {
                var payload = box === remind ? { remindersOn: box.checked } : { emailOn: box.checked };
                showError('');
                send('PUT', '/api/daily-question/settings', payload).catch(function (err) {
                    box.checked = !box.checked;
                    showError(err.message);
                });
            });
        });
    }

    // Arriving from the reminder (/daily-question → /#daily-question): bring the card into view.
    if (location.hash === '#daily-question') {
        setTimeout(function () { card.scrollIntoView({ block: 'center' }); }, 60);
    }
})();
