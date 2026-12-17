/* Taking a contest: the server starts the clock and sends the questions (no answer key); answers
   autosave as you go; time-up or repeated leaving submits automatically. */
(function () {
    'use strict';
    var cfg = window.CT_PLAY;
    if (!cfg) return;
    var base = '/api/contests/' + encodeURIComponent(cfg.id);
    var MAX_VIOLATIONS = cfg.maxViolations || 5; // admin-set on /admin/limits
    var LETTERS = ['A', 'B', 'C', 'D'];

    var $ = function (id) { return document.getElementById(id); };
    var gate = $('ctGate'), exam = $('ctExam'), done = $('ctDone');
    var startBtn = $('ctStartBtn'), gateMsg = $('ctGateMsg');

    var session = null, idx = 0, answers = {}, deadline = 0, finished = false, dirty = false, guard = null, timer = null, saveTimer = null;

    function post(url, body) {
        return fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) })
            .then(function (r) {
                return r.json().catch(function () { return {}; }).then(function (d) {
                    if (!r.ok) { var e = new Error(d.error || 'Something went wrong.'); e.status = r.status; throw e; }
                    return d;
                });
            });
    }

    function enterFullscreen() {
        var el = document.documentElement;
        try { (el.requestFullscreen || el.webkitRequestFullscreen || function () {}).call(el); } catch (e) { /* best effort */ }
    }

    startBtn.addEventListener('click', function () {
        startBtn.disabled = true;
        gateMsg.textContent = 'Starting…';
        enterFullscreen();
        post(base + '/start').then(begin).catch(function (err) {
            startBtn.disabled = false;
            gateMsg.textContent = err.message;
            if (err.status === 401) location.href = '/login?next=' + encodeURIComponent('/contests/' + cfg.id);
        });
    });

    function begin(s) {
        session = s;
        answers = Object.assign({}, s.answers || {});
        deadline = Date.now() + s.remainingSeconds * 1000;
        gate.hidden = true;
        exam.hidden = false;
        buildDots();
        render();
        tickTimer();
        timer = setInterval(tickTimer, 500);
        setInterval(function () { if (dirty) save(); }, 15000);
        window.addEventListener('beforeunload', warnLeave);
        if (window.ExamIntegrity) {
            guard = new window.ExamIntegrity({
                maxViolations: MAX_VIOLATIONS,
                attemptId: s.entryId,
                reportUrl: base + '/violation',
                onWarning: function (type, message, count, max, all) {
                    var m = (all && all.length ? all.join(' ') : message) + ' (' + count + '/' + max + '). Repeated leaving submits your contest automatically.';
                    if (window.IqToast) window.IqToast.show(m, 'error', { duration: 7000 }); else alert(m);
                },
                onTerminate: function () { submit(true, 'violations'); }
            });
            guard.start();
        }
    }

    function warnLeave(e) {
        if (finished) return;
        if (dirty) save();
        e.preventDefault();
        e.returnValue = '';
    }

    function buildDots() {
        var wrap = $('ctDots');
        wrap.innerHTML = '';
        session.questions.forEach(function (q, i) {
            var b = document.createElement('button');
            b.type = 'button';
            b.className = 'ct-dot';
            b.textContent = String(i + 1);
            b.setAttribute('aria-label', 'Question ' + (i + 1));
            b.addEventListener('click', function () { idx = i; render(); });
            wrap.appendChild(b);
        });
    }

    function render() {
        var qs = session.questions, q = qs[idx], total = qs.length;
        var answered = Object.keys(answers).filter(function (k) { return qs.some(function (x) { return x.id === k; }); }).length;
        $('ctCounter').textContent = 'Question ' + (idx + 1) + ' of ' + total;
        $('ctQNum').textContent = (q.topic ? q.topic + ' · ' : '') + answered + ' of ' + total + ' answered';
        $('ctQText').textContent = q.question;
        $('ctProgress').style.width = Math.round(answered / total * 100) + '%';
        var opts = $('ctOpts');
        opts.innerHTML = '';
        q.options.forEach(function (o, pos) {
            var b = document.createElement('button');
            b.type = 'button';
            b.className = 'ct-opt' + (answers[q.id] === o.key ? ' is-picked' : '');
            b.setAttribute('role', 'radio');
            b.setAttribute('aria-checked', answers[q.id] === o.key ? 'true' : 'false');
            var k = document.createElement('span');
            k.className = 'ct-opt-key';
            k.textContent = LETTERS[pos];
            var t = document.createElement('span');
            t.textContent = o.text;
            b.appendChild(k);
            b.appendChild(t);
            b.addEventListener('click', function () { pick(q.id, o.key); });
            opts.appendChild(b);
        });
        $('ctPrev').disabled = idx === 0;
        $('ctNext').innerHTML = idx === total - 1
            ? 'Submit <i class="fa-solid fa-flag-checkered" aria-hidden="true"></i>'
            : 'Next <i class="fa-solid fa-chevron-right" aria-hidden="true"></i>';
        Array.prototype.forEach.call($('ctDots').children, function (d, i) {
            d.classList.toggle('is-done', !!answers[qs[i].id]);
            d.classList.toggle('is-current', i === idx);
        });
    }

    function pick(qid, key) {
        if (finished) return;
        answers[qid] = key;
        dirty = true;
        render();
        clearTimeout(saveTimer);
        saveTimer = setTimeout(save, 800);
    }

    var saving = false;
    function save() {
        if (saving || finished || !dirty) return;
        saving = true;
        dirty = false;
        $('ctSave').textContent = 'Saving…';
        post(base + '/autosave', { answers: answers })
            .then(function () { $('ctSave').textContent = 'All answers saved'; })
            .catch(function (err) {
                dirty = true;
                $('ctSave').textContent = err.status === 409 ? err.message : 'Not saved yet — check your connection. We\'ll keep trying.';
            })
            .then(function () { saving = false; });
    }

    function tickTimer() {
        var left = Math.max(0, deadline - Date.now());
        var s = Math.ceil(left / 1000);
        var el = $('ctTimer');
        el.textContent = Math.floor(s / 60) + ':' + ('0' + (s % 60)).slice(-2);
        el.classList.toggle('is-low', s <= 60);
        if (left <= 0) submit(true, 'time');
    }

    $('ctPrev').addEventListener('click', function () { if (idx > 0) { idx--; render(); } });
    $('ctNext').addEventListener('click', function () {
        if (idx < session.questions.length - 1) { idx++; render(); } else confirmSubmit();
    });
    $('ctSubmitTop').addEventListener('click', confirmSubmit);

    function confirmSubmit() {
        var qs = session.questions, total = qs.length;
        // Count only this paper's questions: saved answers can carry ids that aren't on it.
        var left = total - qs.filter(function (q) { return !!answers[q.id]; }).length;
        var body = (left > 0 ? left + ' question' + (left === 1 ? ' is' : 's are') + ' unanswered. ' : '') + 'You can\u2019t change your answers afterwards.';
        if (!window.IntQuesConfirm) { if (confirm('Submit your answers? ' + body)) submit(false, null); return; }
        IntQuesConfirm.show({ title: 'Submit your answers?', body: body, confirmText: 'Submit', cancelText: 'Keep going' })
            .then(function (ok) { if (ok) submit(false, null); });
    }

    var submitTries = 0;
    function submit(auto, reason) {
        if (finished) return;
        finished = true;
        clearInterval(timer);
        if (guard) guard.stop();
        $('ctNext').disabled = true;
        $('ctSubmitTop').disabled = true;
        $('ctSave').textContent = 'Submitting…';
        post(base + '/submit', { answers: answers }).then(function () {
            window.removeEventListener('beforeunload', warnLeave);
            try { if (document.fullscreenElement) document.exitFullscreen(); } catch (e) { /* ignore */ }
            exam.hidden = true;
            done.hidden = false;
            if (reason === 'time') $('ctDoneTitle').textContent = "Time's up — submitted!";
            if (reason === 'violations') $('ctDoneTitle').textContent = 'Submitted after repeated leaving';
        }).catch(function (err) {
            if (err.status === 409 && /already/i.test(err.message)) {
                // Already in (a retry after a lost reply): leaving still asked "changes you made may not be
                // saved?" and the page stayed in fullscreen.
                window.removeEventListener('beforeunload', warnLeave);
                try { if (document.fullscreenElement) document.exitFullscreen(); } catch (e) { /* ignore */ }
                exam.hidden = true;
                done.hidden = false;
                return;
            }
            if (auto && submitTries < 4) {
                submitTries++;
                finished = false;
                setTimeout(function () { submit(true, reason); }, 3000);
                return;
            }
            finished = false;
            $('ctNext').disabled = false;
            $('ctSubmitTop').disabled = false;
            $('ctSave').textContent = err.message + ' Your answers are saved — try Submit again.';
            // The contest is still running: restart the clock (so time-up still submits) and the
            // leave-the-page guard, both stopped when this submit began. Not once time is already
            // up, or the ticker would re-post every half second.
            if (deadline > Date.now()) {
                clearInterval(timer);
                timer = setInterval(tickTimer, 500);
                if (guard) guard.start();
            }
        });
    }
})();
