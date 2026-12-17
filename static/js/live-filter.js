/**
 * Live filtering for list pages: <form data-live-filter="#regionId">. Typing in the form's text box
 * (debounced) or changing a filter fetches the same GET page and swaps only the results region,
 * so there is no Search click and the text box keeps focus (QA 2026-12-11 #21).
 * Without JavaScript, or if the fetch fails, the form still submits normally.
 * On phones the filter sheet's "Apply" keeps its full reload, so its applied-filter chips stay right.
 */
(function () {
    'use strict';
    var TYPE_DEBOUNCE_MS = 350;

    document.querySelectorAll('form[data-live-filter]').forEach(function (form) {
        var region = document.querySelector(form.getAttribute('data-live-filter'));
        if (!region || (form.method || 'get').toLowerCase() !== 'get') return;
        var pending = null;
        var typingTimer = null;
        var lastUrl = null;
        var fromSheet = false;

        function urlFor() {
            var params = new URLSearchParams();
            new FormData(form).forEach(function (value, key) {
                if (value !== '' && key !== 'page') params.append(key, value);
            });
            var qs = params.toString();
            return form.action.split('?')[0] + (qs ? '?' + qs : '');
        }

        function refresh() {
            var url = urlFor();
            if (url === lastUrl) return;
            lastUrl = url;
            if (pending) pending.abort();
            pending = typeof AbortController === 'function' ? new AbortController() : null;
            region.setAttribute('aria-busy', 'true');
            fetch(url, { credentials: 'same-origin', headers: { 'X-Requested-With': 'fetch' },
                         signal: pending ? pending.signal : undefined })
                .then(function (res) {
                    if (!res.ok || res.redirected) throw new Error('reload');
                    return res.text();
                })
                .then(function (html) {
                    var doc = new DOMParser().parseFromString(html, 'text/html');
                    var next = doc.querySelector(form.getAttribute('data-live-filter'));
                    if (!next) throw new Error('reload');
                    region.innerHTML = next.innerHTML;
                    region.removeAttribute('aria-busy');
                    history.replaceState(null, '', url);
                })
                .catch(function (err) {
                    if (err && err.name === 'AbortError') return;
                    window.location.href = url;
                });
        }

        form.addEventListener('submit', function (e) {
            if (fromSheet) { fromSheet = false; return; } // phone filter sheet: normal reload
            e.preventDefault();
            refresh();
        });

        // The filter sheet's Apply button lives in a dialog outside the form's own controls.
        document.addEventListener('click', function (e) {
            var t = e.target && e.target.closest ? e.target.closest('.fs-apply, .fs-chip, .fs-clear, [data-fs-apply]') : null;
            if (t) fromSheet = true;
        }, true);

        form.querySelectorAll('input[type="text"], input[type="search"]').forEach(function (input) {
            input.addEventListener('input', function () {
                clearTimeout(typingTimer);
                typingTimer = setTimeout(refresh, TYPE_DEBOUNCE_MS);
            });
        });
    });
})();
