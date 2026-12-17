/**
 * Type-to-filter autocomplete for long lists, site-wide (loaded from layout/footer.ftl).
 *
 *  - <input list="someDatalist">: the browser's datalist popup is replaced by a short, filtered, scrollable
 *    list under the field. Free text is still allowed (the suggestions are only suggestions).
 *  - <select data-autocomplete>: shown as a search box; the person must pick one of the options. The
 *    original <select> stays in the form (hidden) and fires "change" as before, so nothing else changes.
 *
 * WAI-ARIA 1.2 combobox pattern: role="combobox" input, role="listbox" popup, aria-activedescendant.
 * Keys: ↑/↓ move, Enter picks, Esc closes. Matching ignores case; words that start with the text rank first.
 */
(function () {
  'use strict';

  var MAX_SHOWN = 50;
  var seq = 0;

  function norm(s) { return (s || '').toLowerCase().trim(); }

  function rank(items, q) {
    q = norm(q);
    if (!q) return items.slice(0, MAX_SHOWN);
    var starts = [], words = [], contains = [];
    items.forEach(function (it) {
      var t = norm(it.label);
      var i = t.indexOf(q);
      if (i === 0) starts.push(it);
      else if (i > 0 && /[\s\-\/&(,.]/.test(t.charAt(i - 1))) words.push(it);
      else if (i > 0) contains.push(it);
    });
    return starts.concat(words, contains).slice(0, MAX_SHOWN);
  }

  /** items: [{value, label}]; onPick(item); strict: value must come from the list. */
  function attach(input, items, opts) {
    var id = 'iqac' + (++seq);
    var wrap = document.createElement('div');
    wrap.className = 'iq-ac';
    input.parentNode.insertBefore(wrap, input);
    wrap.appendChild(input);
    var list = document.createElement('ul');
    list.className = 'iq-ac-list';
    list.id = id + '-list';
    list.setAttribute('role', 'listbox');
    list.hidden = true;
    wrap.appendChild(list);
    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-autocomplete', 'list');
    input.setAttribute('aria-expanded', 'false');
    input.setAttribute('aria-controls', list.id);
    input.setAttribute('autocomplete', 'off');

    var shown = [];
    var active = -1;

    function close() {
      list.hidden = true;
      input.setAttribute('aria-expanded', 'false');
      input.removeAttribute('aria-activedescendant');
      active = -1;
    }

    function setActive(i) {
      var rows = list.children;
      if (active >= 0 && rows[active]) rows[active].classList.remove('is-active');
      active = i;
      if (i >= 0 && rows[i]) {
        rows[i].classList.add('is-active');
        input.setAttribute('aria-activedescendant', rows[i].id);
        rows[i].scrollIntoView({ block: 'nearest' });
      } else {
        input.removeAttribute('aria-activedescendant');
      }
    }

    function render() {
      shown = rank(items, input.value);
      list.textContent = '';
      if (!shown.length) {
        if (opts.strict) {
          var none = document.createElement('li');
          none.className = 'iq-ac-empty';
          none.textContent = 'No matches';
          list.appendChild(none);
          list.hidden = false;
          input.setAttribute('aria-expanded', 'true');
        } else {
          close();
        }
        return;
      }
      shown.forEach(function (it, i) {
        var li = document.createElement('li');
        li.id = id + '-o' + i;
        li.className = 'iq-ac-option';
        li.setAttribute('role', 'option');
        li.textContent = it.label;
        // mousedown (not click) so the input's blur doesn't close the list first.
        li.addEventListener('mousedown', function (e) { e.preventDefault(); pick(it); });
        list.appendChild(li);
      });
      list.hidden = false;
      input.setAttribute('aria-expanded', 'true');
      active = -1;
    }

    function pick(it) {
      input.value = it.label;
      close();
      if (opts.onPick) opts.onPick(it);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }

    input.addEventListener('focus', render);
    input.addEventListener('input', function (e) {
      if (e.isTrusted === false) return; // our own dispatch after a pick
      render();
    });
    input.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown') {
        if (list.hidden) render();
        e.preventDefault();
        setActive(Math.min(active + 1, shown.length - 1));
      } else if (e.key === 'ArrowUp') {
        // Closed list: open it rather than "highlight" an option nobody can see (screen readers
        // were told a hidden option was active, and Enter then did nothing).
        if (list.hidden) render();
        e.preventDefault();
        if (shown.length) setActive(Math.max(active - 1, 0));
      } else if (e.key === 'Enter') {
        if (!list.hidden && active >= 0 && shown[active]) {
          e.preventDefault();
          pick(shown[active]);
        }
      } else if (e.key === 'Escape') {
        if (!list.hidden) { e.preventDefault(); close(); }
      }
    });
    input.addEventListener('blur', function () {
      setTimeout(close, 120);
      if (opts.onBlur) opts.onBlur();
    });
    return { refresh: render };
  }

  /** <input list="x">: free text with suggestions from the datalist. */
  function fromDatalist(input) {
    // footer.ftl moves list= to data-iq-list straight away so the native popup can never open first.
    var dl = document.getElementById(input.getAttribute('list') || input.getAttribute('data-iq-list'));
    if (!dl) return;
    var items = Array.prototype.map.call(dl.querySelectorAll('option'), function (o) {
      return { value: o.value, label: o.value || o.textContent };
    }).filter(function (it) { return it.label; });
    input.removeAttribute('list'); // turn the browser's own popup off
    input.removeAttribute('data-iq-list');
    attach(input, items, { strict: false });
  }

  /** <select data-autocomplete>: strict pick, mirrored into the (hidden) select. */
  function fromSelect(select) {
    var items = Array.prototype.filter.call(select.options, function (o) { return o.value !== ''; })
      .map(function (o) { return { value: o.value, label: o.textContent.trim() }; });
    var input = document.createElement('input');
    input.type = 'text';
    input.className = select.className + ' iq-ac-input';
    input.placeholder = select.getAttribute('data-placeholder') || 'Type to search…';
    var label = select.getAttribute('aria-label') || (select.id && document.querySelector('label[for="' + select.id + '"]')
      ? document.querySelector('label[for="' + select.id + '"]').textContent.trim() : '');
    if (label) input.setAttribute('aria-label', label);
    var current = select.options[select.selectedIndex];
    if (current && current.value !== '') input.value = current.textContent.trim();
    select.parentNode.insertBefore(input, select);
    select.hidden = true;
    select.setAttribute('aria-hidden', 'true');
    select.tabIndex = -1;
    if (select.id) { input.id = select.id + '-ac'; var l = document.querySelector('label[for="' + select.id + '"]'); if (l) l.htmlFor = input.id; }
    attach(input, items, {
      strict: true,
      onPick: function (it) {
        select.value = it.value;
        select.dispatchEvent(new Event('change', { bubbles: true }));
      },
      onBlur: function () {
        // Typed text that isn't an option goes back to the chosen one (or empty).
        setTimeout(function () {
          var sel = select.options[select.selectedIndex];
          var want = sel && sel.value !== '' ? sel.textContent.trim() : '';
          if (norm(input.value) !== norm(want)) {
            var exact = items.filter(function (it) { return norm(it.label) === norm(input.value); })[0];
            if (exact) { select.value = exact.value; input.value = exact.label; select.dispatchEvent(new Event('change', { bubbles: true })); }
            else if (!input.value.trim() && select.querySelector('option[value=""]')) { select.value = ''; select.dispatchEvent(new Event('change', { bubbles: true })); }
            else input.value = want;
          }
        }, 150);
      }
    });
  }

  function init(root) {
    Array.prototype.forEach.call((root || document).querySelectorAll('input[list], input[data-iq-list]'), fromDatalist);
    Array.prototype.forEach.call((root || document).querySelectorAll('select[data-autocomplete]'), fromSelect);
  }

  window.IqAutocomplete = { init: init, attach: attach };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { init(); });
  else init();
})();
