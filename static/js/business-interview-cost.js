/* AI interview form: live cost estimate, email file upload, confirm-before-send. */
(function () {
  'use strict';
  var form = document.getElementById('ivaForm');
  if (!form) return;
  var box = document.getElementById('ivaEmails');
  var panel = document.getElementById('ivaEstimate');
  var fileInput = document.getElementById('ivaEmailFile');
  var fileMsg = document.getElementById('ivaFileMsg');
  var last = null, timer = null, seq = 0, confirmed = false;

  function n(v) { return Number(v || 0); }
  function fmt(v) { v = n(v); return v.toLocaleString('en-IN', { maximumFractionDigits: 2 }) + ' credit' + (v === 1 ? '' : 's'); }
  function esc(s) { var d = document.createElement('div'); d.textContent = String(s); return d.innerHTML; }

  function payload() {
    var d = form.querySelector('input[name="durationMin"]:checked');
    var groups = [].map.call(form.querySelectorAll('input[name="studentGroupIds"]:checked'), function (c) { return Number(c.value) || c.value; });
    var seen = {}, emails = [];
    ((box && box.value) || '').split(/[\s,;]+/).forEach(function (e) {
      e = e.trim().toLowerCase();
      if (e.indexOf('@') > 0 && !seen[e]) { seen[e] = 1; emails.push(e); }
    });
    var m = form.querySelector('[name="modelId"]');
    return { durationMin: d ? Number(d.value) : 10, assigneeEmails: emails, studentGroupIds: groups, modelId: m && m.value ? m.value : null };
  }

  function render(e) {
    if (!panel) return;
    if (!e) { panel.hidden = true; return; }
    panel.hidden = false;
    var h = '<div class="iva-est-row"><span>Candidates</span><strong>' + n(e.candidates) + '</strong></div>';
    if (n(e.candidates) > 0) {
      h += '<div class="iva-est-row"><span>Assignment fee (' + fmt(e.assignFeePerCandidate) + ' each)</span><strong>' + fmt(e.assignFeeTotal) + ' now</strong></div>';
      h += '<div class="iva-est-row"><span>Interview, ' + n(e.durationMin) + ' min (' + fmt(e.interviewPerCandidate) + ' each, only when they start)</span><strong>' + fmt(n(e.interviewPerCandidate) * n(e.candidates)) + ' if all start</strong></div>';
      h += '<div class="iva-est-row iva-est-total"><span>Total if everyone starts</span><strong>' + fmt(n(e.assignFeeTotal) + n(e.interviewsIfAllStart)) + '</strong></div>';
    }
    h += '<div class="iva-est-row"><span>Your wallet</span><strong>' + fmt(e.balance) + '</strong></div>';
    if (n(e.candidates) > 0) {
      if (n(e.shortfall) > 0) {
        h += '<div class="admin-alert admin-alert-error" role="alert" style="margin:10px 0 0"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i> <span>You are short by ' + fmt(e.shortfall) +
             '. Your balance covers about ' + n(e.candidatesAffordable) + ' of ' + n(e.candidates) + ' candidates. <a href="/buy-credits?need=' + Math.ceil(n(e.shortfall)) + '" target="_blank" rel="noopener">Add credits &rarr;</a></span></div>';
      } else {
        h += '<p class="asn-hint" style="margin:8px 0 0">Your balance covers all ' + n(e.candidates) + ' candidates.</p>';
      }
    }
    panel.innerHTML = h;
  }

  function fetchEstimate() {
    var my = ++seq, p = payload();
    if (!p.assigneeEmails.length && !p.studentGroupIds.length) { last = null; render(null); return Promise.resolve(null); }
    return fetch('/api/business/interviews/estimate', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
      body: JSON.stringify(p)
    }).then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
      .then(function (res) {
        if (my !== seq) return last;
        if (!res.ok) { last = null; if (panel) { panel.hidden = false; panel.textContent = (res.j && res.j.error) || 'Could not work out the cost right now.'; } return null; }
        last = res.j; render(last); return last;
      }).catch(function () { if (my === seq) { last = null; if (panel) { panel.hidden = false; panel.textContent = 'Could not work out the cost right now.'; } } return null; });
  }

  function schedule() { clearTimeout(timer); timer = setTimeout(fetchEstimate, 350); }
  if (box) box.addEventListener('input', schedule);
  form.addEventListener('change', function (e) {
    var t = e.target;
    if (t && (t.name === 'durationMin' || t.name === 'studentGroupIds' || t.name === 'modelId')) schedule();
  });

  if (fileInput) {
    fileInput.addEventListener('change', function () {
      var f = fileInput.files && fileInput.files[0];
      if (!f) return;
      var fd = new FormData(); fd.append('file', f);
      fileMsg.textContent = 'Reading file...';
      fetch('/api/business/interviews/assignees/parse', { method: 'POST', credentials: 'same-origin', body: fd })
        .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
        .then(function (res) {
          if (!res.ok) { fileMsg.textContent = (res.j && res.j.error) || 'Could not read that file.'; return; }
          var emails = res.j.emails || [], bad = res.j.invalid || [];
          if (emails.length) {
            var cur = box.value.replace(/\s+$/, '');
            box.value = (cur ? cur + '\n' : '') + emails.join('\n');
          }
          var msg = 'Added ' + emails.length + ' email' + (emails.length === 1 ? '' : 's') + '.';
          if (bad.length) msg += ' Skipped ' + bad.length + ' that did not look like emails: ' + bad.slice(0, 10).join(', ') + (bad.length > 10 ? ', ...' : '');
          fileMsg.textContent = msg;
          schedule();
        })
        .catch(function () { fileMsg.textContent = 'Could not read that file.'; })
        .then(function () { fileInput.value = ''; });
    });
  }

  form.addEventListener('submit', function (ev) {
    if (confirmed) return;
    var p = payload();
    if (!p.assigneeEmails.length && !p.studentGroupIds.length) return; // let server validate
    ev.preventDefault();
    var submitter = ev.submitter;
    fetchEstimate().then(function (e) {
      var body = e
        ? 'This will send the interview to ' + n(e.candidates) + ' candidate' + (n(e.candidates) === 1 ? '' : 's') + ' and take ' + fmt(e.assignFeeTotal) + ' from your wallet now. Interview minutes (up to ' + fmt(e.interviewsIfAllStart) + ') are only taken as candidates start. Balance after sending: ' + fmt(n(e.balance) - n(e.assignFeeTotal)) + '.' +
          (n(e.shortfall) > 0 ? ' Your balance does not cover everyone, so some candidates may not be able to start.' : '')
        : 'Send this AI interview now?';
      var go = function () { confirmed = true; if (form.requestSubmit && submitter) form.requestSubmit(submitter); else form.submit(); };
      if (window.IntQuesConfirm) {
        window.IntQuesConfirm.show({ title: 'Send AI interview?', body: body, confirmText: 'Send' }).then(function (ok) { if (ok) go(); });
      } else { go(); }
    });
  });

  fetchEstimate();
})();
