/**
 * Debounced auto-submit for <select data-autosubmit> elements (role/status pickers whose
 * form submits immediately on change). Plain onchange="this.form.submit()" breaks keyboard
 * use: in Chrome/Edge/Safari, arrow-keying through a focused-but-closed <select> fires
 * 'change' on every keypress (not just on commit), so the page would navigate away before a
 * keyboard user could even reach the option they wanted. This debounces rapid changes and
 * flushes immediately on blur, so mouse users still feel instant and keyboard users can
 * arrow through freely without spurious submits.
 */
(function () {
    'use strict';
    var DEBOUNCE_MS = 500;

    document.querySelectorAll('select[data-autosubmit]').forEach(function (select) {
        var timer = null;

        function flush() {
            if (timer) { clearTimeout(timer); timer = null; }
            if (!select.form) return; // not inside a form: nothing to submit (it used to throw)
            // requestSubmit() (not submit()) so the 'submit' event fires — csrf.js injects the
            // hidden _csrf field from that event, so form.submit() sent POST forms (e.g. the
            // team role picker) without a token and the server answered 403 Access Denied.
            if (typeof select.form.requestSubmit === 'function') select.form.requestSubmit();
            else select.form.submit();
        }

        select.addEventListener('change', function () {
            if (timer) clearTimeout(timer);
            timer = setTimeout(flush, DEBOUNCE_MS);
        });

        select.addEventListener('blur', function () {
            if (timer) flush();
        });
    });
})();
