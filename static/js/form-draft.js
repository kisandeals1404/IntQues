/*
 * Form drafts: long create/edit forms keep their unsaved work in this browser, so a closed tab, a crash or a
 * lost connection doesn't lose it.
 *
 *   <form data-draft="job-new">                 a new item: the draft comes back by itself, with a Discard link
 *   <form data-draft="job-42" data-draft-offer> an existing item: a banner offers Restore / Discard, so a stale
 *                                               draft never silently overwrites what's saved on the server
 *   <button data-draft-add="sqText">            clicked to add rows until there are as many sqText fields as saved
 *   <input data-draft-skip>                     never saved
 *
 * Drafts are per signed-in user (meta iq-draft-scope), last 14 days, and are wiped on sign-out (csrf.js).
 * A form posted the normal way drops its draft; a form a script sends calls IQFormDraft.clear(form) on success
 * (or form.reset()). Passwords, files and hidden fields are never saved.
 */
(function () {
    'use strict';
    var PREFIX = 'iq-form-draft:';
    var MAX_AGE = 14 * 24 * 3600 * 1000;
    var meta = document.querySelector('meta[name="iq-draft-scope"]');
    var scope = meta && meta.content;
    var store;
    try { store = window.localStorage; store.getItem('x'); } catch (e) { store = null; }

    function keyOf(form) { return PREFIX + scope + ':' + form.getAttribute('data-draft'); }

    function saved(el) {
        if (!el.name || el.hasAttribute('data-draft-skip')) return false;
        var t = (el.type || '').toLowerCase();
        return t !== 'password' && t !== 'file' && t !== 'hidden' && t !== 'submit' && t !== 'button' && t !== 'reset'
            && t !== 'image' && el.name !== '_csrf';
    }
    function isCheck(el) { return el.type === 'checkbox' || el.type === 'radio'; }
    function fields(form) { return Array.prototype.filter.call(form.elements, saved); }

    function snapshot(form) {
        return fields(form).map(function (el) {
            if (isCheck(el)) return { n: el.name, v: el.value, c: el.checked };
            if (el.multiple) return { n: el.name, m: Array.prototype.filter.call(el.options, function (o) { return o.selected; }).map(function (o) { return o.value; }) };
            return { n: el.name, v: el.value };
        });
    }
    function same(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

    function fire(el) {
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
    }

    /** Puts saved values back. Checkboxes a script adds later (a picker loading) are ticked as they appear. */
    function apply(form, data) {
        // Enough rows first: a saved form with 4 screening questions needs 4 rows to fill.
        form.querySelectorAll('[data-draft-add]').forEach(function (btn) {
            var name = btn.getAttribute('data-draft-add');
            var want = data.filter(function (d) { return d.n === name; }).length;
            for (var guard = 0; guard < 50 && form.querySelectorAll('[name="' + name + '"]').length < want; guard++) btn.click();
        });
        var queues = {}, checked = {};
        data.forEach(function (d) {
            if ('c' in d) { (checked[d.n] = checked[d.n] || {})[d.v] = d.c; }
            else (queues[d.n] = queues[d.n] || []).push(d);
        });
        fields(form).forEach(function (el) {
            if (isCheck(el)) {
                var states = checked[el.name];
                if (!states || !(el.value in states)) return;
                if (el.checked !== states[el.value]) { el.checked = states[el.value]; fire(el); }
                delete states[el.value];
                return;
            }
            var q = queues[el.name];
            var d = q && q.shift();
            if (!d) return;
            if (el.multiple && d.m) {
                Array.prototype.forEach.call(el.options, function (o) { o.selected = d.m.indexOf(o.value) >= 0; });
                fire(el);
            } else if (el.value !== d.v) {
                el.value = d.v;
                fire(el);
            }
        });
        // Ticks still owed to checkboxes that aren't on the page yet.
        var pending = Object.keys(checked).some(function (n) {
            return Object.keys(checked[n]).some(function (v) { return checked[n][v]; });
        });
        if (!pending || !window.MutationObserver) return;
        var obs = new MutationObserver(function () {
            fields(form).forEach(function (el) {
                var states = isCheck(el) && checked[el.name];
                if (states && states[el.value] && !el.checked) { el.checked = true; fire(el); delete states[el.value]; }
            });
        });
        obs.observe(form, { childList: true, subtree: true });
        setTimeout(function () { obs.disconnect(); }, 60000);
    }

    function ago(t) {
        var min = Math.round((Date.now() - t) / 60000);
        if (min < 1) return 'just now';
        if (min < 60) return min + (min === 1 ? ' minute ago' : ' minutes ago');
        var h = Math.round(min / 60);
        if (h < 24) return h + (h === 1 ? ' hour ago' : ' hours ago');
        var d = Math.round(h / 24);
        return d + (d === 1 ? ' day ago' : ' days ago');
    }

    function banner(form, text, buttons) {
        var box = document.createElement('div');
        box.className = 'iq-draft-banner';
        box.setAttribute('role', 'status');
        var icon = document.createElement('i');
        icon.className = 'fa-solid fa-clock-rotate-left';
        icon.setAttribute('aria-hidden', 'true');
        var msg = document.createElement('span');
        msg.className = 'iq-draft-banner-text';
        msg.textContent = text;
        box.appendChild(icon);
        box.appendChild(msg);
        buttons.forEach(function (b) {
            var btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'iq-draft-banner-btn' + (b.primary ? ' is-primary' : '');
            btn.textContent = b.label;
            btn.addEventListener('click', function () { b.run(); box.remove(); });
            box.appendChild(btn);
        });
        form.insertBefore(box, form.firstChild);
        return box;
    }

    function init(form) {
        if (form.__iqDraft) return;
        form.__iqDraft = true;
        var key = keyOf(form);
        var initial = snapshot(form);
        var paused = false, timer = null, box = null;

        function save() {
            timer = null;
            if (paused) return;
            var now = snapshot(form);
            try {
                if (same(now, initial)) store.removeItem(key);
                else store.setItem(key, JSON.stringify({ t: Date.now(), f: now }));
            } catch (e) { /* storage full: nothing to do */ }
        }
        function later() {
            if (paused) {             // typing past the banner: the new work wins
                paused = false;
                if (box) { box.remove(); box = null; }
            }
            if (timer) clearTimeout(timer);
            timer = setTimeout(save, 600);
        }
        function discard() {
            paused = false;
            store.removeItem(key);
        }

        var raw = store.getItem(key), draft = null;
        try { draft = raw && JSON.parse(raw); } catch (e) { draft = null; }
        if (draft && Array.isArray(draft.f) && !same(draft.f, initial)) {
            if (form.hasAttribute('data-draft-offer')) {
                paused = true;   // don't overwrite the saved draft before they choose
                box = banner(form, 'You have unsaved changes from ' + ago(draft.t) + '.', [
                    { label: 'Restore', primary: true, run: function () { paused = false; box = null; apply(form, draft.f); save(); } },
                    { label: 'Discard', run: function () { box = null; discard(); } }
                ]);
            } else {
                apply(form, draft.f);
                box = banner(form, 'We restored your unsaved work from ' + ago(draft.t) + '.', [
                    { label: 'Discard', run: function () { box = null; discard(); apply(form, initial); initial = snapshot(form); } }
                ]);
            }
        }

        form.addEventListener('input', later);
        form.addEventListener('change', later);
        form.addEventListener('reset', function () { if (timer) clearTimeout(timer); timer = null; store.removeItem(key); });
        // Posted the normal way: the page is leaving with the work, so the draft goes. A script that stops the
        // post calls IQFormDraft.clear(form) once its own request succeeds.
        form.addEventListener('submit', function (e) {
            setTimeout(function () {
                if (!e.defaultPrevented) { if (timer) clearTimeout(timer); timer = null; paused = true; store.removeItem(key); }
            }, 0);
        });
        // Leaving or switching away: write now rather than waiting for the timer.
        window.addEventListener('pagehide', function () { if (timer) { clearTimeout(timer); save(); } });
        document.addEventListener('visibilitychange', function () {
            if (document.visibilityState === 'hidden' && timer) { clearTimeout(timer); save(); }
        });
        form.__iqDraftClear = function () { if (timer) clearTimeout(timer); timer = null; store.removeItem(key); initial = snapshot(form); };
    }

    function prune() {
        try {
            for (var i = store.length - 1; i >= 0; i--) {
                var k = store.key(i);
                if (!k || k.indexOf(PREFIX) !== 0) continue;
                var d = null;
                try { d = JSON.parse(store.getItem(k)); } catch (e) { d = null; }
                if (!d || !d.t || Date.now() - d.t > MAX_AGE) store.removeItem(k);
            }
        } catch (e) { /* ignore */ }
    }

    window.IQFormDraft = {
        /** Drops a form's draft after a script sent it successfully. */
        clear: function (form) {
            if (form && form.__iqDraftClear) form.__iqDraftClear();
        },
        /** Starts drafts for a form added after the page loaded. */
        watch: function (form) { if (store && scope && form && form.hasAttribute('data-draft')) init(form); }
    };

    if (!store || !scope) return;
    function start() {
        prune();
        // After the page's own scripts have wired their listeners, so restored values reach them
        // (choosing a course loads its question picker, a question type shows its fields, ...).
        setTimeout(function () { document.querySelectorAll('form[data-draft]').forEach(init); }, 0);
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
    else start();
})();
