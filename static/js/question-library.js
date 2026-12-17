/* Shared client-side tag + text filter for question-library style lists.
   Used on the question bank page and the assignment-builder question picker.

   Markup contract, scoped to a root element:
     root [data-qlf-search]  -> a text input
     root [data-qlf-tags]    -> a container of buttons/links with [data-tag="..."]
     root [data-qlf-item]    -> each filterable row, with data-search="..." and data-tags="a,b,c"
*/
(function (global) {
    function normalize(s) {
        return (s || '').toLowerCase();
    }

    function init(root) {
        if (!root) return;

        var searchInput = root.querySelector('[data-qlf-search]');
        var tagPillsContainer = root.querySelector('[data-qlf-tags]');
        var items = Array.prototype.slice.call(root.querySelectorAll('[data-qlf-item]'));
        var activeTag = null;

        function applyFilter() {
            // Trimmed: a trailing space ("java ") matched nothing and emptied the list.
            var query = normalize(searchInput ? searchInput.value : '').trim();
            items.forEach(function (item) {
                var text = normalize(item.getAttribute('data-search'));
                // Trimmed: "Java, OOP" stored with a space never matched the OOP pill.
                var tags = normalize(item.getAttribute('data-tags')).split(',')
                    .map(function (t) { return t.trim(); }).filter(Boolean);
                var matchesSearch = !query || text.indexOf(query) !== -1;
                var matchesTag = !activeTag || tags.indexOf(normalize(activeTag).trim()) !== -1;
                item.style.display = (matchesSearch && matchesTag) ? '' : 'none';
            });
        }

        if (searchInput) {
            searchInput.addEventListener('input', applyFilter);
        }

        if (tagPillsContainer) {
            tagPillsContainer.addEventListener('click', function (e) {
                var pill = e.target.closest('[data-tag]');
                if (!pill) return;
                var tag = pill.getAttribute('data-tag');
                activeTag = (activeTag === tag) ? null : tag;
                Array.prototype.forEach.call(tagPillsContainer.querySelectorAll('[data-tag]'), function (p) {
                    var on = p.getAttribute('data-tag') === activeTag;
                    p.classList.toggle('is-active', on);
                    p.setAttribute('aria-pressed', String(on)); // a toggle, so say whether it is on
                });
                applyFilter();
            });
        }

        applyFilter();
    }

    global.QuestionLibraryFilter = { init: init };
})(window);
