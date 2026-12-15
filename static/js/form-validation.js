/* Site-wide form validation feedback: red fields + a toast, instead of the browser's default
 * (inconsistent-looking, easy-to-miss) native validation bubble.
 *
 * Works with ZERO per-page wiring for any real <form> with a native submit button/Enter key —
 * the browser's own submission algorithm runs interactive validation and fires one `invalid`
 * event per invalid control BEFORE the `submit` event itself ever fires (and blocks `submit`
 * entirely if anything's invalid), so this single document-level capture listener sees every
 * one of them regardless of what a page's own submit handler does.
 *
 * For a button that triggers a fetch() directly (no real form submission — e.g. some AJAX-only
 * flows), native `invalid` never fires on its own; call window.IqFormValidation.reportValidity(form)
 * from that click handler to get the same red-fields + toast treatment on demand.
 */
(function () {
    'use strict';

    var pendingForms = new WeakMap(); // form -> {fields: [], scheduled: bool}

    function cleanLabelText(labelEl) {
        var clone = labelEl.cloneNode(true);
        // Strip a trailing "(optional)"/help-text span some labels carry, and any bare
        // required-marker asterisk, so "Course title (optional)" doesn't turn into
        // "Course title (optional) is required." — just the label text itself.
        clone.querySelectorAll('.asn-hint, .visually-hidden').forEach(function (n) { n.remove(); });
        return clone.textContent.trim().replace(/\s*\*\s*$/, '');
    }

    // "amountCredits" -> "Amount Credits", "student_group_ids" -> "Student Group Ids" — a last
    // resort for a field with no real label at all, so the message at least reads as English
    // instead of a raw HTML attribute.
    function humanizeName(name) {
        return name
            .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
            .replace(/[_-]+/g, ' ')
            .trim()
            .replace(/\w\S*/g, function (w) { return w.charAt(0).toUpperCase() + w.slice(1); });
    }

    function fieldLabel(field) {
        if (field.labels && field.labels.length) {
            var text = cleanLabelText(field.labels[0]);
            if (text) return text;
        }
        // Some hand-rolled compact forms (e.g. repeated per-row edit forms, where a shared id
        // would collide across rows) place a plain <label> right before the field with no
        // for/id link at all — not associated per field.labels, but still the real, intended
        // caption a person would read. Good enough for a validation message even though it
        // isn't a substitute for proper for/id association (which screen readers still need).
        var prev = field.previousElementSibling;
        if (prev && prev.tagName === 'LABEL') {
            var prevText = cleanLabelText(prev);
            if (prevText) return prevText;
        }
        if (field.getAttribute('placeholder')) return field.getAttribute('placeholder');
        if (field.name) return humanizeName(field.name);
        return 'This field';
    }

    // A friendly, field-specific message beats the browser's own generic validationMessage
    // ("Please fill out this field.") for the by-far most common case — an empty required
    // field — which is exactly what a user reported seeing and asked why it wasn't nicer.
    // Falls back to the native message for anything more specific (pattern/format/range),
    // since those are usually already more informative than a generic label-based guess.
    function fieldMessage(field) {
        var label = fieldLabel(field);
        var validity = field.validity;
        // A label phrased as a question ("What should it cover?") reads badly as "… is required."
        if (validity && validity.valueMissing) return /\?$/.test(label) ? 'Please answer: ' + label : label + ' is required.';
        if (validity && validity.typeMismatch && field.type === 'email') return 'Enter a valid email address, like name@example.com.';
        if (validity && validity.patternMismatch && field.getAttribute('data-pattern-message')) return field.getAttribute('data-pattern-message');
        if (validity && validity.tooShort) return label + ' is too short.';
        if (validity && validity.tooLong) return label + ' is too long.';
        if (validity && (validity.rangeUnderflow || validity.rangeOverflow)) return label + ' is out of range.';
        return field.validationMessage || (label + ' is invalid.');
    }

    function markInvalid(field) {
        field.classList.add('is-invalid');
        // data-error-target="#slot": the message goes in that element (below a row of input + button) instead of
        // straight after the field, so it cannot push the button onto a new line.
        var slot = field.getAttribute('data-error-target') ? document.querySelector(field.getAttribute('data-error-target')) : null;
        var existing = field.id && document.querySelector('.iq-field-error[data-for="' + field.id + '"]');
        if (field.id && !existing && field.parentElement) {
            var msg = document.createElement('span');
            msg.className = 'iq-field-error';
            msg.id = field.id + '-iq-error';
            msg.setAttribute('data-for', field.id);
            msg.textContent = fieldMessage(field);
            if (slot) slot.appendChild(msg); else field.insertAdjacentElement('afterend', msg);
            // Announced with the field: the red text alone wasn't tied to it for screen readers.
            var described = (field.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean);
            if (described.indexOf(msg.id) === -1) described.push(msg.id);
            field.setAttribute('aria-describedby', described.join(' '));
        }
        field.setAttribute('aria-invalid', 'true');
    }

    function clearInvalid(field) {
        field.classList.remove('is-invalid');
        field.removeAttribute('aria-invalid');
        if (field.id) {
            var rest = (field.getAttribute('aria-describedby') || '').split(/\s+/)
                .filter(function (t) { return t && t !== field.id + '-iq-error'; });
            if (rest.length) field.setAttribute('aria-describedby', rest.join(' ')); else field.removeAttribute('aria-describedby');
            var msg = document.querySelector('.iq-field-error[data-for="' + field.id + '"]');
            if (msg) msg.remove();
        }
    }

    function flush(form) {
        var entry = pendingForms.get(form);
        if (!entry || !entry.fields.length) return;
        pendingForms.delete(form);

        var fields = entry.fields;
        fields.forEach(markInvalid);

        var message = fields.length === 1
            ? fieldMessage(fields[0])
            : 'Please fix ' + fields.length + ' fields and try again.';
        // <form data-inline-errors>: the red message beside the field is the only feedback (no duplicate toast).
        if (window.IqToast && !(fields[0].form && fields[0].form.hasAttribute('data-inline-errors'))) window.IqToast.show(message, 'error');

        var first = fields[0];
        if (first && typeof first.focus === 'function') {
            try { first.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (e) { /* noop */ }
            first.focus({ preventScroll: true });
        }
    }

    document.addEventListener('invalid', function (e) {
        var field = e.target;
        if (!field.form) return;
        e.preventDefault(); // suppress the native bubble — we show our own feedback instead

        var entry = pendingForms.get(field.form);
        if (!entry) {
            entry = { fields: [], scheduled: false };
            pendingForms.set(field.form, entry);
        }
        entry.fields.push(field);
        if (!entry.scheduled) {
            entry.scheduled = true;
            setTimeout(function () { flush(field.form); }, 0);
        }
    }, true); // capture — `invalid` does not bubble

    // Clear the red state as soon as the field is fixed.
    document.addEventListener('input', function (e) {
        var field = e.target;
        if (field.classList && field.classList.contains('is-invalid') && field.validity && field.validity.valid) {
            clearInvalid(field);
        }
    }, true);
    document.addEventListener('change', function (e) {
        var field = e.target;
        if (field.classList && field.classList.contains('is-invalid') && field.validity && field.validity.valid) {
            clearInvalid(field);
        }
    }, true);

    /* <input type="datetime-local" data-min-now>: the picker starts at the present, so a past time can't be
       chosen and only rejected on submit (local time, which is what the server reads these as). */
    function pad(n) { return (n < 10 ? '0' : '') + n; }
    function nowLocal() {
        var d = new Date();
        return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes());
    }
    function applyMinNow(root) {
        (root || document).querySelectorAll('input[type="datetime-local"][data-min-now]').forEach(function (el) {
            if (!el.min) el.min = nowLocal();
        });
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { applyMinNow(); });
    else applyMinNow();

    window.IqFormValidation = {
        // For AJAX-only buttons that never trigger a native form submission. Returns whether
        // the form is valid; shows the same red-fields + toast feedback when it isn't.
        reportValidity: function (form) {
            if (!form || form.checkValidity()) return true;
            form.reportValidity();
            return false;
        }
    };
})();
