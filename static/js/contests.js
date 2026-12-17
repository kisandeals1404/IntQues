/* Contests list / detail / home promo: live countdowns, join & leave, the winner's payout form. */
(function () {
    'use strict';

    function pad(n) { return n < 10 ? '0' + n : String(n); }

    function shortLeft(ms) {
        var s = Math.max(0, Math.floor(ms / 1000));
        var d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
        if (d > 0) return d + 'd ' + h + 'h';
        if (h > 0) return h + 'h ' + pad(m) + 'm';
        return m + 'm ' + pad(s % 60) + 's';
    }

    var reloadScheduled = false;
    function tick() {
        var now = Date.now();
        document.querySelectorAll('[data-ct-countdown]').forEach(function (el) {
            var left = Number(el.getAttribute('data-ct-countdown')) - now;
            var prefix = el.getAttribute('data-ct-prefix') || 'Starts in ';
            el.textContent = left > 0 ? prefix + shortLeft(left) : (prefix.indexOf('Start within') === 0 ? 'Closing' : 'Live now');
        });
        document.querySelectorAll('[data-ct-clock]').forEach(function (el) {
            var left = Math.max(0, Number(el.getAttribute('data-ct-clock')) - now);
            var s = Math.floor(left / 1000);
            var set = function (u, v) { var b = el.querySelector('[data-u="' + u + '"]'); if (b) b.textContent = v; };
            set('d', Math.floor(s / 86400));
            set('h', pad(Math.floor((s % 86400) / 3600)));
            set('m', pad(Math.floor((s % 3600) / 60)));
            set('s', pad(s % 60));
            // The phase just changed (it went live, or the start window closed) — show the new state.
            // Only once it has counted down on this page: with the device clock ahead of the server's, the
            // clock read 0 on arrival and the page reloaded every 1.5 s until the server caught up.
            if (left > 0) el.dataset.ctRan = '1';
            if (left === 0 && el.dataset.ctRan && !reloadScheduled && window.CT_CONTEST) {
                reloadScheduled = true;
                setTimeout(function () { location.reload(); }, 1500);
            }
        });
    }
    tick();
    setInterval(tick, 1000);

    function toast(msg, type) {
        if (window.IqToast) window.IqToast.show(msg, type || 'info');
    }

    function post(url, body) {
        return fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: body ? JSON.stringify(body) : '{}'
        }).then(function (r) {
            return r.json().catch(function () { return {}; }).then(function (d) {
                if (!r.ok) { var e = new Error(d.error || 'Something went wrong — please try again.'); e.status = r.status; throw e; }
                return d;
            });
        });
    }

    var ct = window.CT_CONTEST;
    if (!ct) return;

    document.querySelectorAll('[data-ct-action]').forEach(function (btn) {
        btn.addEventListener('click', function () {
            var action = btn.getAttribute('data-ct-action');
            if (action === 'leave' && !btn.dataset.ctConfirmed) {
                var go = function () { btn.dataset.ctConfirmed = '1'; btn.click(); delete btn.dataset.ctConfirmed; };
                if (!window.IntQuesConfirm) { if (confirm('Leave this contest? You can join again before it starts.')) go(); return; }
                IntQuesConfirm.show({ title: 'Leave this contest?', body: 'You can join again before it starts.', confirmText: 'Leave', cancelText: 'Stay in', danger: true })
                    .then(function (ok) { if (ok) go(); });
                return;
            }
            btn.disabled = true;
            post('/api/contests/' + encodeURIComponent(ct.id) + '/' + action)
                .then(function () {
                    toast(action === 'join' ? "You're in! We'll remind you before it starts." : 'You left the contest.', 'success');
                    setTimeout(function () { location.reload(); }, 700);
                })
                .catch(function (err) {
                    btn.disabled = false;
                    if (err.status === 401) { location.href = '/login?next=' + encodeURIComponent(location.pathname); return; }
                    toast(err.message, 'error');
                });
        });
    });

    var form = document.getElementById('ctPayoutForm');
    if (form) {
        form.addEventListener('submit', function (e) {
            e.preventDefault();
            var msg = document.getElementById('ctPayoutMsg');
            var btn = form.querySelector('button[type=submit]');
            btn.disabled = true;
            msg.textContent = 'Saving…';
            post('/api/contests/' + encodeURIComponent(ct.id) + '/payout', {
                upi: document.getElementById('ctUpi').value.trim(),
                name: document.getElementById('ctPayName').value.trim(),
                pan: document.getElementById('ctPan').value.trim().toUpperCase()
            }).then(function () {
                msg.textContent = "Saved — we'll send your prize to this UPI ID.";
                btn.disabled = false;
            }).catch(function (err) {
                msg.textContent = err.message;
                btn.disabled = false;
            });
        });
    }
})();
