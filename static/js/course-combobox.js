/**
 * Progressively enhances a plain <input type="text"> into a searchable course/topic combobox —
 * type-to-filter against /api/{quiz|flashcards}/courses/suggest instead of ever rendering a
 * <select> with every course as an <option> (doesn't scale past a few hundred courses).
 *
 * Usage:
 *   var combo = CourseCombobox.init(document.getElementById('my-input'), {
 *     product: 'quiz' | 'flashcard',
 *     mode: 'strict' | 'freetext',   // strict (default): must pick a suggestion, cleared on
 *                                     // blur otherwise. freetext: any typed value is valid on
 *                                     // submit (e.g. admin upload forms creating a new course).
 *     onSelect: function (course) {},// fired when a suggestion is chosen (course = {name, ...})
 *     onLoadingChange: function (isLoading) {}, // optional — fires around each suggest request;
 *                                     // the combobox already shows its own spinner regardless
 *     initialValue: 'Existing Name'  // pre-fills the input (e.g. editing an existing pick)
 *   });
 *   combo.getSelected()  -> the chosen CourseInfo, or null if nothing confirmed yet
 *   combo.getValue()     -> current input text
 *   combo.clear()
 *
 * WAI-ARIA 1.2 combobox (listbox popup) pattern: role="combobox" on the input, role="listbox"
 * popup of role="option" rows, aria-activedescendant tracks keyboard focus.
 */
