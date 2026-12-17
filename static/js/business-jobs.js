/* Jobs (recruiter): the job form's question picker, the pipeline's bulk select and copy-link. */
(function () {
  'use strict';

  // ── Question picker (business-job-form.ftl) ──
  var pick = document.getElementById('qPick');
  if (pick) {
    var filter = document.getElementById('qFilter');
    var count = document.getElementById('qCount');
    var items = Array.prototype.slice.call(pick.querySelectorAll('.jb-qpick-item'));
    var update = function () {
      var n = pick.querySelectorAll('input:checked').length;
      if (count) count.textContent = n + ' selected';
    };
    if (filter) {
      filter.addEventListener('input', function () {
        var q = filter.value.trim().toLowerCase();
        items.forEach(function (it) { it.hidden = q && (it.getAttribute('data-text') || '').indexOf(q) === -1; });
      });
    }
    var sel = document.getElementById('qSelectVisible');
    if (sel) sel.addEventListener('click', function () {
      items.forEach(function (it) { if (!it.hidden) it.querySelector('input').checked = true; });
      update();
    });
    var clr = document.getElementById('qClear');
    if (clr) clr.addEventListener('click', function () {
      items.forEach(function (it) { it.querySelector('input').checked = false; });
      update();
    });
    pick.addEventListener('change', update);
    update();
  }

  // ── Bulk select (business-job-detail.ftl) ──
  var all = document.getElementById('selAll');
  var boxes = Array.prototype.slice.call(document.querySelectorAll('.jb-sel'));
  var bulkCount = document.getElementById('bulkCount');
  var bulkBtns = Array.prototype.slice.call(document.querySelectorAll('[data-bulk]'));
  function refreshBulk() {
    var n = boxes.filter(function (b) { return b.checked; }).length;
    if (bulkCount) bulkCount.textContent = n + ' selected';
    bulkBtns.forEach(function (b) { b.disabled = n === 0; });
  }
  if (all) all.addEventListener('change', function () { boxes.forEach(function (b) { b.checked = all.checked; }); refreshBulk(); });
  boxes.forEach(function (b) { b.addEventListener('change', refreshBulk); });
  if (boxes.length) refreshBulk();
  var bulkForm = document.getElementById('bulkForm');
  // "Not selected" asks first through the site's dialog (data-confirm on the button, confirm-dialog.js).

  // ── Copy share link ──
  Array.prototype.forEach.call(document.querySelectorAll('[data-copy]'), function (btn) {
    btn.addEventListener('click', function () {
      var input = document.querySelector(btn.getAttribute('data-copy'));
      if (!input) return;
      // The label is kept once: a second click inside 1.5 s saved "Copied" as the label to restore, and the
      // button said "Copied" for good.
      var done = function () {
        if (!btn.dataset.label) btn.dataset.label = btn.innerHTML;
        btn.textContent = 'Copied';
        clearTimeout(btn._copyTimer);
        btn._copyTimer = setTimeout(function () { btn.innerHTML = btn.dataset.label; }, 1500);
      };
      if (navigator.clipboard) navigator.clipboard.writeText(input.value).then(done, function () { input.select(); });
      else { input.select(); try { document.execCommand('copy'); done(); } catch (e) { /* noop */ } }
    });
  });

  // Esc closes the candidate drawer.
  var drawerClose = document.querySelector('.jb-drawer-backdrop');
  // Not while typing (a private note in the drawer was lost to one Esc) or with a dialog open on top.
  if (drawerClose) document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    var t = e.target;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    if (document.querySelector('dialog[open]')) return;
    location.href = drawerClose.getAttribute('href');
  });
})();

/* Screening questions builder (business-job-form.ftl). Every row always posts all of its fields (hidden ones
 * stay enabled) so the parallel arrays sqText / sqType / sqRequired / sqMin / sqMax / sqOptions / sqAccept line up. */
