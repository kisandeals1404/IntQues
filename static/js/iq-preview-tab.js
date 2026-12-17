/* Opens a real new browser tab for a client-side-only preview (draft content that hasn't
 * been saved yet, so there's no server URL to navigate to). Clones every stylesheet already
 * loaded on the current page into the new tab, so it renders identically in dev and prod
 * without this file needing to know about cdnBaseUrl/bundleAssets at all.
 *
 * window.IqPreviewTab.open({ title, subtitle, bodyHtml }) — bodyHtml is trusted, already-built
 * HTML (the caller is responsible for escaping any user-entered text within it, same as it
 * already had to do for the in-page modal version this replaces).
 *
 * Builds the full document as a Blob URL and passes it straight to window.open(url, ...)
 * rather than opening a blank window and document.write()-ing into it after the fact — some
 * popup blockers specifically flag that open('')-then-write pattern as ad-popup behavior and
 * silently kill it even when called synchronously from a real click, which is exactly what was
 * happening here. A concrete URL from the start doesn't trip that heuristic.
 */
(function () {
    'use strict';

    function esc(s) {
        var d = document.createElement('div');
        d.textContent = s == null ? '' : String(s);
        return d.innerHTML;
    }

    function open(opts) {
        var headLinks = Array.prototype.slice.call(document.querySelectorAll('link[rel="stylesheet"]'))
            .map(function (l) { return '<link rel="stylesheet" href="' + l.href + '">'; })
            .join('\n');

        var title = esc(opts.title || 'Preview');
        var subtitle = opts.subtitle ? '<p>' + esc(opts.subtitle) + '</p>' : '';

        var html =
            '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
            '<meta name="viewport" content="width=device-width, initial-scale=1">' +
            '<title>' + title + ' | IntQues</title>' +
            headLinks +
            '<style>' +
            'body{background:#f1f5f9;padding:32px 16px;margin:0}' +
            '.iq-preview-tab-wrap{max-width:760px;margin:0 auto}' +
            '.iq-preview-tab-head{margin-bottom:20px}' +
            '.iq-preview-tab-head h1{font-size:1.3rem;font-weight:900;margin:0 0 4px;color:#0f172a}' +
            '.iq-preview-tab-head p{margin:0;color:#64748b;font-size:0.9rem}' +
            '</style>' +
            '</head><body>' +
            '<div class="iq-preview-tab-wrap">' +
            '<div class="iq-preview-tab-head"><h1>' + title + '</h1>' + subtitle + '</div>' +
            '<div class="asn-preview-modal-body">' + (opts.bodyHtml || '') + '</div>' +
            '</div>' +
            '</body></html>';

        var blobUrl = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
        // Not the "noopener" feature: with it window.open always returns null (by spec), so every
        // preview that did open also showed the "pop-up blocked" warning. Cut the opener by hand.
        var win = window.open(blobUrl, '_blank');
        if (win) { try { win.opener = null; } catch (e) { /* cross-origin: nothing to cut */ } }
        setTimeout(function () { URL.revokeObjectURL(blobUrl); }, 30000);

        if (!win) {
            if (window.IqToast) window.IqToast.show('Your browser blocked the preview pop-up — please allow pop-ups for this site.', 'warning');
            return null;
        }
        return win;
    }

    window.IqPreviewTab = { open: open };
})();