(function () {
    'use strict';

    var DEBOUNCE_MS = 300;

    function debounce(fn, ms) {
        var timer;
        return function () {
            var args = arguments, ctx = this;
            clearTimeout(timer);
            timer = setTimeout(function () { fn.apply(ctx, args); }, ms);
        };
    }

    function escHtml(s) {
        return String(s).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }

    function init(inputEl, options) {
        options = options || {};
        var product = options.product === 'flashcard' ? 'flashcards' : 'quiz';
        var mode = options.mode === 'freetext' ? 'freetext' : 'strict';
        var suggestUrl = '/api/' + product + '/courses/suggest';
        var onSelect = options.onSelect || function () {};
        // Fires (true) right before a suggest request goes out and (false) once it settles —
        // lets a page hide its own "clear" (×) button for that same moment, since the spinner
        // below sits in that same slot. Optional; most callers don't need it.
        var onLoadingChange = options.onLoadingChange || function () {};

        var wrap = document.createElement('div');
        wrap.className = 'course-combobox';
        inputEl.parentNode.insertBefore(wrap, inputEl);
        wrap.appendChild(inputEl);

        var spinnerEl = document.createElement('div');
        spinnerEl.className = 'course-combobox-spinner';
        spinnerEl.setAttribute('aria-hidden', 'true');
        wrap.appendChild(spinnerEl);

        var listEl = document.createElement('div');
        listEl.className = 'course-combobox-list';
        listEl.setAttribute('role', 'listbox');
        listEl.id = (inputEl.id || 'course-combobox') + '-listbox';
        listEl.hidden = true;
        wrap.appendChild(listEl);

        inputEl.setAttribute('role', 'combobox');
        inputEl.setAttribute('aria-expanded', 'false');
        inputEl.setAttribute('aria-controls', listEl.id);
        inputEl.setAttribute('aria-autocomplete', 'list');
        inputEl.setAttribute('autocomplete', 'off');

        var results = [];
        var activeIndex = -1;
        var selected = null;
        var requestSeq = 0;

        function closeList() {
            listEl.hidden = true;
            inputEl.setAttribute('aria-expanded', 'false');
            inputEl.removeAttribute('aria-activedescendant');
            activeIndex = -1;
        }

        function updateActive() {
            var opts = listEl.querySelectorAll('.course-combobox-option');
            opts.forEach(function (o, i) {
                o.classList.toggle('is-active', i === activeIndex);
            });
            if (activeIndex >= 0 && opts[activeIndex]) {
                inputEl.setAttribute('aria-activedescendant', opts[activeIndex].id);
                opts[activeIndex].scrollIntoView({ block: 'nearest' });
            } else {
                inputEl.removeAttribute('aria-activedescendant');
            }
        }

        // Phones: the on-screen keyboard covers the bottom half of the screen, so a list hanging
        // below an input that sits mid-page ends up behind it. Scroll the input up under the
        // navbar and cap the list to the space actually visible above the keyboard.
        var isTouch = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
        function fitToKeyboard() {
            if (!isTouch || listEl.hidden) return;
            var vv = window.visualViewport;
            var viewH = vv ? vv.height : window.innerHeight;
            var navbar = document.querySelector('.navbar');
            var topGap = (navbar ? navbar.getBoundingClientRect().bottom : 0) + 12;
            var rect = inputEl.getBoundingClientRect();
            if (rect.bottom + 180 > viewH && rect.top > topGap) {
                window.scrollBy(0, rect.top - topGap);
                rect = inputEl.getBoundingClientRect();
            }
            listEl.style.maxHeight = Math.max(140, Math.min(280, viewH - rect.bottom - 16)) + 'px';
        }
        if (isTouch && window.visualViewport) {
            window.visualViewport.addEventListener('resize', fitToKeyboard);
        }

        function renderList() {
            listEl.innerHTML = '';
            if (!results.length) {
                var empty = document.createElement('div');
                empty.className = 'course-combobox-empty';
                empty.textContent = 'No matches found.';
                listEl.appendChild(empty);
                listEl.hidden = false;
                inputEl.setAttribute('aria-expanded', 'true');
                fitToKeyboard();
                return;
            }
            results.forEach(function (course, i) {
                var opt = document.createElement('div');
                opt.className = 'course-combobox-option';
                opt.id = listEl.id + '-opt-' + i;
                opt.setAttribute('role', 'option');
                var countLabel = course.questionCount != null ? course.questionCount + ' question' + (course.questionCount === 1 ? '' : 's')
                    : (course.cardCount != null ? course.cardCount + ' card' + (course.cardCount === 1 ? '' : 's') : '');
                opt.innerHTML = '<span class="course-combobox-name">' + escHtml(course.name) + '</span>' +
                    (countLabel ? '<span class="course-combobox-meta">' + escHtml(countLabel) + '</span>' : '');
                opt.addEventListener('mousedown', function (e) {
                    e.preventDefault(); // keep focus in the input instead of blurring first
                    choose(i);
                });
                listEl.appendChild(opt);
            });
            listEl.hidden = false;
            inputEl.setAttribute('aria-expanded', 'true');
            fitToKeyboard();
        }

        function choose(i) {
            var course = results[i];
            if (!course) return;
            selected = course;
            inputEl.value = course.name;
            closeList();
            onSelect(course);
        }

        function setLoading(isLoading) {
            spinnerEl.classList.toggle('is-visible', isLoading);
            onLoadingChange(isLoading);
        }

        function search(q) {
            // Bumps the sequence too: a reply still in flight for the old text landed after the box was
            // cleared and popped the list open again over an empty input.
            if (!q) { requestSeq++; results = []; closeList(); setLoading(false); return; }
            var seq = ++requestSeq;
            setLoading(true);
            fetch(suggestUrl + '?q=' + encodeURIComponent(q) + '&limit=10')
                .then(function (r) { return r.ok ? r.json() : []; })
                .then(function (data) {
                    if (seq !== requestSeq) return; // a newer keystroke's request already landed
                    setLoading(false);
                    results = Array.isArray(data) ? data : [];
                    activeIndex = -1;
                    // A slow reply after the user moved on must not pop the list open over the
                    // rest of the form (it covered the "Create game" button).
                    if (document.activeElement !== inputEl) { closeList(); return; }
                    renderList();
                })
                .catch(function () {
                    if (seq !== requestSeq) return;
                    setLoading(false);
                    results = [];
                    closeList();
                });
        }

        var debouncedSearch = debounce(search, DEBOUNCE_MS);

        inputEl.addEventListener('input', function () {
            selected = null;
            var q = inputEl.value.trim();
            // Shown the moment typing happens, not once the debounce delay itself elapses —
            // otherwise every keystroke has a dead ~300ms where nothing on screen acknowledges
            // it. search() clears it again once the (possibly still-debounced) request actually
            // settles, or immediately if the field was emptied.
            if (q) setLoading(true); else setLoading(false);
            debouncedSearch(q);
        });

        inputEl.addEventListener('focus', function () {
            if (inputEl.value.trim() && !selected) debouncedSearch(inputEl.value.trim());
        });

        inputEl.addEventListener('keydown', function (e) {
            if (listEl.hidden && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
                debouncedSearch(inputEl.value.trim());
                return;
            }
            if (e.key === 'ArrowDown') {
                e.preventDefault();
                activeIndex = Math.min(activeIndex + 1, results.length - 1);
                updateActive();
            } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                activeIndex = Math.max(activeIndex - 1, 0);
                updateActive();
            } else if (e.key === 'Enter') {
                if (activeIndex >= 0) {
                    e.preventDefault();
                    choose(activeIndex);
                }
            } else if (e.key === 'Escape') {
                closeList();
            }
        });

        inputEl.addEventListener('blur', function () {
            // Deferred so a mousedown on an option (which preventDefault()s to avoid blurring
            // early) still gets its click-equivalent handled before we react to the blur here.
            setTimeout(function () {
                closeList();
                setLoading(false);
                if (mode === 'strict' && !selected && inputEl.value.trim()) {
                    // Typing a course's exact name counts as picking it: clearing "Java" because the
                    // learner didn't also click the "Java" row looked like the form ate their input.
                    var typed = inputEl.value.trim().toLowerCase();
                    var exact = results.filter(function (c) { return c && c.name && c.name.toLowerCase() === typed; })[0];
                    if (exact) {
                        selected = exact;
                        inputEl.value = exact.name;
                        onSelect(exact);
                    } else {
                        // Typed fast and tabbed away before the suggestions came back: the results list was still
                        // empty (or for an earlier prefix), so a real course name was wiped. Ask once more.
                        var typedRaw = inputEl.value.trim();
                        fetch(suggestUrl + '?q=' + encodeURIComponent(typedRaw) + '&limit=10')
                            .then(function (r) { return r.ok ? r.json() : []; })
                            .then(function (data) {
                                if (selected || inputEl.value.trim() !== typedRaw) return; // they moved on
                                var hit = (Array.isArray(data) ? data : []).filter(function (c) {
                                    return c && c.name && c.name.toLowerCase() === typed;
                                })[0];
                                if (hit) { selected = hit; inputEl.value = hit.name; onSelect(hit); }
                                else if (document.activeElement !== inputEl) inputEl.value = '';
                            })
                            .catch(function () { if (!selected && document.activeElement !== inputEl) inputEl.value = ''; });
                    }
                }
            }, 150);
        });

        if (options.initialValue) {
            inputEl.value = options.initialValue;
            selected = { name: options.initialValue };
        }

        return {
            getSelected: function () { return selected; },
            getValue: function () { return inputEl.value.trim(); },
            clear: function () { inputEl.value = ''; selected = null; closeList(); }
        };
    }

    window.CourseCombobox = { init: init };
})();