(function () {
  'use strict';
  var list = document.getElementById('sqList');
  var tpl = document.getElementById('sqTemplate');
  if (!list || !tpl) return;

  function sync(row) {
    var type = row.querySelector('[data-sq-type]').value;
    Array.prototype.forEach.call(row.querySelectorAll('[data-sq-for]'), function (el) {
      el.hidden = el.getAttribute('data-sq-for') !== type;
    });
  }
  function wire(row) {
    row.querySelector('[data-sq-type]').addEventListener('change', function () { sync(row); });
    row.querySelector('[data-sq-remove]').addEventListener('click', function () { row.remove(); });
    sync(row);
  }
  function add(q) {
    var row = tpl.content.firstElementChild.cloneNode(true);
    if (q) {
      row.querySelector('[name=sqText]').value = q.text || '';
      row.querySelector('[name=sqType]').value = q.type || 'YES_NO';
      if (q.required) row.querySelector('[name=sqRequired]').value = q.required;
      if (q.min != null) row.querySelector('[name=sqMin]').value = q.min;
      if (q.max != null) row.querySelector('[name=sqMax]').value = q.max;
      if (q.options) row.querySelector('[name=sqOptions]').value = q.options;
    }
    list.appendChild(row);
    wire(row);
    return row;
  }
  Array.prototype.forEach.call(list.querySelectorAll('[data-sq]'), wire);

  var addBtn = document.getElementById('sqAdd');
  if (addBtn) addBtn.addEventListener('click', function () { add().querySelector('[name=sqText]').focus(); });

  // Naukri-style suggestions from what the recruiter already typed.
  var suggest = document.getElementById('sqSuggest');
  if (suggest) suggest.addEventListener('click', function () {
    var val = function (id) { var el = document.getElementById(id); return el ? el.value.trim() : ''; };
    var have = Array.prototype.map.call(list.querySelectorAll('[name=sqText]'), function (i) { return i.value.trim().toLowerCase(); });
    var push = function (q) { if (have.indexOf(q.text.toLowerCase()) === -1) { add(q); have.push(q.text.toLowerCase()); } };
    var expMin = parseInt(val('jExpMin'), 10);
    if (expMin > 0) push({ text: 'How many years of relevant work experience do you have?', type: 'NUMBER', min: expMin });
    val('jMust').split(',').map(function (s) { return s.trim(); }).filter(Boolean).slice(0, 3).forEach(function (skill) {
      push({ text: 'Have you worked with ' + skill + '?', type: 'YES_NO', required: 'YES' });
    });
    var mode = val('jMode');
    var loc = val('jLocation');
    if (loc && mode !== 'REMOTE') push({ text: 'Are you willing to work from ' + loc + '?', type: 'YES_NO', required: 'YES' });
    var edu = document.getElementById('jEdu');
    if (edu && edu.value && edu.value !== 'ANY') {
      var phrase = { TENTH: 'class 10', TWELFTH: 'class 12', DIPLOMA: 'a diploma', GRADUATE: 'a graduate degree',
        POSTGRADUATE: 'a post-graduate degree', DOCTORATE: 'a doctorate' }[edu.value] || 'the required education';
      push({ text: 'Have you completed ' + phrase + (val('jEduDetails') ? ' (' + val('jEduDetails') + ')' : '') + '?', type: 'YES_NO', required: 'YES' });
    }
    push({ text: 'What is your notice period (days)?', type: 'NUMBER' });
  });
})();

/* AI question pool (business-job-form.ftl Step 2): source toggle, and live progress while AI writes the
 * questions (reloads the form once they're ready or it failed). */
(function () {
  'use strict';
  var radios = document.querySelectorAll('[data-source]');
  function syncSource() {
    var picked = document.querySelector('[data-source]:checked');
    var v = picked ? picked.value : 'AI';
    Array.prototype.forEach.call(document.querySelectorAll('[data-source-panel]'), function (el) {
      el.hidden = el.getAttribute('data-source-panel') !== v;
    });
  }
  Array.prototype.forEach.call(radios, function (r) { r.addEventListener('change', syncSource); });

  var panel = document.getElementById('poolPanel');
  if (!panel || panel.getAttribute('data-status') !== 'GENERATING' || !panel.getAttribute('data-status-url')) return;
  var url = panel.getAttribute('data-status-url');
  var progress = panel.querySelector('[data-pool-progress]');
  var bar = panel.querySelector('.jb-progress span');
  var tries = 0;
  // Don't reload: the recruiter may be editing the rest of the form meanwhile.
  function done(s) {
    panel.textContent = '';
    var p = document.createElement('p');
    p.className = 'jb-pool-title';
    var reviewUrl = url.replace('/api/business/jobs/', '/business/jobs/').replace(/\/ai-pool$/, '/questions');
    if (s.status === 'READY') {
      p.innerHTML = '<i class="fa-solid fa-circle-check jb-ok" aria-hidden="true"></i> ';
      p.appendChild(document.createTextNode(s.generated + ' questions ready · each candidate gets ' + s.draw + ' at random'));
      var a = document.createElement('a');
      a.href = reviewUrl; a.textContent = 'Review the questions';
      var m = document.createElement('p'); m.className = 'jb-muted'; m.appendChild(a);
      panel.appendChild(p); panel.appendChild(m);
      var draw = document.getElementById('jDraw');
      if (draw && (!draw.value || draw.value === '0')) draw.value = s.draw;
    } else {
      p.innerHTML = '<i class="fa-solid fa-circle-exclamation jb-bad" aria-hidden="true"></i> ';
      p.appendChild(document.createTextNode(s.error || 'AI couldn’t write the questions.'));
      var b = document.createElement('button');
      b.type = 'submit'; b.name = 'action'; b.value = 'regenerate'; b.className = 'jb-btn jb-btn--sm'; b.textContent = 'Save and try again';
      panel.appendChild(p); panel.appendChild(b);
    }
    panel.setAttribute('data-status', s.status);
  }
  function poll() {
    if (++tries > 150) return; // ~10 minutes
    fetch(url, { credentials: 'same-origin', headers: { Accept: 'application/json' } })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (s) {
        if (!s) return setTimeout(poll, 6000);
        if (s.status !== 'GENERATING') { done(s); return; }
        if (progress) progress.textContent = s.generated + ' of ' + s.target;
        if (bar && s.target) bar.style.width = Math.round(s.generated * 100 / s.target) + '%';
        setTimeout(poll, 4000);
      })
      .catch(function () { setTimeout(poll, 8000); });
  }
  setTimeout(poll, 3000);
})();

