/* swipe-pager.js — Inshorts-style question paging for session pages on touch screens
 * (quiz-play, assignment-play, contest-play). Swipe up = the page's own Next button, swipe down =
 * its Previous button. The question follows the finger, slides out, and the next one slides in.
 *
 * Safety: it only clicks a button that is visible and enabled, never one the page marks as final
 * (Finish / Submit), and only once the page is already scrolled to that edge, so a long question
 * still scrolls normally first. It never calls preventDefault, so taps and scrolling are untouched.
 *
 *   SwipePager.attach({ area, card, next, prev, isFinal, hintKey })
 *     area   element that listens for the gesture
 *     card   element that moves (must not contain position:fixed bars)
 *     next / prev   the page's Next / Previous buttons (or getter functions)
 *     isFinal(btn)  true when Next would finish/submit, so the swipe is ignored
 */
(function () {
    'use strict';

    var touchy = false;
    try { touchy = window.matchMedia('(pointer: coarse)').matches; } catch (e) { /* old browser */ }
    var still = false;
    try { still = window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { /* old browser */ }

    function resolve(x) { return typeof x === 'function' ? x() : x; }
    function usable(btn) {
        return !!btn && !btn.disabled && btn.offsetParent !== null && getComputedStyle(btn).visibility !== 'hidden';
    }
    function atBottom() {
        var doc = document.scrollingElement || document.documentElement;
        // Within ~90px of the end counts: what's left there is padding / the question-number row, not
        // unread question text, and a first swipe that only nudges the page feels broken.
        return window.innerHeight + window.scrollY >= doc.scrollHeight - 90;
    }
    function atTop() { return window.scrollY <= 2; }

    var styled = false;
    function injectStyle() {
        if (styled) return;
        styled = true;
        var s = document.createElement('style');
        s.textContent = '.swp-hint{position:fixed;left:50%;bottom:calc(92px + env(safe-area-inset-bottom,0px));transform:translateX(-50%);' +
            'z-index:1200;background:rgba(15,23,42,.88);color:#fff;font-weight:700;font-size:.82rem;padding:8px 14px;border-radius:999px;' +
            'display:flex;gap:8px;align-items:center;white-space:nowrap;pointer-events:none;transition:opacity .4s}.swp-hint.is-out{opacity:0}';
        document.head.appendChild(s);
    }

    // Shown once ever, right after the learner's first tap on Next — a natural moment to learn the
    // faster way, and never on top of the page's own first-visit tips. A swipe first = already known.
    function seen(key) { try { return !!localStorage.getItem(key); } catch (e) { return true; } }
    function markSeen(key) { try { localStorage.setItem(key, '1'); } catch (e) { /* storage off */ } }
    function showHint(key, nextBtn) {
        if (!key || seen(key)) return;
        var btn = resolve(nextBtn);
        if (!btn) return;
        btn.addEventListener('click', function once(ev) {
            if (!ev.isTrusted) return; // our own swipe-triggered click
            btn.removeEventListener('click', once);
            if (seen(key)) return;
            markSeen(key);
            setTimeout(reveal, 700);
        });
    }
    function reveal() {
        injectStyle();
        var el = document.createElement('div');
        el.className = 'swp-hint';
        el.setAttribute('role', 'status');
        el.innerHTML = '<i class="fa-solid fa-hand-pointer" aria-hidden="true"></i> Swipe up for the next question';
        document.body.appendChild(el);
        setTimeout(function () { el.classList.add('is-out'); }, 3200);
        setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 3800);
    }

    function attach(o) {
        if (!touchy || !o || !o.area || !o.card) return;
        var area = o.area, card = o.card;
        var y0 = null, x0 = 0, t0 = 0, dir = 0, moving = false, busy = false;

        function target(d) {
            var btn = resolve(d === 1 ? o.next : o.prev);
            if (!usable(btn)) return null;
            if (d === 1 && o.isFinal && o.isFinal(btn)) return null;
            return btn;
        }
        function set(ty, op, ms) {
            card.style.transition = ms ? 'transform ' + ms + 'ms cubic-bezier(0.22,0.8,0.25,1), opacity ' + ms + 'ms ease' : 'none';
            card.style.transform = ty ? 'translateY(' + ty + 'px)' : '';
            card.style.opacity = op === 1 ? '' : String(op);
        }

        area.addEventListener('touchstart', function (e) {
            if (busy || e.touches.length !== 1) { y0 = null; return; }
            if (e.target.closest && e.target.closest('input, textarea, select, [contenteditable], .qp-drawer' + (o.ignore ? ', ' + o.ignore : ''))) { y0 = null; return; }
            y0 = e.touches[0].clientY; x0 = e.touches[0].clientX; t0 = Date.now(); dir = 0; moving = false;
        }, { passive: true });

        area.addEventListener('touchmove', function (e) {
            if (y0 === null) return;
            var dy = e.touches[0].clientY - y0, dx = e.touches[0].clientX - x0;
            if (!moving) {
                if (Math.abs(dy) < 14 || Math.abs(dy) < Math.abs(dx) * 2) return;
                var d = dy < 0 ? 1 : -1;
                if ((d === 1 && !atBottom()) || (d === -1 && !atTop()) || !target(d)) { y0 = null; return; }
                dir = d; moving = true;
            }
            if (!still) set(dy * 0.55, Math.max(0.4, 1 - Math.abs(dy) / 700), 0);
        }, { passive: true });

        function end(e) {
            if (y0 === null) return;
            var dy = (e.changedTouches && e.changedTouches[0] ? e.changedTouches[0].clientY : y0) - y0;
            var fast = Math.abs(dy) / Math.max(1, Date.now() - t0) > 0.5;
            y0 = null;
            if (!moving) return;
            var btn = target(dir);
            // The finger must still be on the side it set off for: a swipe up dragged back down past
            // its start is a cancel, not a "next" (dir is fixed when the drag begins).
            var forward = dir === 1 ? dy < 0 : dy > 0;
            if (!btn || !forward || !(Math.abs(dy) > 80 || (fast && Math.abs(dy) > 30))) { set(0, 1, 260); return; }
            busy = true;
            markSeen(o.hintKey || 'swp');
            var out = still ? 0 : 160, h = Math.max(240, card.offsetHeight || 400);
            set(-dir * h * 0.4, 0, out);
            setTimeout(function () {
                btn.click();
                // Every question starts at its top, like a fresh Inshorts card.
                try { window.scrollTo(0, 0); } catch (err) { /* old browser */ }
                set(dir * h * 0.3, 0, 0);
                void card.offsetWidth;
                set(0, 1, still ? 0 : 220);
                setTimeout(function () { card.style.transition = ''; busy = false; }, 240);
            }, out + 10);
        }
        area.addEventListener('touchend', end);
        area.addEventListener('touchcancel', function () { if (moving) set(0, 1, 200); y0 = null; });

        showHint(o.hintKey, o.next);
    }

    window.SwipePager = { attach: attach };
})();
