/* Shared accessible tabs controller (WAI-ARIA Tabs pattern).
 * Markup contract:
 *   <div class="iq-tabs" data-iq-tabs="<unique-group-id>">
 *     <div class="iq-tablist" role="tablist">
 *       <button class="iq-tab" role="tab" id="<id>-tab-x" data-iq-tab-target="<id>-panel-x">…</button>
 *       …
 *     </div>
 *     <div class="iq-tabpanel" role="tabpanel" id="<id>-panel-x" aria-labelledby="<id>-tab-x">…</div>
 *     …
 *   </div>
 * Remembers the last-active tab per group (sessionStorage, scoped to the current path) so a
 * server-rendered reload (e.g. after a form POST with a validation error) doesn't silently drop
 * the user back onto the first tab. A matching #panel-id in the URL hash wins over that on load,
 * so other pages/pages can deep-link straight into a specific tab (e.g. "…/questions#tab-ai").
 */
(function () {
    'use strict';

    function activate(group, tab, panels, tabs, focusTab) {
        tabs.forEach(function (t) {
            var selected = t === tab;
            t.setAttribute('aria-selected', selected ? 'true' : 'false');
            t.tabIndex = selected ? 0 : -1;
        });
        panels.forEach(function (p) {
            p.hidden = p.id !== tab.getAttribute('data-iq-tab-target');
        });
        if (focusTab) tab.focus();

        var key = group.getAttribute('data-iq-tabs');
        if (key) {
            try {
                sessionStorage.setItem('iq-tabs:' + location.pathname + ':' + key, tab.id);
            } catch (e) { /* storage unavailable (private mode, etc.) — non-fatal */ }
        }

        group.dispatchEvent(new CustomEvent('iqtabschange', {
            detail: { panelId: tab.getAttribute('data-iq-tab-target') },
            bubbles: true
        }));
    }

    function initGroup(group) {
        var tabs = Array.prototype.slice.call(group.querySelectorAll(':scope > .iq-tablist > .iq-tab'));
        var panels = Array.prototype.slice.call(group.querySelectorAll(':scope > .iq-tabpanel'));
        if (!tabs.length || !panels.length) return;

        var initial = tabs[0];

        var hashId = location.hash ? location.hash.slice(1) : '';
        var hashTab = hashId && tabs.filter(function (t) { return t.getAttribute('data-iq-tab-target') === hashId; })[0];

        var key = group.getAttribute('data-iq-tabs');
        var storedTab = null;
        if (!hashTab && key) {
            try {
                var storedId = sessionStorage.getItem('iq-tabs:' + location.pathname + ':' + key);
                if (storedId) storedTab = tabs.filter(function (t) { return t.id === storedId; })[0] || null;
            } catch (e) { /* ignore */ }
        }

        activate(group, hashTab || storedTab || initial, panels, tabs, false);

        tabs.forEach(function (tab, index) {
            tab.addEventListener('click', function () {
                activate(group, tab, panels, tabs, false);
            });
            tab.addEventListener('keydown', function (e) {
                var targetIndex = null;
                if (e.key === 'ArrowRight' || e.key === 'ArrowDown') targetIndex = (index + 1) % tabs.length;
                else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') targetIndex = (index - 1 + tabs.length) % tabs.length;
                else if (e.key === 'Home') targetIndex = 0;
                else if (e.key === 'End') targetIndex = tabs.length - 1;
                if (targetIndex === null) return;
                e.preventDefault();
                activate(group, tabs[targetIndex], panels, tabs, true);
            });
        });
    }

    function init() {
        document.querySelectorAll('.iq-tabs[data-iq-tabs]').forEach(initGroup);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }

    // A "#panel-id" link followed on the same page only worked on a fresh load: the hash changed but
    // the tab stayed put.
    window.addEventListener('hashchange', function () {
        var hashId = location.hash ? location.hash.slice(1) : '';
        if (!hashId) return;
        document.querySelectorAll('.iq-tabs[data-iq-tabs]').forEach(function (group) {
            var tabs = Array.prototype.slice.call(group.querySelectorAll(':scope > .iq-tablist > .iq-tab'));
            var panels = Array.prototype.slice.call(group.querySelectorAll(':scope > .iq-tabpanel'));
            var tab = tabs.filter(function (t) { return t.getAttribute('data-iq-tab-target') === hashId; })[0];
            if (tab) activate(group, tab, panels, tabs, false);
        });
    });

    /* Public helper other scripts can call, e.g. a "Generate with AI" shortcut button
       elsewhere on the page: window.iqTabs.activate('questionBankTabs', 'tab-ai') */
    window.iqTabs = {
        activate: function (groupId, tabId) {
            var group = document.querySelector('.iq-tabs[data-iq-tabs="' + groupId + '"]');
            if (!group) return;
            var tabs = Array.prototype.slice.call(group.querySelectorAll(':scope > .iq-tablist > .iq-tab'));
            var panels = Array.prototype.slice.call(group.querySelectorAll(':scope > .iq-tabpanel'));
            var tab = tabs.filter(function (t) { return t.id === tabId; })[0];
            if (tab) activate(group, tab, panels, tabs, true);
        }
    };
})();