/* Job form as steps (business-job-form.ftl, drafts only): one step at a time with a step bar, Back / Next,
 * and Save draft on every step. It is still one form, so saving keeps every step's answers; the server
 * brings the recruiter back to the step they were on (wizardStep). */
(function () {
  'use strict';
  var form = document.querySelector('form[data-wizard]');
  if (!form) return;
  var sections = Array.prototype.slice.call(form.querySelectorAll('[data-step]'));
  if (!sections.length) return;
  var steps = [];
  sections.forEach(function (s) {
    var n = parseInt(s.getAttribute('data-step'), 10);
    if (steps.indexOf(n) === -1) steps.push(n);
  });
  steps.sort(function (a, b) { return a - b; });
  var titles = {};
  sections.forEach(function (s) { var n = parseInt(s.getAttribute('data-step'), 10); if (!titles[n]) titles[n] = s.getAttribute('data-step-title'); });
  var hidden = document.getElementById('wizardStep');
  var current = parseInt(form.getAttribute('data-start-step') || '1', 10);
  if (steps.indexOf(current) === -1) current = steps[0];

  // Step bar
  var bar = document.createElement('ol');
  bar.className = 'jb-stepper';
  bar.setAttribute('aria-label', 'Steps');
  steps.forEach(function (n, i) {
    var li = document.createElement('li');
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'jb-stepper-btn';
    b.setAttribute('data-go', String(n));
    b.innerHTML = '<span class="jb-stepper-num">' + (i + 1) + '</span><span class="jb-stepper-label"></span>';
    b.querySelector('.jb-stepper-label').textContent = titles[n];
    b.addEventListener('click', function () { go(n); });
    li.appendChild(b);
    bar.appendChild(li);
  });
  form.insertBefore(bar, sections[0]);

  // Back / Next in the action bar
  var actions = form.querySelector('.jb-sticky-actions');
  var publish = actions ? actions.querySelector('button[value=publish]') : null;
  var back = document.createElement('button');
  back.type = 'button';
  back.className = 'jb-btn';
  back.innerHTML = '<i class="fa-solid fa-arrow-left" aria-hidden="true"></i> Back';
  var next = document.createElement('button');
  next.type = 'button';
  next.className = 'jb-btn jb-btn--primary';
  next.innerHTML = 'Next <i class="fa-solid fa-arrow-right" aria-hidden="true"></i>';
  if (actions) {
    actions.insertBefore(back, actions.firstChild);
    actions.appendChild(next);
  }
  back.addEventListener('click', function () { var i = steps.indexOf(current); if (i > 0) go(steps[i - 1]); });
  next.addEventListener('click', function () {
    if (!stepOk()) return;
    var i = steps.indexOf(current);
    if (i < steps.length - 1) go(steps[i + 1]);
  });

  // The fields each step really needs before moving on (the server checks everything again on save).
  function stepOk() {
    var missing = null;
    sections.forEach(function (s) {
      if (parseInt(s.getAttribute('data-step'), 10) !== current || missing) return;
      Array.prototype.forEach.call(s.querySelectorAll('[data-required]'), function (f) {
        if (!missing && !String(f.value || '').trim()) missing = f;
      });
    });
    if (missing) {
      missing.setAttribute('aria-invalid', 'true');
      missing.focus();
      var label = form.querySelector('label[for="' + missing.id + '"]');
      if (window.IqToast) window.IqToast.show('Please fill in: ' + (label ? label.textContent.trim() : 'this field'), 'error');
      return false;
    }
    return true;
  }

  function go(n) {
    current = n;
    if (hidden) hidden.value = String(n);
    sections.forEach(function (s) { s.hidden = parseInt(s.getAttribute('data-step'), 10) !== n; });
    Array.prototype.forEach.call(bar.querySelectorAll('[data-go]'), function (b) {
      var m = parseInt(b.getAttribute('data-go'), 10);
      b.classList.toggle('is-on', m === n);
      b.classList.toggle('is-done', steps.indexOf(m) < steps.indexOf(n));
      if (m === n) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current');
    });
    var last = steps.indexOf(n) === steps.length - 1;
    back.hidden = steps.indexOf(n) === 0;
    next.hidden = last;
    if (publish) publish.hidden = !last;
    try { bar.scrollIntoView({ block: 'start', behavior: 'smooth' }); } catch (e) { /* noop */ }
  }

  // A link to #assessment (or an error) opens the right step.
  if (location.hash === '#assessment') current = 5;
  go(current);
  window.scrollTo(0, 0);
})();
