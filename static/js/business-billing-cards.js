/* Small read-only billing cards: assignment "Credits spent" and wallet "Runway". */
(function () {
  'use strict';
  function n(v) { return Number(v || 0); }
  function fmt(v) { v = n(v); return v.toLocaleString('en-IN', { maximumFractionDigits: 2 }) + ' credit' + (v === 1 ? '' : 's'); }
  function row(l, v) { return '<div class="iva-est-row"><span>' + l + '</span><strong>' + v + '</strong></div>'; }
  function load(el, render) {
    fetch(el.getAttribute('data-url'), { credentials: 'same-origin', headers: { 'Accept': 'application/json' } })
      .then(function (r) { if (!r.ok) throw new Error(); return r.json(); })
      .then(function (j) { el.innerHTML = render(j); })
      .catch(function () { el.textContent = 'Not available right now.'; });
  }
  var spend = document.getElementById('asnSpend');
  if (spend) load(spend, function (j) {
    return row('Assignment fees charged', fmt(j.assignFeeCharged)) + row('Assignment fees returned', fmt(j.assignFeeRefunded)) +
      row('Interviews charged', fmt(j.interviewCharged)) + row('Interviews returned', fmt(j.interviewRefunded)) +
      '<div class="iva-est-row iva-est-total"><span>Net spent</span><strong>' + fmt(j.net) + '</strong></div>' +
      row('Started', n(j.started)) + row('Not started yet', n(j.notStarted));
  });
  var run = document.getElementById('walletRunway');
  if (run) load(run, function (j) {
    var parts = (j.lengths || []).map(function (l) { return '<strong>' + n(l.interviews) + '</strong> ' + n(l.minutes) + '-minute'; });
    var h = '<p class="pw-meta" style="margin:0">At today\'s rate your balance covers about ' +
      (parts.length > 1 ? parts.slice(0, -1).join(', ') + ' or ' + parts[parts.length - 1] : parts.join('')) + ' AI interviews.</p>';
    if (j.lowBalance) h += '<div class="admin-alert admin-alert-error" role="alert" style="margin:10px 0 0"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i> <span>Your balance is running low. <a href="#add-money">Buy credits &rarr;</a></span></div>';
    return h;
  });
})();
