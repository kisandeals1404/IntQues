/**
 * Shared accessible confirm dialog — a drop-in replacement for native confirm() on
 * destructive actions (remove teammate, delete group, revoke invite, etc). Native confirm()
 * can't be styled, freezes the whole page/tab, and gives assistive tech no relation between
 * the dialog and the button that triggered it; this renders a real dialog, traps focus while
 * open (via focus-trap.js, which must be loaded alongside this file), and restores focus to
 * the trigger on close.
 *
 * Usage (replaces `if (!confirm('...')) return;`):
 *   IntQuesConfirm.show({
 *       title: 'Remove teammate?',
 *       body: 'They will lose access immediately. This cannot be undone.',
 *       confirmText: 'Remove',
 *       danger: true
 *   }).then(function (confirmed) {
 *       if (!confirmed) return;
 *       // proceed with the destructive action
 *   });
 */
(function (global) {
    'use strict';
    // Also loaded site-wide: a second copy would register the data-confirm submit handler twice.
    if (global.IntQuesConfirm) return;

    var overlay, modal, titleEl, bodyEl, confirmBtn, cancelBtn, releaseTrap, resolveFn;

    function ensureDom() {
        if (overlay) return;
        overlay = document.createElement('div');
        overlay.className = 'iq-confirm-overlay';
        overlay.innerHTML =
            '<div class="iq-confirm-modal" role="alertdialog" aria-modal="true" ' +
                 'aria-labelledby="iqConfirmTitle" aria-describedby="iqConfirmBody">' +
                '<h3 class="iq-confirm-title" id="iqConfirmTitle"></h3>' +
                '<p class="iq-confirm-body" id="iqConfirmBody"></p>' +
                '<div class="iq-confirm-actions">' +
                    '<button type="button" class="iq-confirm-cancel"></button>' +
                    '<button type="button" class="iq-confirm-confirm"></button>' +
                '</div>' +
            '</div>';
        document.body.appendChild(overlay);

        modal      = overlay.querySelector('.iq-confirm-modal');
        titleEl    = overlay.querySelector('.iq-confirm-title');
        bodyEl     = overlay.querySelector('.iq-confirm-body');
        cancelBtn  = overlay.querySelector('.iq-confirm-cancel');
        confirmBtn = overlay.querySelector('.iq-confirm-confirm');

        overlay.addEventListener('click', function (e) { if (e.target === overlay) close(false); });
        cancelBtn.addEventListener('click', function () { close(false); });
        confirmBtn.addEventListener('click', function () { close(true); });
        document.addEventListener('keydown', function (e) {
            if (e.key === 'Escape' && overlay.classList.contains('open')) close(false);
        });
    }

    function close(result) {
        overlay.classList.remove('open');
        if (releaseTrap) { releaseTrap(); releaseTrap = null; }
        if (resolveFn) { var resolve = resolveFn; resolveFn = null; resolve(result); }
    }

    function show(opts) {
        opts = opts || {};
        ensureDom();
        // A second dialog replacing an open one: settle the first as "cancel" rather than leave
        // its caller waiting forever on a promise that can never resolve.
        if (resolveFn) close(false);
        titleEl.textContent    = opts.title       || 'Are you sure?';
        bodyEl.textContent     = opts.body         || 'This action cannot be undone.';
        cancelBtn.textContent  = opts.cancelText   || 'Cancel';
        confirmBtn.textContent = opts.confirmText  || 'Confirm';
        confirmBtn.className   = 'iq-confirm-confirm' + (opts.danger ? ' iq-confirm-confirm--danger' : '');

        overlay.classList.add('open');
        // Trap first, focus second: the trap remembers the focused element as the one to return
        // to on close, and after confirmBtn.focus() that was the dialog's own (now hidden) button.
        if (global.IntQuesFocusTrap) releaseTrap = global.IntQuesFocusTrap.activate(modal);
        confirmBtn.focus();

        return new Promise(function (resolve) { resolveFn = resolve; });
    }

    /** Replaces window.prompt('Copy this:', text) when the clipboard is blocked: the text sits selected in a field to copy by hand. */
    function copyText(title, text) {
        var p = show({ title: title || 'Copy this', body: 'Select it and copy.', confirmText: 'Done', cancelText: 'Close' });
        var field = document.createElement('input');
        field.type = 'text'; field.readOnly = true; field.value = text;
        field.setAttribute('aria-label', title || 'Text to copy');
        field.style.cssText = 'display:block;width:100%;margin-top:10px;padding:8px 10px;border:1px solid #cbd5e1;border-radius:8px;font:inherit;box-sizing:border-box';
        bodyEl.appendChild(field);
        field.focus(); field.select();
        return p;
    }

    global.IntQuesConfirm = { show: show, copyText: copyText };

    /**
     * Delegated replacement for `<form onsubmit="return confirm('...')">`. Put the message
     * on the form as `data-confirm="..."` (optionally `data-confirm-title`, `data-confirm-text`,
     * `data-confirm-danger`) instead, and this intercepts the submit, shows the dialog, and
     * — only on confirmation — calls form.submit(), which (unlike a real user submit) does not
     * re-fire the 'submit' event, so there's no risk of a loop.
     */
    document.addEventListener('submit', function (e) {
        var form = e.target;
        if (!(form instanceof HTMLFormElement)) return;
        // The same on one submit button of a form with several (data-confirm on the <button>): only that action asks.
        var btn = e.submitter && e.submitter.hasAttribute && e.submitter.hasAttribute('data-confirm') ? e.submitter : null;
        var src = btn || (form.hasAttribute('data-confirm') ? form : null);
        if (!src) return;
        e.preventDefault();
        show({
            title:       src.getAttribute('data-confirm-title') || 'Are you sure?',
            body:        src.getAttribute('data-confirm'),
            confirmText: src.getAttribute('data-confirm-text') || 'Confirm',
            danger:      src.hasAttribute('data-confirm-danger')
        }).then(function (ok) {
            if (!ok) return;
            // form.submit() sends no submitter: carry the button's own name=value (which action it was).
            if (btn && btn.name) {
                var carry = document.createElement('input');
                carry.type = 'hidden'; carry.name = btn.name; carry.value = btn.value;
                form.appendChild(carry);
            }
            form.submit();
        });
    }, true);
})(window);
