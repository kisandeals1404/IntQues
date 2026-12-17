// Drives the "Generate with AI" panel on admin-quiz.ftl and admin-flashcards.ftl (#acaiCard,
// data-content-type = "quiz" | "flashcards"). Admin-only counterpart to ai-content-generator.js —
// deliberately NOT that same file: this flow is stateless (no persisted logId/quota ledger — see
// AdminCourseAiGenerationService's class doc), so preview/regenerate/commit all carry their own
// full payload instead of referencing a server-held batch by id, and commit writes straight to
// the public catalog (courseName + description + imageUrl) rather than a business's own course.
(function () {
    var card = document.getElementById('acaiCard');
    if (!card) return;

    var contentType = card.dataset.contentType; // "quiz" | "flashcards"
    var isFlashcards = contentType === 'flashcards';
    var itemNoun = isFlashcards ? 'flashcard' : 'question';

    var form = document.getElementById('acaiForm');
    var modelGrid = document.getElementById('acaiModelGrid');
    var lockedBanner = document.getElementById('acaiLockedBanner');
    var generateBtn = document.getElementById('acaiGenerateBtn');
    var resultPanel = document.getElementById('acaiResultPanel');
    var reviewPanel = document.getElementById('acaiReviewPanel');
    var reviewList = document.getElementById('acaiReviewList');
    var reviewSaveBtn = document.getElementById('acaiReviewSaveBtn');
    var reviewDiscardBtn = document.getElementById('acaiReviewDiscardBtn');
    var reviewSummary = document.getElementById('acaiReviewSummary');
    var topicRows = document.getElementById('acaiTopicRows');
    var addTopicBtn = document.getElementById('acaiAddTopic');

    var selectedModelKey = '';
    var maxTopicsPerRequest = 10;
    var currentItems = null; // the last preview batch, kept client-side (no server logId)

    function el(id) { return document.getElementById(id); }
    function val(id) { var e = el(id); return e ? e.value.trim() : ''; }
    function escapeHtml(s) {
        return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }

    /* A reply that isn't JSON (a proxy's 502/504 page, a 413 for a big upload) used to land in the
       network-error branch as "Could not reach the server". Read it safely and say what happened. */
    function readReply(r) {
        return r.json().catch(function () { return {}; }).then(function (body) {
            if (!r.ok && !(body && body.error)) {
                body = { error: r.status === 413 ? 'That file is too large.'
                    : r.status === 429 ? 'Too many requests. Please wait a minute and try again.'
                    : r.status >= 500 ? 'The server is busy right now. Please try again in a moment.'
                    : 'Something went wrong (' + r.status + '). Please try again.' };
            }
            return { ok: r.ok, body: body };
        });
    }


    // ── Flashcard topic rows (add/remove) — same shape as the business panel's ──
    if (topicRows && addTopicBtn) {
        function addTopicRow() {
            if (topicRows.querySelectorAll('.aiq-topic-row').length >= maxTopicsPerRequest) return;
            var row = document.createElement('div');
            row.className = 'aiq-topic-row';
            row.innerHTML =
                '<input type="text" class="aiq-topic-name" aria-label="Topic name" placeholder="Topic name">' +
                '<input type="number" class="aiq-topic-count" aria-label="Number of cards" min="1" value="10" placeholder="Cards">' +
                '<input type="text" class="aiq-topic-desc" aria-label="What these cards should cover (optional)" placeholder="What should these cards cover? (optional)">' +
                '<button type="button" class="aiq-topic-remove" aria-label="Remove topic"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>';
            topicRows.appendChild(row);
        }
        addTopicBtn.addEventListener('click', addTopicRow);
        topicRows.addEventListener('click', function (e) {
            var btn = e.target.closest('.aiq-topic-remove');
            if (!btn) return;
            var rows = topicRows.querySelectorAll('.aiq-topic-row');
            if (rows.length > 1) {
                btn.closest('.aiq-topic-row').remove();
            } else {
                var row = btn.closest('.aiq-topic-row');
                row.querySelector('.aiq-topic-name').value = '';
                row.querySelector('.aiq-topic-count').value = 10;
                row.querySelector('.aiq-topic-desc').value = '';
            }
        });
    }

    function collectTopics() {
        var topics = [];
        topicRows.querySelectorAll('.aiq-topic-row').forEach(function (row) {
            var name = row.querySelector('.aiq-topic-name').value.trim();
            var count = parseInt(row.querySelector('.aiq-topic-count').value, 10) || 0;
            var description = row.querySelector('.aiq-topic-desc').value.trim();
            if (name && count > 0) topics.push({ topicName: name, count: count, description: description });
        });
        return topics;
    }

    function renderModels(models) {
        modelGrid.innerHTML = '';
        models.forEach(function (m, i) {
            var e = document.createElement('button');
            e.type = 'button';
            e.className = 'aiq-model-card' + (m.isDefault || (!models.some(function (x) { return x.isDefault; }) && i === 0) ? ' is-active' : '');
            e.dataset.key = m.key;
            if (e.className.indexOf('is-active') !== -1) selectedModelKey = m.key;
            e.innerHTML = '<div class="aiq-model-name">' + escapeHtml(m.label) + '</div>' +
                '<div class="aiq-model-sub">' + escapeHtml(m.provider) + '</div>';
            modelGrid.appendChild(e);
        });
        modelGrid.querySelectorAll('.aiq-model-card').forEach(function (btn) {
            btn.addEventListener('click', function () {
                modelGrid.querySelectorAll('.aiq-model-card').forEach(function (b) { b.classList.remove('is-active'); });
                btn.classList.add('is-active');
                selectedModelKey = btn.dataset.key;
            });
        });
    }

    // lockedBanner is display:flex (icon beside the message) — see ai-content-generator.js's
    // identical lock() for why this must always emit exactly two children (icon + one <span>
    // wrapping everything else) rather than a flat "<i>…</i> text" string.
    function lock(iconClass, html) {
        lockedBanner.style.display = '';
        lockedBanner.innerHTML = '<i class="fa-solid ' + iconClass + '" aria-hidden="true"></i><span>' + html + '</span>';
        form.style.display = 'none';
    }

    fetch('/admin/ai-course/models')
        .then(function (r) { return r.json(); })
        .then(function (data) {
            if (data.maxTopicsPerRequest) maxTopicsPerRequest = data.maxTopicsPerRequest;
            if (!data.featureEnabled) {
                lock('fa-circle-info', 'AI content generation is currently turned off (app.ai-content-gen.enabled).');
                return;
            }
            if (!data.models || !data.models.length) {
                lock('fa-circle-info', 'No AI model is configured on this server yet.');
                return;
            }
            renderModels(data.models);
        })
        .catch(function () { /* leave form usable; generate() surfaces any real error */ });

    function markInvalid(field, message) {
        // See ai-content-generator.js's identical helper — field.focus() alone can't scroll to
        // (or focus) a field inside a currently-inactive tab panel; scrollTo covers that case too.
        if (window.IqToast) IqToast.show(message, 'error', { scrollTo: field });
        if (field) {
            field.classList.add('is-invalid');
            field.focus();
            field.addEventListener('input', function clear() {
                field.classList.remove('is-invalid');
                field.removeEventListener('input', clear);
            });
        } else {
            showResult(message, true);
        }
    }

    function showResult(html, isError) {
        resultPanel.style.display = '';
        resultPanel.className = isError ? 'admin-alert admin-alert-error' : 'admin-alert admin-alert-success';
        resultPanel.innerHTML = html;
    }

    // ── Reviewable item rendering ──

    function questionItemHtml(q) {
        var parts = ['<div class="aiq-review-text">' + escapeHtml(q.questionText || '') + '</div>'];
        parts.push('<div class="aiq-review-meta">' +
            (q.difficulty ? '<span class="asn-type-pill">' + escapeHtml(q.difficulty) + '</span>' : '') +
            (q.topic ? ' <span class="asn-type-pill">' + escapeHtml(q.topic) + '</span>' : '') + '</div>');
        var options = [['A', q.optionA], ['B', q.optionB], ['C', q.optionC], ['D', q.optionD]].filter(function (p) { return p[1]; });
        if (options.length) {
            var optHtml = options.map(function (p) {
                var isCorrect = q.correctAnswer === p[0];
                return '<li' + (isCorrect ? ' class="aiq-review-correct"' : '') + '>' + p[0] + '. ' + escapeHtml(p[1]) +
                    (isCorrect ? ' <i class="fa-solid fa-check" aria-hidden="true"></i>' : '') + '</li>';
            }).join('');
            parts.push('<ul class="aiq-review-options">' + optHtml + '</ul>');
        }
        return parts.join('');
    }

    function flashcardItemHtml(c) {
        return '<div class="aiq-review-text"><strong>Front:</strong> ' + escapeHtml(c.front || '') + '</div>' +
            '<div class="aiq-review-text"><strong>Back:</strong> ' + escapeHtml(c.back || '') + '</div>' +
            '<div class="aiq-review-meta"><span class="asn-type-pill">' + escapeHtml(c.topicName || 'General') + '</span></div>';
    }

    function itemHtml(item) { return isFlashcards ? flashcardItemHtml(item) : questionItemHtml(item); }

    function renderReview(items) {
        currentItems = items;
        reviewList.innerHTML = '';
        items.forEach(function (item, index) {
            var row = document.createElement('div');
            row.className = 'aiq-review-item';
            row.dataset.index = index;
            row.innerHTML =
                '<label class="aiq-review-checkbox"><input type="checkbox" checked aria-label="Keep ' + itemNoun + ' ' + (index + 1) + '"></label>' +
                '<div class="aiq-review-body">' + itemHtml(item) + '</div>' +
                '<button type="button" class="admin-btn admin-btn-sm acai-review-regen" title="Regenerate this item" aria-label="Regenerate ' + itemNoun + ' ' + (index + 1) + '">' +
                '<i class="fa-solid fa-rotate" aria-hidden="true"></i></button>';
            reviewList.appendChild(row);
        });
        updateReviewSummary();
        reviewPanel.style.display = '';
        form.style.display = 'none';
        resultPanel.style.display = 'none';
    }

    function updateReviewSummary() {
        var total = reviewList.querySelectorAll('.aiq-review-item').length;
        var checked = reviewList.querySelectorAll('.aiq-review-item input[type=checkbox]:checked').length;
        reviewSummary.textContent = checked + ' of ' + total + ' ' + itemNoun + (total === 1 ? '' : 's') + ' selected.';
        reviewSaveBtn.disabled = checked === 0;
    }

    reviewList.addEventListener('change', function (e) {
        if (e.target.matches('input[type=checkbox]')) updateReviewSummary();
    });

    function currentSpecPayload() {
        if (isFlashcards) {
            return { subject: val('acaiCourseName'), difficulty: el('acaiDifficulty') ? el('acaiDifficulty').value : null,
                     additionalInstructions: val('acaiInstructions'), modelKey: selectedModelKey };
        }
        return { subject: val('acaiCourseName'), topic: val('acaiTopic'),
                 difficulty: el('acaiDifficulty') ? el('acaiDifficulty').value : null,
                 additionalInstructions: val('acaiInstructions'), modelKey: selectedModelKey };
    }

    reviewList.addEventListener('click', function (e) {
        var btn = e.target.closest('.acai-review-regen');
        if (!btn || !currentItems) return;
        var row = btn.closest('.aiq-review-item');
        var index = parseInt(row.dataset.index, 10);
        var originalBtnHtml = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i>';

        var endpoint = isFlashcards ? '/admin/ai-course/regenerate/flashcard' : '/admin/ai-course/regenerate/quiz';
        var payload = currentSpecPayload();
        if (isFlashcards) payload.topicName = currentItems[index].topicName;

        fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
            .then(readReply)
            .then(function (res) {
                btn.disabled = false;
                btn.innerHTML = originalBtnHtml;
                if (!res.ok) { showResult(escapeHtml(res.body.error || 'Could not regenerate this item.'), true); return; }
                var replacement = isFlashcards ? res.body.flashcard : res.body.question;
                currentItems[index] = replacement;
                row.querySelector('.aiq-review-body').innerHTML = itemHtml(replacement);
            })
            .catch(function () {
                btn.disabled = false;
                btn.innerHTML = originalBtnHtml;
                showResult('Could not reach the server. Please try again.', true);
            });
    });

    // Unlike the business panel, there's nothing server-side to reconcile on discard — no
    // persisted batch/log row, no quota already spent that needs marking DISCARDED (see this
    // file's header comment: the admin flow is stateless). So "Discard All" never hits the
    // network — it just drops the reviewed batch and resets the panel. Besides being instant,
    // this also avoids a real bug an empty commit call used to cause: AdminCourseAiGenerationService
    // upserts the catalog course's description/image on every commit, so discarding while a
    // description was already typed in would have created a description-only "course" with zero
    // actual questions/cards.
    function resetAfterDiscard() {
        reviewPanel.style.display = 'none';
        reviewList.innerHTML = '';
        currentItems = null;
        form.style.display = '';
        showResult('Discarded — nothing was added.', false);
    }

    function commitBatch(keepItems) {
        var saveOriginalHtml = reviewSaveBtn.innerHTML;
        reviewSaveBtn.disabled = true;
        reviewDiscardBtn.disabled = true;
        reviewSaveBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> Saving…';

        var endpoint = isFlashcards ? '/admin/ai-course/commit/flashcards' : '/admin/ai-course/commit/quiz';
        var payload = {
            courseName: val('acaiCourseName'),
            description: val('acaiDescription'),
            imageUrl: val('acaiImageUrl')
        };
        if (isFlashcards) { payload.flashcards = keepItems; payload.modelKey = selectedModelKey; } else payload.questions = keepItems;

        fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
            .then(readReply)
            .then(function (res) {
                if (!res.ok) {
                    reviewSaveBtn.disabled = false;
                    reviewDiscardBtn.disabled = false;
                    reviewSaveBtn.innerHTML = saveOriginalHtml;
                    showResult(escapeHtml(res.body.error || 'Could not save the selected items.'), true);
                    return;
                }
                reviewPanel.style.display = 'none';
                var msg = res.body.saved + ' ' + itemNoun + (res.body.saved === 1 ? '' : 's') +
                    ' added to "' + escapeHtml(val('acaiCourseName')) + '".' +
                    (res.body.summariesQueued ? ' Topic summaries are being written and will appear in a minute or two.' : '');
                showResult(msg + ' Reloading…', false);
                if (window.IQFormDraft) IQFormDraft.clear(form);
                setTimeout(function () { window.location.reload(); }, 1200);
            })
            .catch(function () {
                reviewSaveBtn.disabled = false;
                reviewDiscardBtn.disabled = false;
                reviewSaveBtn.innerHTML = saveOriginalHtml;
                showResult('Could not reach the server. Please try again.', true);
            });
    }

    reviewSaveBtn.addEventListener('click', function () {
        var keep = [];
        reviewList.querySelectorAll('.aiq-review-item').forEach(function (row) {
            if (row.querySelector('input[type=checkbox]').checked) keep.push(currentItems[parseInt(row.dataset.index, 10)]);
        });
        commitBatch(keep);
    });
    reviewDiscardBtn.addEventListener('click', resetAfterDiscard);

    form.addEventListener('submit', function (e) {
        e.preventDefault();
        var courseName = val('acaiCourseName');
        // The plain HTML `required` on #acaiCourseName already catches a fully-empty field via
        // the site-wide form-validation.js listener before `submit` even fires — this remains as
        // a fallback for the one case `required` doesn't cover: whitespace-only input.
        if (!courseName) { markInvalid(el('acaiCourseName'), 'Enter a course name first.'); return; }

        var endpoint, payload;
        if (isFlashcards) {
            var topics = collectTopics();
            if (!topics.length) { markInvalid(null, 'Add at least one topic with a name and a card count.'); return; }
            endpoint = '/admin/ai-course/preview/flashcards';
            payload = { subject: courseName, difficulty: el('acaiDifficulty') ? el('acaiDifficulty').value : null,
                        additionalInstructions: val('acaiInstructions'), topics: topics, modelKey: selectedModelKey };
        } else {
            var numItems = parseInt(val('acaiNumItems'), 10) || 0;
            if (numItems < 1) { markInvalid(el('acaiNumItems'), 'Enter how many questions to generate.'); return; }
            endpoint = '/admin/ai-course/preview/quiz';
            payload = { subject: courseName, topic: val('acaiTopic'),
                        difficulty: el('acaiDifficulty') ? el('acaiDifficulty').value : null,
                        additionalInstructions: val('acaiInstructions'), numItems: numItems, modelKey: selectedModelKey };
        }

        var originalBtnHtml = generateBtn.innerHTML;
        generateBtn.disabled = true;
        generateBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> Generating…';
        resultPanel.style.display = 'none';

        fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
            .then(readReply)
            .then(function (res) {
                generateBtn.disabled = false;
                generateBtn.innerHTML = originalBtnHtml;
                if (!res.ok) { showResult(escapeHtml(res.body.error || 'Could not generate content.'), true); return; }
                var items = isFlashcards ? res.body.flashcards : res.body.questions;
                if (!items || !items.length) { showResult('The AI didn\'t return any usable ' + itemNoun + 's. Please try again.', true); return; }
                renderReview(items);
            })
            .catch(function () {
                generateBtn.disabled = false;
                generateBtn.innerHTML = originalBtnHtml;
                showResult('Could not reach the server. Please try again.', true);
            });
    });
})();
