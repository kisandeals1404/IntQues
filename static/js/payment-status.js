/**
 * Payment status, confirmed from our side — the way Swiggy, Zepto, Blinkit and Amazon handle UPI:
 * while the buyer approves the payment in their UPI app, the page asks the server every 3s
 * (GET /api/payments/order-status, which checks with Razorpay and activates a captured payment
 * itself), so a purchase completes even if Razorpay's callback never fires.
 *
 *   IntQuesPayment.track(orderId, { rzp, onPaid })   silent polling while the Razorpay window is
 *                                                     open; closes it and calls onPaid on success.
 *   IntQuesPayment.confirm(orderId, opts)            the "Confirming your payment" screen: success,
 *                                                     failed (bank's reason + Try again), or still
 *                                                     pending after 5 minutes. opts: amountMinor, currency,
 *                                                     label, onPaid(status), onRetry(), onClose(),
 *                                                     quick (after the window was closed: stay
 *                                                     silent if no payment was attempted),
 *                                                     onFailed(status) / onPending(status): when given,
 *                                                     the sheet hands the outcome over (the checkout
 *                                                     sends the buyer to /payment/failed or the "still
 *                                                     confirming" /payment/success) instead of drawing
 *                                                     its own failed / pending screen.
 *   IntQuesPayment.inProgress(response, opts)        a 409 PAYMENT_IN_PROGRESS from create-*-order
 *                                                     opens confirm() for that earlier order.
 *   <div data-payment-pending></div>                 recovery banner for payments still being
 *                                                     confirmed (filled from /api/payments/pending).
 */
