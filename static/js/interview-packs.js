/* Wallet top-up checkout (/interviews for learners, /business/wallet for organisations) — same flow as the Pro checkout (quiz-subscribe.ftl):
 * create an order, open Razorpay, then verify. Packs are a separate purchase from Pro. */
(function () {
  'use strict';
  var cfg = document.getElementById('ivPackConfig');
  if (!cfg) return;
  var errEl = document.getElementById('ivPackError');

  var rzpPromise = null;
  function razorpayReady() {
    if (window.Razorpay) return Promise.resolve(window.Razorpay);
    if (rzpPromise) return rzpPromise;
    rzpPromise = new Promise(function (resolve, reject) {
      var tag = document.createElement('script');
      tag.src = 'https://checkout.razorpay.com/v1/checkout.js';
      tag.async = true;
      var timer = setTimeout(function () { rzpPromise = null; reject(new Error('Payment service is taking too long to load. Check your connection or disable ad blockers, then try again.')); }, 15000);
      tag.onload = function () { clearTimeout(timer); window.Razorpay ? resolve(window.Razorpay) : reject(new Error('Payment service failed to load.')); };
      tag.onerror = function () { clearTimeout(timer); rzpPromise = null; tag.remove(); reject(new Error('Payment service could not be loaded. Disable ad blockers for this site and try again.')); };
      document.head.appendChild(tag);
    });
    return rzpPromise;
  }

  function postJson(url, body) {
    return fetch(url, {
      method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) {
          var err = new Error(j.message || 'Something went wrong. Please try again.');
          err.status = r.status;
          err.body = j; // e.g. a 409 PAYMENT_IN_PROGRESS carries the earlier order to watch
          throw err;
        }
        return j;
      });
    });
  }

  function showError(msg) { errEl.textContent = msg; errEl.hidden = false; }

  // ── Coupon: Apply checks the code against every pack and reprices their buttons; Remove restores them.
  var couponInput = document.getElementById('ivPackCoupon');
  var couponBtn = document.getElementById('ivPackCouponBtn');
  var couponMsg = document.getElementById('ivPackCouponMsg');
  var appliedCoupon = null;
  var buyButtons = Array.prototype.slice.call(document.querySelectorAll('.iv-pack-buy'));

  function money(minor, currency) {
    // Minor units per major unit follow the currency (2 for INR/USD, 0 for JPY), never an assumed 100.
    var cur = currency || 'INR', digits = 2;
    try { digits = new Intl.NumberFormat(undefined, { style: 'currency', currency: cur }).resolvedOptions().maximumFractionDigits; } catch (e) { /* keep 2 */ }
    var major = (minor || 0) / Math.pow(10, digits);
    try { return new Intl.NumberFormat(cur === 'INR' ? 'en-IN' : undefined, { style: 'currency', currency: cur, minimumFractionDigits: major % 1 === 0 ? 0 : digits }).format(major); }
    catch (e) { return cur + ' ' + major; }
  }
  function currentCurrency() { var s = document.getElementById('wtCurrency'); return s ? s.value : null; }

  function setCouponMsg(text, kind) {
    couponMsg.className = 'bz-coupon-msg' + (kind ? ' is-' + kind : '');
    couponMsg.textContent = text;
  }

  function clearCoupon() {
    appliedCoupon = null;
    couponInput.disabled = false;
    couponBtn.textContent = 'Apply';
    buyButtons.forEach(function (b) { if (b.dataset.base) b.innerHTML = b.dataset.base; delete b.dataset.couponOk; });
  }

  if (couponInput && couponBtn && couponMsg) {
    couponBtn.addEventListener('click', function () {
      if (appliedCoupon) { couponInput.value = ''; clearCoupon(); setCouponMsg('', null); couponInput.focus(); return; }
      var code = couponInput.value.trim();
      if (!code) { setCouponMsg('Enter a coupon code first.', 'error'); return; }
      couponBtn.disabled = true;
      couponInput.disabled = true;
      setCouponMsg('Checking…', null);
      Promise.all(buyButtons.map(function (b) {
        return postJson('/api/payments/preview-coupon', { code: code, plan: b.dataset.plan, product: 'WALLET', currency: currentCurrency() })
          .then(function (r) { return { btn: b, ok: true, body: r }; }, function (e) { return { btn: b, ok: false, message: e.message }; });
      })).then(function (results) {
        couponBtn.disabled = false;
        var ok = results.filter(function (r) { return r.ok; });
        if (!ok.length) { couponInput.disabled = false; setCouponMsg(results[0] ? results[0].message : 'This coupon isn’t valid.', 'error'); return; }
        appliedCoupon = ok[0].body.code;
        couponBtn.textContent = 'Remove';
        ok.forEach(function (r) {
          if (!r.btn.dataset.base) r.btn.dataset.base = r.btn.innerHTML;
          r.btn.dataset.couponOk = '1';
          r.btn.innerHTML = r.body.free ? 'Add free' : 'Pay ' + r.body.discountedText;
        });
        setCouponMsg('✓ "' + appliedCoupon + '" applied — ' + ok[0].body.percentOff + '% off' +
          (ok.length === buyButtons.length ? '.' : ' on some packs.'), 'success');
      });
    });
    couponInput.addEventListener('input', function () { if (!appliedCoupon && couponMsg.textContent) setCouponMsg('', null); });
  }

  function setBusy(btn, html) { btn.disabled = true; btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> ' + html; }

  // Where checkout ends: the result pages (/payment/success, /payment/failed) show the outcome and carry on to
  // cfg.dataset.success (the page the buyer came from) from there.
  function resultUrl(page, orderId, code) {
    var next = cfg.dataset.success;
    return '/payment/' + page + '?' + (orderId ? 'order=' + encodeURIComponent(orderId) : 'kind=wallet') +
      (code ? '&code=' + code : '') + (next ? '&next=' + encodeURIComponent(next) : '');
  }
  function toSuccess(order) { window.location.href = resultUrl('success', order && order.orderId); }
  function toFailed(orderId, code) { window.location.replace(resultUrl('failed', orderId, code)); }
  // The order's own status says whether to show "still confirming" (success page) or a failure.
  function handOver(orderId) { return { onFailed: function () { toFailed(orderId); }, onPending: function () { toSuccess({ orderId: orderId }); } }; }

  function done(order, paymentId) {
    if (window.iqTrack) iqTrack('purchase', { value: order.amount / 100, currency: order.currency, plan: order.plan, item: 'interview_pack', transaction_id: paymentId || '' });
    toSuccess(order);
  }

  function verify(btn, label, response, order) {
    setBusy(btn, 'Adding money…');
    postJson(cfg.dataset.verify || '/api/payments/verify-interview-pack', {
      razorpayPaymentId: response.razorpay_payment_id,
      razorpayOrderId: response.razorpay_order_id,
      razorpaySignature: response.razorpay_signature,
      plan: order.plan
    }).then(function () {
      done(order, response.razorpay_payment_id);
    }).catch(function (e) {
      // Charged, but our activation call failed: confirm it from our side (the status check adds
      // a captured payment's credits itself). If that gives up, retrying verify is still safe
      // (idempotent per payment id); a new order is not.
      if (window.IntQuesPayment && !btn._confirming) {
        btn._confirming = true;
        IntQuesPayment.confirm(order.orderId, Object.assign({
          amountMinor: order.amount, currency: order.currency, label: order.planLabel,
          onPaid: function () { done(order, response.razorpay_payment_id); },
          onClose: function () { verify(btn, label, response, order); }
        }, handOver(order.orderId)));
        return;
      }
      showError(e.message + ' Tap retry — you will not be charged again.');
      btn.disabled = false;
      btn.innerHTML = '<i class="fa-solid fa-rotate-right" aria-hidden="true"></i> Retry activation';
      btn._retry = function () { verify(btn, label, response, order); };
    });
  }

  function buy(btn) {
    var label = btn.innerHTML;
    errEl.hidden = true;
    setBusy(btn, 'Processing…');
    var reset = function () { btn.disabled = false; btn.innerHTML = label; };
    postJson(cfg.dataset.create || '/api/payments/create-interview-pack-order', { plan: btn.dataset.plan, currency: currentCurrency(),
        // Only on a pack the coupon was accepted for ("applied on some packs"): sending it with the others
        // made their checkout fail with the coupon error instead of charging the shown price.
        couponCode: btn.dataset.couponOk ? appliedCoupon : null })
      .then(function (order) {
        if (order.free) {
          // 100%-off coupon: the money was added server-side, nothing to pay.
          if (window.iqTrack) iqTrack('purchase', { value: 0, currency: currentCurrency(), plan: order.plan, item: 'interview_pack', coupon: appliedCoupon || '' });
          toSuccess(null);
          return;
        }
        if (window.iqTrack) iqTrack('checkout_start', { value: order.amount / 100, currency: order.currency, plan: order.plan, item: 'interview_pack' });
        var tracker = null; // polls our side every 3s while the Razorpay window is open
        return razorpayReady().then(function (Rzp) {
          var rzp = new Rzp({
            key: cfg.dataset.key || order.keyId,
            amount: order.amount,
            currency: order.currency,
            name: 'IntQues',
            description: (cfg.dataset.product || 'Wallet') + ' — ' + order.planLabel,
            order_id: order.orderId,
            prefill: { name: cfg.dataset.name, email: cfg.dataset.email },
            theme: { color: '#ff6a00' },
            // UPI first: most Indian buyers pay with a UPI app, and it succeeds more often than cards.
            config: {
                display: {
                    blocks: { upi: { name: 'Pay with any UPI app', instruments: [{ method: 'upi' }] } },
                    sequence: ['block.upi'],
                    preferences: { show_default_blocks: true }
                }
            },
            handler: function (response) {
              if (tracker) tracker.stop();
              verify(btn, label, response, order);
            },
            modal: {
              ondismiss: function () {
                if (tracker) tracker.stop();
                if (tracker && tracker.isDone()) return;
                // Closed — maybe after approving in the UPI app. Check first; silent if no attempt.
                if (!window.IntQuesPayment) { reset(); return; }
                IntQuesPayment.confirm(order.orderId, Object.assign({
                  quick: true, amountMinor: order.amount, currency: order.currency, label: order.planLabel,
                  onPaid: function (st) { done(order, st && st.paymentId); },
                  onRetry: function () { reset(); buy(btn); },
                  // Closed after every attempt failed: the failure page (with Try again). Closed with no attempt: just back.
                  onClose: function (st) {
                    if (st && (st.status === 'FAILED' || st.status === 'EXPIRED')) { toFailed(order.orderId); return; }
                    reset();
                  }
                }, handOver(order.orderId)));
              }
            }
          });
          if (window.IntQuesPayment) {
            tracker = IntQuesPayment.track(order.orderId, {
              rzp: rzp,
              onPaid: function (st) {
                IntQuesPayment.confirm(order.orderId, Object.assign({ amountMinor: order.amount, currency: order.currency, label: order.planLabel,
                  onPaid: function () { done(order, st && st.paymentId); } }, handOver(order.orderId)));
              }
            });
          }
          rzp.on('payment.failed', function (resp) {
            var reason = resp && resp.error && resp.error.description ? resp.error.description : 'Payment failed.';
            showError(reason + ' You have not been charged — please try again.');
            reset();
          });
          rzp.open();
        });
      })
      .catch(function (e) {
        reset();
        // An earlier payment for this pack is still being approved: watch it, don't charge again.
        if (window.IntQuesPayment && IntQuesPayment.inProgress(e.body, Object.assign({
              onPaid: function (st) { done({ orderId: st.orderId, amount: st.amountMinor, currency: st.currency, plan: st.plan }, st.paymentId); },
              onRetry: function () { buy(btn); } }, handOver(e.body && e.body.orderId)))) return;
        // The payment service (or the network) failed before any payment started: the failure page, with Try again.
        // A rejected input (a bad coupon, a pack that is gone, a 4xx) stays an inline message on the pack list.
        if (!e.status || e.status >= 500) { toFailed(null, e instanceof TypeError ? 'network' : 'gateway'); return; }
        showError(e.message);
      });
  }

  document.querySelectorAll('.iv-pack-buy').forEach(function (btn) {
    btn.addEventListener('click', function () { if (btn._retry) btn._retry(); else buy(btn); });
  });

  if (/[?&]pack=added/.test(location.search)) {
    if (window.IqToast) IqToast.show('Credits added to your wallet.', 'success');
    // Drop the flag so a refresh or a shared link doesn't announce the purchase again.
    try {
      var url = new URL(location.href);
      url.searchParams.delete('pack');
      history.replaceState(null, '', url.pathname + url.search + url.hash);
    } catch (e) { /* old browser: leave the URL */ }
  }
  // Warm up Razorpay once the page is idle so the checkout opens instantly.
  window.addEventListener('load', function () { setTimeout(function () { razorpayReady().catch(function () {}); }, 1500); });
})();
