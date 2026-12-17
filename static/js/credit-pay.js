/**
 * "Pay from wallet" buttons (job posts, featured jobs): <button data-credit-pay="/api/..." data-success="/next"
 * data-error="#errEl" data-confirm="Pay 1,499 credits from your wallet?">. Posts once per tap with a request id, follows
 * data-success when paid, and on 402 (not enough in the wallet) offers the top-up packs (data-topup, default
 * /business/wallet#add-money). The fetch carries the CSRF token via csrf.js.
 *
 * With data-result="job-post|job-renew|job-feature" and data-job="<id>" the outcome gets its own page: paid -> /payment/success
 * (which carries on to data-success), a server fault or lost connection -> /payment/failed with Try again. A refused
 * request (400/409: the job is closed, the plan is gone) and a short wallet (402) stay on this page, as before.
 */
(function () {
  'use strict';
  function newId() {
    return window.crypto && crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + '-' + Math.random().toString(16).slice(2, 10);
  }
  function fmt(n) { n = Number(n); return n.toLocaleString('en-IN', { maximumFractionDigits: 0 }) + (n === 1 ? ' credit' : ' credits'); }
  function show(el, html) { if (!el) return; el.innerHTML = html; el.hidden = false; }
  function esc(t) { var d = document.createElement('div'); d.textContent = t; return d.innerHTML; }

  // The request id outlives the page: Try again from the failure page is a fresh load, and a purchase whose answer was
  // lost on the way must stay the same request, or it could be made twice.
  function reqKey(btn) { return 'iqPayReq:' + btn.getAttribute('data-credit-pay'); }
  function requestIdFor(btn) {
    if (btn.dataset.requestId) return btn.dataset.requestId;
    var id = null;
    try { id = sessionStorage.getItem(reqKey(btn)); } catch (e) { /* storage blocked: in-memory only */ }
    if (!id) { id = newId(); try { sessionStorage.setItem(reqKey(btn), id); } catch (e) { /* storage blocked */ } }
    btn.dataset.requestId = id;
    return id;
  }
  function forgetRequestId(btn) {
    delete btn.dataset.requestId;
    try { sessionStorage.removeItem(reqKey(btn)); } catch (e) { /* storage blocked */ }
  }
  function resultUrl(btn, page, code) {
    var kind = btn.getAttribute('data-result'), job = btn.getAttribute('data-job');
    if (!kind || !job) return null;
    var next = page === 'success' ? btn.getAttribute('data-success') : null;
    return '/payment/' + page + '?kind=' + encodeURIComponent(kind) + '&job=' + encodeURIComponent(job) +
      (code ? '&code=' + code : '') + (next ? '&next=' + encodeURIComponent(next) : '');
  }

  function pay(btn) {
    var err = document.querySelector(btn.getAttribute('data-error') || '#creditPayError');
    var topup = btn.getAttribute('data-topup') || '/buy-credits';
    var requestId = requestIdFor(btn);
    btn.disabled = true;
    if (err) err.hidden = true;
    fetch(btn.getAttribute('data-credit-pay'), {
      method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ requestId: requestId })
    })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (b) { return { ok: r.ok, status: r.status, body: b }; }); })
      .then(function (res) {
        if (res.ok) {
          forgetRequestId(btn);
          location.href = resultUrl(btn, 'success') || btn.getAttribute('data-success') || location.pathname;
          return;
        }
        btn.disabled = false;
        // A server fault leaves it unknown whether it went through: keep the request id, show the failure page.
        var failed = res.status >= 500 ? resultUrl(btn, 'failed', 'gateway') : null;
        if (failed) { location.replace(failed); return; }
        forgetRequestId(btn);
        if (res.status === 402) {
          // Straight to buying the credits it needs, then back here (buy-credits.js).
          if (window.IqBuyCredits) { btn.disabled = true; IqBuyCredits.go(res.body.neededCredits, res.body.balance); return; }
          show(err, 'This needs ' + fmt(res.body.neededCredits) + ' and your wallet has ' + fmt(res.body.balance)
            + '. <a href="' + topup + '">Buy credits</a>, then come back.');
        } else {
          show(err, esc(res.body.message || 'Something went wrong. Please try again.'));
        }
      })
      .catch(function () {
        btn.disabled = false;
        var failed = resultUrl(btn, 'failed', 'network');
        if (failed) { location.replace(failed); return; }
        show(err, 'Check your connection and try again.');
      });
  }

  document.addEventListener('click', function (e) {
    var btn = e.target.closest && e.target.closest('[data-credit-pay]');
    if (!btn || btn.disabled) return;
    e.preventDefault();
    var text = btn.getAttribute('data-confirm');
    if (!text) { pay(btn); return; }
    if (window.IntQuesConfirm) {
      IntQuesConfirm.show({ title: 'Pay from your wallet?', body: text, confirmText: 'Pay' }).then(function (ok) { if (ok) pay(btn); });
    } else {
      show(document.querySelector(btn.getAttribute('data-error') || '#creditPayError'), 'Please reload the page and try again.');
    }
  });
})();
