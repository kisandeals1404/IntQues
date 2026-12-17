/* Job apply form (job-detail.ftl). Validates the name, resume and screening answers the same way the server
 * does (JobApplicationService), sends a per-browser device id (only shown to the recruiter as a "possible
 * duplicate" hint), runs the Turnstile check, then posts everything as multipart (the resume file travels with it). */
(function () {
  'use strict';
  var form = document.getElementById('applyForm');
  if (!form) return;

  var errEl = document.getElementById('applyError');
  var btn = document.getElementById('applyBtn');
  var file = document.getElementById('aResumeFile');
  var MAX_KB = parseInt(form.getAttribute('data-max-kb') || '5120', 10);
  var MAX_BYTES = MAX_KB * 1024;

  function sizeText(kb) {
    return kb >= 1024 ? (Math.round(kb / 102.4) / 10) + ' MB' : Math.round(kb) + ' KB';
  }

  // Why a picked file can't be sent, or null. Any case: "Resume.Pdf" or "CV.Docx" from a phone was refused before.
  function fileProblem(f) {
    if (!/\.(pdf|docx?)$/i.test(f.name)) return 'Upload your resume as a PDF, DOC or DOCX file.';
    if (f.size === 0) return 'That file is empty. Pick your resume again.';
    if (f.size > MAX_BYTES) {
      return 'That file is ' + sizeText(f.size / 1024) + '; resumes can be up to ' + sizeText(MAX_KB)
        + '. Save it as a smaller PDF (in Word: File > Save As > PDF, "Minimum size") and upload that.';
    }
    return null;
  }

  // Say what's wrong as soon as the file is picked, not only on submit.
  if (file) {
    file.addEventListener('change', function () {
      var f = file.files && file.files[0];
      var bad = f && fileProblem(f);
      if (bad) { errEl.textContent = bad; file.setAttribute('aria-invalid', 'true'); }
      else if (f) { errEl.textContent = ''; file.removeAttribute('aria-invalid'); }
    });
  }

  function deviceId() {
    var key = 'iq_did';
    var id = null;
    try { id = localStorage.getItem(key); } catch (e) { /* storage blocked */ }
    if (!id) {
      var m = document.cookie.match(/(?:^|; )iq_did=([A-Za-z0-9_-]{16,64})/);
      id = m ? m[1] : null;
    }
    if (!id) {
      var bytes = new Uint8Array(16);
      (window.crypto || window.msCrypto).getRandomValues(bytes);
      id = Array.prototype.map.call(bytes, function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
    }
    try { localStorage.setItem(key, id); } catch (e) { /* noop */ }
    document.cookie = 'iq_did=' + id + '; path=/; max-age=' + (60 * 60 * 24 * 730) + '; SameSite=Lax' + (location.protocol === 'https:' ? '; Secure' : '');
    return id;
  }

  // Resume: IntQues resume or a file.
  function resumeSource() {
    var r = form.querySelector('input[name=resumeSource]:checked');
    return r ? r.value : 'upload';
  }
  Array.prototype.forEach.call(form.querySelectorAll('input[name=resumeSource]'), function (r) {
    r.addEventListener('change', function () { if (file) file.hidden = resumeSource() !== 'upload'; });
  });

  function fail(msg, field) {
    errEl.textContent = msg;
    if (field) {
      field.setAttribute('aria-invalid', 'true');
      try { field.focus(); field.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) { /* noop */ }
    }
  }

  function collectAnswers() {
    var answers = {};
    var missing = null;
    Array.prototype.forEach.call(form.querySelectorAll('[data-q]'), function (q) {
      var id = q.getAttribute('data-q');
      var val = '';
      var checked = q.querySelector('input[type=radio]:checked');
      if (checked) val = checked.value;
      else {
        var input = q.querySelector('input:not([type=radio]), select');
        if (input) val = input.value.trim();
      }
      if (!val && !missing) missing = q;
      answers[id] = val;
    });
    return { answers: answers, missing: missing };
  }

  // Must-have requirements (same rules as JobApplicationService.evaluateScreening): a candidate who
  // doesn't meet one can't apply, so say so on the spot and keep Apply disabled.
  function misses(q) {
    var checked = q.querySelector('input[type=radio]:checked');
    var input = q.querySelector('input:not([type=radio]), select');
    var val = checked ? checked.value : (input ? input.value.trim() : '');
    if (!val) return false;
    var type = q.getAttribute('data-type');
    if (type === 'YES_NO' && q.hasAttribute('data-required')) return val !== q.getAttribute('data-required');
    if (type === 'NUMBER') {
      var v = parseFloat(val.replace(/,/g, ''));
      if (isNaN(v)) return false;
      if (q.hasAttribute('data-min') && v < parseFloat(q.getAttribute('data-min'))) return true;
      if (q.hasAttribute('data-max') && v > parseFloat(q.getAttribute('data-max'))) return true;
    }
    if (type === 'CHOICE' && q.hasAttribute('data-accept')) {
      var opt = input && input.options[input.selectedIndex];
      return !(opt && opt.hasAttribute('data-ok'));
    }
    return false;
  }
  function checkRequirements() {
    var any = false;
    Array.prototype.forEach.call(form.querySelectorAll('[data-q]'), function (q) {
      var miss = misses(q);
      var note = q.querySelector('.jb-q-miss');
      if (note) note.hidden = !miss;
      q.classList.toggle('is-miss', miss);
      if (miss) any = true;
    });
    btn.disabled = any;
    return any;
  }
  form.addEventListener('change', checkRequirements);
  form.addEventListener('input', function (e) { if (e.target.closest('[data-q]')) checkRequirements(); });

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    errEl.textContent = '';
    Array.prototype.forEach.call(form.querySelectorAll('[aria-invalid]'), function (f) { f.removeAttribute('aria-invalid'); });
    var name = document.getElementById('aName');
    var consent = document.getElementById('aConsent');
    if (!name.value.trim() || name.value.trim().length < 2) return fail('Enter your full name.', name);
    var source = resumeSource();
    var picked = file && file.files && file.files[0];
    if (source === 'upload') {
      if (!picked) return fail('Attach your resume (PDF, DOC or DOCX).', file);
      // Any case: "Resume.Pdf" or "CV.Docx" from a phone was refused before.
      var bad = fileProblem(picked);
      if (bad) return fail(bad, file);
    }
    var qa = collectAnswers();
    if (qa.missing) return fail('Please answer: ' + qa.missing.querySelector('.jb-q-text').textContent, qa.missing.querySelector('input, select'));
    if (checkRequirements()) return fail('You don’t meet a must-have requirement for this job, so you can’t apply.');
    if (!consent.checked) return fail('Please agree to how your details are used.', consent);

    btn.disabled = true;
    var label = btn.innerHTML;
    btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> Applying…';
    var reset = function () { btn.disabled = false; btn.innerHTML = label; };
    var token = window.IqCaptcha ? window.IqCaptcha.getToken('applyCaptcha') : Promise.resolve('');
    token.then(function (t) {
      var fd = new FormData();
      var site = document.getElementById('aWebsite');
      fd.append('name', name.value.trim());
      fd.append('attachResume', source === 'intques' ? 'true' : 'false');
      fd.append('consent', 'true');
      fd.append('deviceId', deviceId());
      fd.append('captchaToken', t || '');
      fd.append('website', site ? site.value : '');
      fd.append('answers', JSON.stringify(qa.answers));
      if (source === 'upload' && picked) fd.append('resume', picked, picked.name);
      return fetch('/api/jobs/' + encodeURIComponent(form.getAttribute('data-slug')) + '/apply', {
        method: 'POST', credentials: 'same-origin', body: fd
      });
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) throw new Error(j.message || 'Something went wrong. Please try again.');
        if (window.iqTrack) iqTrack('job_apply', {});
        location.href = j.next || '/jobs/applications';
      });
    }).catch(function (err) {
      reset();
      fail(err && err.message ? err.message : 'Couldn’t reach the server. Check your connection and try again.');
    });
  });
})();

