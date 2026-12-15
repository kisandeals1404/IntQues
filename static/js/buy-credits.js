/* Out of credits, anywhere on the site: straight to buying them.
 *
 * Every endpoint that spends credits answers a short wallet with 402 { code: "NO_BALANCE", neededCredits, balance }.
 * This catches that on any same-origin fetch and goes to /buy-credits, which opens the right wallet (learner or
 * organisation) with the smallest pack that covers the shortfall picked and the Pay button ready, and comes back
 * to this page once paid (with ?topup=done, which shows a "Credits added" toast here).
 *
 * A page that handles the shortfall itself (the wallet's own Pro button) sets window.IqNoAutoTopup = true.
 * window.IqBuyCredits.go(needed, balance) does the same from code (a pre-check before calling the server).
 */
(function () {
  'use strict';

  function here() { return location.pathname + location.search + location.hash; }

  function go(needed, balance) {
    var short = Math.max(1, Math.round(Number(needed) || 0) - Math.max(0, Math.round(Number(balance) || 0)));
    location.href = '/buy-credits?need=' + short + '&next=' + encodeURIComponent(here());
  }
  window.IqBuyCredits = { go: go };

  var nativeFetch = window.fetch;
  if (nativeFetch) {
    window.fetch = function (input, init) {
      return nativeFetch.apply(this, arguments).then(function (res) {
        if (res.status !== 402 || window.IqNoAutoTopup) return res;
        var url = typeof input === 'string' ? input : (input && input.url) || '';
        try { if (new URL(url, location.href).origin !== location.origin) return res; } catch (e) { return res; }
        return res.clone().json().then(function (body) {
          if (!body || body.code !== 'NO_BALANCE') return res;
          go(body.neededCredits, body.balance);
          // Leaving the page: hold the caller (no error flash). If something keeps us here (a "leave this page?"
          // prompt that was refused), hand the response back after a moment so the page can show its message.
          return new Promise(function (resolve) { setTimeout(function () { resolve(res); }, 4000); });
        }, function () { return res; });
      });
    };
  }

  // Back from buying credits for something on this page.
  if (/[?&]topup=done\b/.test(location.search)) {
    var announce = function () {
      if (window.IqToast) IqToast.show('Credits added to your wallet. You can carry on.', 'success');
    };
    if (document.readyState === 'complete') announce(); else window.addEventListener('load', announce);
    try {
      var u = new URL(location.href);
      u.searchParams.delete('topup');
      history.replaceState(history.state, '', u.pathname + u.search + u.hash);
    } catch (e) { /* old browser: leave the URL */ }
  }
})();
