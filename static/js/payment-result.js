/* /payment/success while the bank hasn't confirmed yet (the "We're confirming your payment" state):
 * asks the server every 3s (GET /api/payments/order-status, which checks with Razorpay and activates a
 * captured payment itself) and moves on by itself — paid: reload this page as the success page; failed or
 * expired: go to the failure page. Stops after 5 minutes (a UPI request is valid about that long); the
 * server keeps checking and emails the buyer either way, so the page just says so. */
(function () {
  'use strict';
  var card = document.querySelector('[data-pay-order]');
  if (!card) return;
  var orderId = card.getAttribute('data-pay-order');
  var failedUrl = card.getAttribute('data-pay-failed');
  var note = card.querySelector('[data-pay-note]');
  var started = Date.now();
  var timer = null, inFlight = false, stopped = false;

  function check() {
    if (stopped || inFlight) return;
    inFlight = true;
    fetch('/api/payments/order-status?orderId=' + encodeURIComponent(orderId), { credentials: 'same-origin' })
      .then(function (r) {
        if (r.status === 429) return { status: 'RETRY' };
        if (!r.ok) throw new Error('status ' + r.status);
        return r.json();
      })
      .then(function (s) {
        if (s.status === 'PAID') { stopped = true; location.reload(); return; }
        if (s.status === 'FAILED' || s.status === 'EXPIRED') { stopped = true; location.replace(failedUrl); return; }
      })
      .catch(function () {
        if (note) note.textContent = 'Waiting for your internet connection… Your payment is safe.';
      })
      .then(function () {
        inFlight = false;
        if (stopped) return;
        if (Date.now() - started > 5 * 60 * 1000) {
          stopped = true;
          var spin = card.querySelector('.pay-icon--spin');
          if (spin) spin.classList.add('pay-icon--idle');
          return;
        }
        timer = setTimeout(check, 3000);
      });
  }

  // Coming back from the UPI app: check straight away.
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible' && !stopped && !inFlight) { clearTimeout(timer); check(); }
  });
  check();
})();
