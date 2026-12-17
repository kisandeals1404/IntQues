/**
 * Lightweight inline success/error banner for AJAX form flows — same visual language as the
 * server-rendered .admin-alert-success/.admin-alert-error flash messages (admin-courses.css),
 * just shown/hidden without a page reload/redirect round-trip.
 *
 * Usage: InlineAlert.show(containerEl, 'Saved.', 'success')
 */
(function (global) {
    function show(containerEl, message, type) {
        if (!containerEl) return;
        var existing = containerEl.querySelector('.admin-alert');
        if (existing) existing.remove();

        var div = document.createElement('div');
        div.className = 'admin-alert admin-alert-' + (type === 'error' ? 'error' : 'success');
        div.setAttribute('role', 'alert');
        var icon = type === 'error' ? 'fa-circle-exclamation' : 'fa-circle-check';
        var iconEl = document.createElement('i');
        iconEl.className = 'fa-solid ' + icon;
        iconEl.setAttribute('aria-hidden', 'true');
        var textEl = document.createElement('span');
        textEl.textContent = ' ' + message;
        div.appendChild(iconEl);
        div.appendChild(textEl);

        containerEl.prepend(div);
        div.scrollIntoView({ behavior: 'smooth', block: 'nearest' });

        if (type !== 'error') {
            setTimeout(function () {
                if (div.parentNode) div.remove();
            }, 4000);
        }
    }

    global.InlineAlert = { show: show };
})(window);