(function () {
    'use strict';
    if (window.IntQuesPayment) return;

    var POLL_MS = 3000;
    var MAX_WAIT_MS = 5 * 60 * 1000; // UPI requests stay valid for about 5 minutes

    /** Money in the buyer's currency and locale (the payment step is the one place money is shown). */
    function money(minor, currency) {
        var cur = currency || 'INR', digits = cur === 'JPY' ? 0 : 2, major = (minor || 0) / Math.pow(10, digits);
        try { return new Intl.NumberFormat(cur === 'INR' ? 'en-IN' : undefined, { style: 'currency', currency: cur, minimumFractionDigits: major % 1 === 0 ? 0 : digits }).format(major); }
        catch (e) { return cur + ' ' + major; }
    }

    function esc(s) {
        return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }

    function fetchStatus(orderId) {
        return fetch('/api/payments/order-status?orderId=' + encodeURIComponent(orderId), { credentials: 'same-origin' })
            .then(function (r) {
                if (r.status === 429) return { status: 'RETRY' };
                if (!r.ok) throw new Error('status ' + r.status);
                return r.json();
            });
    }

    /** Polls one order until stop() or a terminal status. onUpdate(status) on every answer;
     *  network errors are reported as { status: 'OFFLINE' } and polling carries on. Polls again
     *  straight away when the tab comes back into view (returning from the UPI app). */
    function poller(orderId, onUpdate) {
        var stopped = false;
        var timer = null;
        var inFlight = false;

        function tick() {
            if (stopped || inFlight) return;
            inFlight = true;
            fetchStatus(orderId)
                .then(function (s) { if (!stopped) onUpdate(s); })
                .catch(function () { if (!stopped) onUpdate({ status: 'OFFLINE' }); })
                .then(function () {
                    inFlight = false;
                    if (!stopped) timer = setTimeout(tick, POLL_MS);
                });
        }
        function onVisible() {
            if (document.visibilityState === 'visible' && !stopped && !inFlight) {
                clearTimeout(timer);
                tick();
            }
        }
        document.addEventListener('visibilitychange', onVisible);
        tick();
        return {
            stop: function () {
                stopped = true;
                clearTimeout(timer);
                document.removeEventListener('visibilitychange', onVisible);
            }
        };
    }

    // ── Silent tracking while the Razorpay window is open ──
    function track(orderId, opts) {
        opts = opts || {};
        var done = false;
        var p = poller(orderId, function (s) {
            if (done || s.status !== 'PAID') return;
            done = true;
            p.stop();
            try { if (opts.rzp && opts.rzp.close) opts.rzp.close(); } catch (e) { /* already closed */ }
            if (opts.onPaid) opts.onPaid(s);
        });
        return {
            stop: function () { p.stop(); },
            isDone: function () { return done; }
        };
    }

    // ── The confirming / outcome screen ──
    var sheet = null;
    var active = null;

    function ensureSheet() {
        if (sheet) return sheet;
        sheet = document.createElement('div');
        sheet.className = 'pay-sheet';
        sheet.setAttribute('role', 'dialog');
        sheet.setAttribute('aria-modal', 'true');
        sheet.setAttribute('aria-labelledby', 'paySheetTitle');
        sheet.hidden = true;
        document.body.appendChild(sheet);
        return sheet;
    }

    function render(state, data, opts) {
        var s = ensureSheet();
        var amount = data.amountMinor || opts.amountMinor, cur = data.currency || opts.currency;
        var what = esc(data.label || opts.label || '');
        var line = (amount ? '<span class="pay-amount">' + money(amount, cur) + '</span>' : '') + (what ? '<span class="pay-what">' + what + '</span>' : '');
        var html;
        if (state === 'checking') {
            html =
                '<div class="pay-icon pay-icon--spin" aria-hidden="true"></div>' +
                '<h2 class="pay-title" id="paySheetTitle">Confirming your payment</h2>' +
                '<p class="pay-line">' + line + '</p>' +
                '<p class="pay-timer" aria-live="off"><span data-pay-timer>0:00</span></p>' +
                '<p class="pay-note" data-pay-note role="status">Approve the payment in your UPI app if you haven’t yet. ' +
                'Please don’t close this page or press back.</p>';
        } else if (state === 'paid') {
            html =
                '<div class="pay-icon pay-icon--ok" aria-hidden="true"><i class="fa-solid fa-check"></i></div>' +
                '<h2 class="pay-title" id="paySheetTitle">Payment successful</h2>' +
                '<p class="pay-line">' + line + '</p>' +
                (data.paymentId ? '<p class="pay-ref">Payment ID ' + esc(data.paymentId) + '</p>' : '') +
                '<p class="pay-note" role="status">A receipt is on its way to your email.</p>' +
                '<div class="pay-actions"><button type="button" class="pay-btn" data-pay-continue>Continue</button></div>';
        } else if (state === 'failed') {
            html =
                '<div class="pay-icon pay-icon--fail" aria-hidden="true"><i class="fa-solid fa-xmark"></i></div>' +
                '<h2 class="pay-title" id="paySheetTitle">Payment failed</h2>' +
                '<p class="pay-line">' + line + '</p>' +
                '<p class="pay-reason" role="alert">' + esc(data.failureReason || 'The payment didn’t go through.') + '</p>' +
                '<p class="pay-note">If any money was debited, your bank will refund it automatically within 5–7 working days.</p>' +
                '<div class="pay-actions">' +
                (opts.onRetry ? '<button type="button" class="pay-btn" data-pay-retry><i class="fa-solid fa-rotate-right" aria-hidden="true"></i> Try again</button>' : '') +
                '<button type="button" class="pay-btn pay-btn--ghost" data-pay-close>Close</button></div>';
        } else { // pending after the wait
            html =
                '<div class="pay-icon pay-icon--wait" aria-hidden="true"><i class="fa-regular fa-clock"></i></div>' +
                '<h2 class="pay-title" id="paySheetTitle">Payment is taking longer than usual</h2>' +
                '<p class="pay-line">' + line + '</p>' +
                '<p class="pay-note" role="status">Your bank hasn’t confirmed it yet. <strong>You don’t need to pay again</strong> — ' +
                'we’ll activate it automatically as soon as it’s confirmed and email you. If it doesn’t go through, ' +
                'any money debited is refunded within 5–7 working days.</p>' +
                '<div class="pay-actions"><button type="button" class="pay-btn" data-pay-close>OK</button></div>';
        }
        s.innerHTML = '<div class="pay-card pay-card--' + state + '">' + html + '</div>';
        s.hidden = false;
        document.documentElement.classList.add('pay-open');
        var focus = s.querySelector('button');
        if (focus) focus.focus();
    }

    function hide() {
        if (sheet) sheet.hidden = true;
        document.documentElement.classList.remove('pay-open');
    }

    function confirm(orderId, opts) {
        opts = opts || {};
        if (active) active.stop();
        var started = Date.now();
        var shown = false;
        var settled = false;
        var clock = null;
        var lastPending = null;

        function show() {
            if (shown) return;
            shown = true;
            render('checking', {}, opts);
            clock = setInterval(function () {
                var el = sheet && sheet.querySelector('[data-pay-timer]');
                if (!el) return;
                var sec = Math.floor((Date.now() - started) / 1000);
                el.textContent = Math.floor(sec / 60) + ':' + ('0' + (sec % 60)).slice(-2);
            }, 1000);
        }

        function finish() {
            settled = true;
            clearInterval(clock);
            p.stop();
            active = null;
        }

        function wire() {
            var cont = sheet.querySelector('[data-pay-continue]');
            var retry = sheet.querySelector('[data-pay-retry]');
            var close = sheet.querySelector('[data-pay-close]');
            if (cont) cont.addEventListener('click', function () { hide(); if (opts.onPaid) opts.onPaid(lastPending); });
            if (retry) retry.addEventListener('click', function () { hide(); opts.onRetry(); });
            if (close) close.addEventListener('click', function () { hide(); if (opts.onClose) opts.onClose(); });
        }

        if (!opts.quick) show();

        var p = poller(orderId, function (s) {
            if (settled) return;
            if (s.status === 'PAID') {
                finish();
                lastPending = s;
                render('paid', s, opts);
                wire();
                // Carry on by itself after a moment, like the big apps do.
                setTimeout(function () {
                    if (sheet && !sheet.hidden && sheet.querySelector('[data-pay-continue]')) {
                        hide();
                        if (opts.onPaid) opts.onPaid(s);
                    }
                }, 1800);
                return;
            }
            if (opts.quick && !shown) {
                // The Razorpay window was closed: no attempt (or only failed ones) means the buyer
                // backed out — say nothing. An attempt in progress means they may have paid.
                if (s.status === 'CREATED' || s.status === 'FAILED' || s.status === 'EXPIRED') {
                    finish();
                    if (opts.onClose) opts.onClose(s);
                    return;
                }
                if (s.status === 'PENDING') show();
                if (!shown && Date.now() - started > 8000) { finish(); if (opts.onClose) opts.onClose(s); }
                return;
            }
            if (s.status === 'FAILED' && Date.now() - started > 5000) {
                finish();
                if (opts.onFailed) { hide(); opts.onFailed(s); return; }
                render('failed', s, opts);
                wire();
                return;
            }
            var note = sheet && sheet.querySelector('[data-pay-note]');
            if (note && s.status === 'OFFLINE') note.textContent = 'Waiting for your internet connection… Your payment is safe.';
            if (Date.now() - started > MAX_WAIT_MS) {
                finish();
                if (opts.onPending) { hide(); opts.onPending(s); return; }
                render('pending', s, opts);
                wire();
            }
        });
        active = { stop: function () { finish(); hide(); } };
        return active;
    }

    /** create-*-order answered 409 PAYMENT_IN_PROGRESS: watch that earlier payment instead. */
    function inProgress(body, opts) {
        if (!body || body.code !== 'PAYMENT_IN_PROGRESS' || !body.orderId) return false;
        confirm(body.orderId, Object.assign({ amountMinor: body.amountMinor, currency: body.currency, label: body.label }, opts || {}));
        return true;
    }

    // ── Recovery banner: payments still being confirmed when the buyer comes back ──
    function banners() {
        var slots = document.querySelectorAll('[data-payment-pending]');
        if (!slots.length) return;
        fetch('/api/payments/pending', { credentials: 'same-origin' })
            .then(function (r) { return r.ok ? r.json() : { payments: [] }; })
            .then(function (d) {
                var list = (d && d.payments) || [];
                var pending = list.filter(function (p) { return p.status === 'PENDING'; });
                var paid = list.filter(function (p) { return p.status === 'PAID'; });
                slots.forEach(function (slot) {
                    if (paid.length && !pending.length) {
                        slot.innerHTML = '<div class="pay-banner pay-banner--ok" role="status"><i class="fa-solid fa-circle-check" aria-hidden="true"></i>' +
                            '<span>Your payment for ' + esc(paid[0].label) + ' is confirmed.</span>' +
                            '<button type="button" class="pay-banner-btn" onclick="location.reload()">Refresh</button></div>';
                        return;
                    }
                    if (!pending.length) return;
                    var p = pending[0];
                    slot.innerHTML = '<div class="pay-banner" role="status"><span class="pay-banner-spin" aria-hidden="true"></span>' +
                        '<span>We’re confirming your payment for ' + esc(p.label) +
                        '. You don’t need to pay again.</span>' +
                        '<button type="button" class="pay-banner-btn">Check now</button></div>';
                    slot.querySelector('.pay-banner-btn').addEventListener('click', function () {
                        confirm(p.orderId, { amountMinor: p.amountMinor, currency: p.currency, label: p.label, onPaid: function () { location.reload(); },
                            onClose: function () { location.reload(); } });
                    });
                });
            })
            .catch(function () { /* the banner is a nicety */ });
    }

    window.IntQuesPayment = { track: track, confirm: confirm, inProgress: inProgress, money: money };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', banners);
    else banners();
})();
