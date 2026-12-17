/**
 * Phone layout for the wide business tables (.asn-attempts-table: assignees, leaderboard, invites,
 * students-with-access...). They used to scroll sideways inside their card with no hint, so the
 * Status / Score / Actions columns were simply off-screen. This tags every cell with its column
 * header text and marks tables with 4+ columns as `.asn-table-cards`; ux-overrides.css turns those
 * into labelled stacked cards at <=640px. Narrow tables (<=3 columns) keep the normal table layout.
 */
(function () {
    'use strict';
    function tag(table) {
        var heads = Array.prototype.map.call(table.querySelectorAll('thead th'), function (th) {
            return th.textContent.replace(/\s+/g, ' ').trim();
        });
        if (heads.length < 4) return;
        table.classList.add('asn-table-cards');
        table.querySelectorAll('tbody tr').forEach(function (tr) {
            Array.prototype.forEach.call(tr.children, function (td, i) {
                if (td.tagName !== 'TD' || td.colSpan > 1 || td.hasAttribute('data-label')) return;
                if (heads[i]) td.setAttribute('data-label', heads[i]);
            });
        });
    }
    function run() { document.querySelectorAll('table.asn-attempts-table').forEach(tag); }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run); else run();
})();
