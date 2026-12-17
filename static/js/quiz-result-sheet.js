/* Practice answer popup: after each answer a sheet slides up from the bottom with a lively headline
 * ("Nailed it!", "On fire! 3 in a row", "So close!"), the learner's answer and the right one, the
 * explanation, and a Continue button that fills up as a countdown and then moves on by itself.
 * Tapping the sheet pauses the countdown; "Review" closes it to look at the question again.
 * Used by quiz-play.ftl and my-course-quiz-play.ftl. Styles: ux-overrides.css (.qrs-*).
 * Everything from the server is set with textContent. Usage: IQResultSheet.show({...}). */
(function () {
    'use strict';
    var reduced = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    var CORRECT = ['Nailed it!', 'Spot on!', 'Brilliant!', 'You got it!', 'Well done!', 'Sharp!'];
    var WRONG = ['So close!', 'Not quite!', 'Almost there!', 'Good try!', 'Oops, not this one'];
    var WRONG_SUB = ['Now you know it. It will stick next time.', 'Every miss makes the next one easier.', 'Read the why below, then keep going.'];
    var CORRECT_SUB = ['Keep the run going.', 'Next one is waiting.', 'On to the next.'];
    var MS_CORRECT = 2600, MS_WRONG = 7000;

    /** Countdown length: longer explanations get more reading time (same rule as the app's ResultSheet).
     *  Wrong: 7 s, growing about 1 s per 16 characters, up to 15 s. Right: 2.6 s, gently, up to 8 s. */
    function countdownMs(correct, explanation) {
        var len = (explanation || '').length;
        return correct
            ? Math.min(8000, Math.max(MS_CORRECT, 1500 + len * 25))
            : Math.min(15000, Math.max(MS_WRONG, 3000 + len * 60));
    }

    /** Headline for an answer: streak milestones first, otherwise a varied cheer or a gentle miss. */
    function headline(correct, run, seed) {
        if (correct) {
            if (run >= 10) return 'Legendary! 🏆 ' + run + ' in a row';
            if (run >= 5) return 'Unstoppable! ⚡ ' + run + ' in a row';
            if (run >= 3) return 'On fire! 🔥 ' + run + ' in a row';
            if (run === 2) return 'Double! 2 in a row';
            return CORRECT[seed % CORRECT.length];
        }
        return WRONG[seed % WRONG.length];
    }

    var xpBox, xpGain, xpCombo, xpNote, lvlLabel, lvlBar, lvlNext, goalBox, goalText, goalBar;
    var root, backdrop, icon, title, sub, rowYours, rowRight, explWrap, expl, btnNext, btnNextLabel, fill, paused, btnStay;
    var timer = null, opts = null, open = false;

    function el(tag, cls, parent) { var e = document.createElement(tag); if (cls) e.className = cls; if (parent) parent.appendChild(e); return e; }

    function row(cls, label) {
        var r = el('div', 'qrs-row ' + cls);
        var key = el('span', 'qrs-key', r); key.setAttribute('aria-hidden', 'true');
        var body = el('div', 'qrs-row-body', r);
        el('span', 'qrs-row-label', body).textContent = label;
        el('span', 'qrs-row-val', body);
        var mark = el('i', 'qrs-row-mark fa-solid ' + (cls === 'qrs-row--right' ? 'fa-check' : 'fa-xmark'), r);
        mark.setAttribute('aria-hidden', 'true');
        return r;
    }

    function build() {
        if (root) return;
        backdrop = el('div', 'qrs-backdrop', document.body);
        backdrop.hidden = true;
        root = el('section', 'qrs', document.body);
        root.hidden = true;
        root.setAttribute('role', 'dialog');
        root.setAttribute('aria-modal', 'false');
        root.setAttribute('aria-labelledby', 'qrs-title');
        var head = el('div', 'qrs-head', root);
        icon = el('span', 'qrs-icon', head); icon.setAttribute('aria-hidden', 'true');
        var words = el('div', 'qrs-words', head);
        title = el('h2', 'qrs-title', words); title.id = 'qrs-title';
        sub = el('p', 'qrs-sub', words);
        // XP for this answer and the level bar (filled from what the server returned).
        xpBox = el('div', 'qrs-xp', root);
        var gainRow = el('div', 'qrs-xp-row', xpBox);
        xpGain = el('span', 'qrs-xp-gain', gainRow);
        xpCombo = el('span', 'qrs-xp-combo', gainRow);
        xpNote = el('span', 'qrs-xp-note', gainRow);
        var lvl = el('div', 'qrs-level', xpBox);
        lvlLabel = el('span', 'qrs-level-label', lvl);
        var track = el('div', 'qrs-level-bar', lvl);
        track.setAttribute('role', 'progressbar');
        lvlBar = el('span', '', track);
        lvlNext = el('span', 'qrs-level-next', lvl);
        // Today's goal: XP earned today against the daily goal.
        goalBox = el('div', 'qrs-goal', xpBox);
        var goalHead = el('div', 'qrs-goal-head', goalBox);
        el('span', 'qrs-goal-label', goalHead).innerHTML = '<i class="fa-solid fa-bullseye" aria-hidden="true"></i> Today’s goal';
        goalText = el('span', 'qrs-goal-text', goalHead);
        var goalTrack = el('div', 'qrs-goal-bar', goalBox);
        goalTrack.setAttribute('role', 'progressbar');
        goalBar = el('span', '', goalTrack);
        var rows = el('div', 'qrs-rows', root);
        rowYours = row('qrs-row--yours', 'Your answer'); rows.appendChild(rowYours);
        rowRight = row('qrs-row--right', 'Correct answer'); rows.appendChild(rowRight);
        explWrap = el('div', 'qrs-expl', root);
        el('span', 'qrs-expl-label', explWrap).innerHTML = '<i class="fa-solid fa-lightbulb" aria-hidden="true"></i> Why';
        expl = el('p', 'qrs-expl-text', explWrap);
        var foot = el('div', 'qrs-foot', root);
        btnStay = el('button', 'qrs-stay', foot); btnStay.type = 'button'; btnStay.textContent = 'Review';
        btnNext = el('button', 'qrs-next', foot); btnNext.type = 'button';
        fill = el('span', 'qrs-next-fill', btnNext); fill.setAttribute('aria-hidden', 'true');
        btnNextLabel = el('span', 'qrs-next-label', btnNext);
        // Above the buttons, so the full-screen phone layout keeps Continue pinned at the bottom.
        paused = el('p', 'qrs-paused'); paused.hidden = true;
        root.insertBefore(paused, foot);
        paused.textContent = 'Paused. Tap Continue when you are ready.';

        // Only while open: the sheet stays on screen for its 260ms slide-out, and a second tap on Continue
        // in that window called onNext again and skipped the next question.
        btnNext.addEventListener('click', function () { if (!open) return; var o = opts; hide(); if (o && o.onNext) o.onNext(); });
        btnStay.addEventListener('click', function () { if (!open) return; var o = opts; hide(); if (o && o.onStay) o.onStay(); });
        backdrop.addEventListener('click', function () { btnStay.click(); });
        // Any tap on the sheet itself (reading the explanation, scrolling) pauses the countdown.
        root.addEventListener('pointerdown', function (e) { if (!btnNext.contains(e.target) && !btnStay.contains(e.target)) pause(); });
        document.addEventListener('keydown', function (e) {
            if (!open) return;
            if (e.key === 'Escape') { e.preventDefault(); btnStay.click(); }
        });
    }

    function fillRow(r, key, text) {
        if (!key) { r.hidden = true; return; }
        r.hidden = false;
        r.querySelector('.qrs-key').textContent = key;
        r.querySelector('.qrs-row-val').textContent = text || '';
    }

    /** XP: "+20 XP" counting up, "combo x2", and the level bar sliding from where it was. */
    function showXp(x) {
        if (!x || typeof x.total !== 'number') { xpBox.hidden = true; return; }
        xpBox.hidden = false;
        var earned = x.earned || 0;
        xpGain.hidden = earned <= 0;
        xpCombo.hidden = !(earned > 0 && x.multiplier > 1);
        xpCombo.textContent = 'combo ×' + x.multiplier;
        xpNote.hidden = earned > 0;
        xpNote.textContent = 'Already counted today';
        var span = Math.max(1, x.nextLevelAt - x.levelStart);
        var nowPct = Math.min(100, Math.max(0, (x.total - x.levelStart) / span * 100));
        var wasPct = x.levelUp ? 0 : Math.min(100, Math.max(0, (x.total - earned - x.levelStart) / span * 100));
        lvlLabel.textContent = 'Level ' + x.level;
        lvlNext.textContent = (x.nextLevelAt - x.total) + ' XP to level ' + (x.level + 1);
        if (typeof x.dailyGoal === 'number' && x.dailyGoal > 0) {
            goalBox.hidden = false;
            var today = x.todayXp || 0;
            goalText.textContent = today >= x.dailyGoal ? today + ' XP · done ✓' : today + ' / ' + x.dailyGoal + ' XP';
            goalBox.classList.toggle('is-done', today >= x.dailyGoal);
            var gTrack = goalBar.parentNode;
            gTrack.setAttribute('aria-label', 'Today: ' + today + ' of ' + x.dailyGoal + ' XP');
            var gNow = Math.min(100, today / x.dailyGoal * 100);
            var gWas = Math.min(100, Math.max(0, (today - earned) / x.dailyGoal * 100));
            goalBar.style.transition = 'none';
            goalBar.style.width = (reduced ? gNow : gWas) + '%';
            if (!reduced) setTimeout(function () { goalBar.style.transition = 'width .8s cubic-bezier(.2,.8,.2,1)'; goalBar.style.width = gNow + '%'; }, 220);
        } else {
            goalBox.hidden = true;
        }
        var track = lvlBar.parentNode;
        track.setAttribute('aria-label', 'Level ' + x.level + ': ' + (x.total - x.levelStart) + ' of ' + span + ' XP');
        lvlBar.style.transition = 'none';
        lvlBar.style.width = (reduced ? nowPct : wasPct) + '%';
        if (earned > 0 && !reduced) {
            var start = null, dur = 650;
            xpGain.textContent = '+0 XP';
            var step = function (ts) {
                if (start === null) start = ts;
                var t = Math.min(1, (ts - start) / dur);
                xpGain.textContent = '+' + Math.round(earned * (1 - Math.pow(1 - t, 3))) + ' XP';
                if (t < 1) requestAnimationFrame(step);
            };
            requestAnimationFrame(step);
            setTimeout(function () { lvlBar.style.transition = 'width .8s cubic-bezier(.2,.8,.2,1)'; lvlBar.style.width = nowPct + '%'; }, 120);
        } else {
            xpGain.textContent = '+' + earned + ' XP';
            lvlBar.style.width = nowPct + '%';
        }
    }

    function pause() {
        if (!timer) return;
        clearTimeout(timer); timer = null;
        fill.style.animationPlayState = 'paused';
        fill.classList.add('is-paused');
        paused.hidden = false;
    }

    /** o: { correct, run, seed, yours: {key, text}, right: {key, text}, explanation, isLast, autoAdvance, onNext, onStay } */
    function show(o) {
        build();
        clearTimeout(timer); timer = null;
        opts = o;
        var seed = Math.abs(o.seed || 0);
        root.className = 'qrs ' + (o.correct ? 'qrs--correct' : 'qrs--wrong');
        root.classList.remove('qrs--levelup', 'qrs--goal');
        icon.innerHTML = '<i class="fa-solid ' + (o.correct ? 'fa-check' : 'fa-xmark') + '"></i>';
        title.textContent = headline(o.correct, o.run || 0, seed);
        sub.textContent = o.correct ? CORRECT_SUB[seed % CORRECT_SUB.length] : WRONG_SUB[seed % WRONG_SUB.length];
        fillRow(rowYours, o.correct ? null : o.yours && o.yours.key, o.yours && o.yours.text);
        fillRow(rowRight, o.right && o.right.key, o.right && o.right.text);
        expl.textContent = o.explanation || '';
        showXp(o.xp);
        if (o.xp && o.xp.levelUp) {
            title.textContent = 'Level up! You reached level ' + o.xp.level + ' 🎉';
            sub.textContent = 'Your practice is paying off.';
            root.classList.add('qrs--levelup');
        } else if (o.xp && o.xp.goalReached) {
            title.textContent = 'Daily goal reached! 🎯';
            sub.textContent = o.xp.todayXp + ' XP today. Come back tomorrow to keep it going.';
            root.classList.add('qrs--goal');
        }
        explWrap.hidden = !o.explanation;
        btnNextLabel.textContent = o.isLast ? 'See results' : 'Continue';
        paused.hidden = true;
        fill.classList.remove('is-paused');
        fill.style.animation = 'none';
        backdrop.hidden = false; root.hidden = false;
        void root.offsetWidth; // reflow so the slide-in transition runs
        backdrop.classList.add('is-open'); root.classList.add('is-open');
        open = true;
        root.scrollTop = 0;
        try { btnNext.focus({ preventScroll: true }); } catch (e) { /* old browsers */ }
        if (o.autoAdvance) {
            var ms = countdownMs(o.correct, o.explanation);
            if (!reduced) { fill.style.animation = ''; fill.style.animationDuration = ms + 'ms'; fill.style.animationPlayState = 'running'; }
            timer = setTimeout(function () { timer = null; if (open) btnNext.click(); }, ms);
        }
    }

    function hide() {
        clearTimeout(timer); timer = null;
        if (!root || !open) return;
        open = false;
        backdrop.classList.remove('is-open'); root.classList.remove('is-open');
        setTimeout(function () { if (!open) { root.hidden = true; backdrop.hidden = true; } }, reduced ? 0 : 260);
    }

    window.IQResultSheet = {
        show: show,
        hide: hide,
        isOpen: function () { return open; },
        iconEl: function () { return icon; },
        headline: headline,
        countdownMs: countdownMs
    };
})();