/* "Report this job" dialog (job-detail.ftl). */
(function () {
  'use strict';
  var dlg = document.getElementById('reportDialog');
  var openBtn = document.querySelector('[data-report-open]');
  if (!dlg || !openBtn) return;
  var form = document.getElementById('reportForm');
  var msg = document.getElementById('reportMsg');
  var send = document.getElementById('reportSend');
  openBtn.addEventListener('click', function () {
    msg.textContent = '';
    if (typeof dlg.showModal === 'function') dlg.showModal(); else dlg.setAttribute('open', '');
  });
  // Opened with a fallback (setAttribute) where showModal is missing, but closed with dlg.close(), which
  // is missing there too: the Close button threw and the dialog stayed up.
  function closeDlg() { if (typeof dlg.close === 'function') dlg.close(); else dlg.removeAttribute('open'); }
  dlg.querySelector('[data-report-close]').addEventListener('click', closeDlg);
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var reason = form.querySelector('input[name=reason]:checked');
    send.disabled = true;
    fetch('/api/jobs/' + encodeURIComponent(dlg.getAttribute('data-slug')) + '/report', {
      method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: reason ? reason.value : '', details: document.getElementById('reportDetails').value })
    }).then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { ok: r.ok, j: j }; }); })
      .then(function (res) {
        msg.textContent = res.j.message || (res.ok ? 'Thanks — our team will review this job.' : 'Something went wrong. Please try again.');
        if (res.ok) { openBtn.replaceWith(document.createTextNode('Reported. Thank you.')); setTimeout(closeDlg, 1500); }
        else send.disabled = false;
      })
      .catch(function () { msg.textContent = 'Couldn’t reach the server. Please try again.'; send.disabled = false; });
  });
})();

/* Save / unsave a job (job-detail.ftl). */
(function () {
  'use strict';
  var btn = document.querySelector('[data-save-job]');
  function say(m) { if (window.IqToast) IqToast.show(m, 'error'); else alert(m); }
  if (!btn) return;
  btn.addEventListener('click', function () {
    btn.disabled = true;
    fetch('/api/jobs/' + encodeURIComponent(btn.getAttribute('data-save-job')) + '/save', {
      method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: '{}'
    }).then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { ok: r.ok, j: j }; }); })
      .then(function (res) {
        btn.disabled = false;
        if (!res.ok) { say(res.j.message || 'Couldn’t save this job.'); return; }
        var on = !!res.j.saved;
        btn.setAttribute('aria-pressed', on ? 'true' : 'false');
        btn.querySelector('i').className = 'fa-' + (on ? 'solid' : 'regular') + ' fa-bookmark';
        btn.querySelector('span').textContent = on ? 'Saved' : 'Save';
      })
      // A dropped connection did nothing at all: the tap looked ignored.
      .catch(function () { btn.disabled = false; say('Couldn’t reach the server. Check your connection and try again.'); });
  });
})();
