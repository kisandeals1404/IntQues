// Shared driver for the "Generate with AI" panel — reused as-is on the question bank, quiz
// course detail, and flashcard course detail pages. Which content type / course it targets
// comes from data attributes on #aiqCard.
//
// Flow: submit the form -> POST /preview/* (bills quota, saves nothing) -> render a checklist of
// the generated items -> the business unchecks anything it doesn't want (or hits "Regenerate" to
// replace a single item with a fresh AI call) -> "Save Selected" POSTs /commit/{logId} with the
// kept indices, which is the only step that actually writes to the question bank / quiz course /
// flashcard course.
(function () {
    var card = document.getElementById('aiqCard');
    if (!card) return;

    var contentType = card.dataset.contentType; // "assignment-questions" | "quiz-questions" | "flashcards"
    var courseId = card.dataset.courseId || '';
    var isFlashcards = contentType === 'flashcards';
    var itemNoun = isFlashcards ? 'flashcard' : 'question';
    // Optional escape hatch for embedding pages (e.g. the assignment-creation form) that can't
    // afford this panel's default "reload the page" behavior on save, because a reload would
    // discard other in-progress form state. When set, the named window-scoped function is called
    // with the commit result instead of reloading — see business-assignment-new.ftl's
    // handleAiQuestionsSaved for an example.
    var onSavedFnName = card.dataset.onSaved || '';

    var form = document.getElementById('aiqForm');
    var modelGrid = document.getElementById('aiqModelGrid');
    var lockedBanner = document.getElementById('aiqLockedBanner');
    var usageBar = document.getElementById('aiqUsageBar');
    var usageText = document.getElementById('aiqUsageText');
    var usageFill = document.getElementById('aiqUsageFill');
    var generateBtn = document.getElementById('aiqGenerateBtn');
    var resultPanel = document.getElementById('aiqResultPanel');
    var reviewPanel = document.getElementById('aiqReviewPanel');
    var reviewList = document.getElementById('aiqReviewList');
    var reviewSaveBtn = document.getElementById('aiqReviewSaveBtn');
    var reviewDiscardBtn = document.getElementById('aiqReviewDiscardBtn');
    var reviewSummary = document.getElementById('aiqReviewSummary');
    var numItemsInput = document.getElementById('aiqNumItems');
    var examTitleInput = document.getElementById('aiqExamTitle');
    var topicRows = document.getElementById('aiqTopicRows');
    var addTopicBtn = document.getElementById('aiqAddTopic');

    var autoModeEnabled = true;
    var selectedModelKey = ''; // '' = auto
    var maxTopicsPerRequest = 20;
    var currentBatch = null; // { logId, items: [...] } while a preview is under review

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


    // ── Flashcard topic rows (add/remove) ──
    if (topicRows && addTopicBtn) {
        function addTopicRow() {
            if (topicRows.querySelectorAll('.aiq-topic-row').length >= maxTopicsPerRequest) return;
            var row = document.createElement('div');
            row.className = 'aiq-topic-row';
            row.innerHTML =
                '<input type="text" class="aiq-topic-name" aria-label="Topic name" placeholder="Topic name (e.g. Collections)">' +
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
            if (name && count > 0) {
                topics.push({ topicName: name, count: count, description: description });
            }
        });
        return topics;
    }

    function renderModels(models) {
        modelGrid.innerHTML = '';
        if (autoModeEnabled) {
            var autoCard = document.createElement('button');
            autoCard.type = 'button';
            autoCard.className = 'aiq-model-card is-active';
            autoCard.dataset.key = '';
            autoCard.innerHTML = '<div class="aiq-model-name">Auto <span class="aiq-cost-badge">recommended</span></div>' +
                '<div class="aiq-model-sub">Uses the configured default affordable model automatically.</div>';
            modelGrid.appendChild(autoCard);
        }
        models.forEach(function (m) {
            var e = document.createElement('button');
            e.type = 'button';
            e.className = 'aiq-model-card' + (!autoModeEnabled && m.isDefault ? ' is-active' : '');
            e.dataset.key = m.key;
            if (!autoModeEnabled && m.isDefault) selectedModelKey = m.key;
            // The price of one item on this model, from the server (the config's charge row).
            var each = isFlashcards ? m.creditsPerCard : m.creditsPerQuestion;
            var price = typeof each === 'number' && each > 0
                ? each.toLocaleString('en-IN') + ' credit' + (each === 1 ? '' : 's')
                    + ((isFlashcards ? m.cardPricing : m.questionPricing) === 'flat' ? ' per run' : ' per ' + itemNoun) : '';
            e.innerHTML = '<div class="aiq-model-name">' + escapeHtml(m.label) + '</div>' +
                '<div class="aiq-model-sub">' + escapeHtml(m.provider) + (price ? ' &middot; ' + escapeHtml(price) : '') + '</div>';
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

    // lockedBanner is display:flex (icon beside the message) — its DIRECT children become flex
    // items, so setting innerHTML to a flat "<i>…</i> text <a>…</a> more text" string put the
    // bare text nodes AND the <a> each in their own flex item, breaking "Get AI credits"/"to use
    // it." off into their own columns instead of flowing as one sentence. Always emitting exactly
    // two children — the icon, and everything else wrapped in one <span> — fixes that regardless
    // of what markup (links, etc.) the message contains.
    function lock(iconClass, html) {
        lockedBanner.style.display = '';
        lockedBanner.innerHTML = '<i class="fa-solid ' + iconClass + '" aria-hidden="true"></i><span>' + html + '</span>';
        form.style.display = 'none';
    }

    function loadModels() {
        return fetch('/api/business/ai-content/models')
            .then(function (r) { return r.json(); })
            .then(function (data) {
                autoModeEnabled = !!data.autoModeEnabled;
                if (numItemsInput && data.maxItemsPerRequest) {
                    numItemsInput.max = data.maxItemsPerRequest;
                }
                if (data.maxTopicsPerRequest) {
                    maxTopicsPerRequest = data.maxTopicsPerRequest;
                }
                if (!data.featureEnabled) {
                    lock('fa-circle-info', 'AI content generation is currently turned off.');
                    return;
                }
                if (!data.models || !data.models.length) {
                    lock('fa-circle-info', 'No AI model is configured on this server yet.');
                    return;
                }
                renderModels(data.models);
            })
            .catch(function () { /* leave form usable; generate() will surface any real error */ });
    }

    function setUsageBar(data) {
        if (data.unlimited) {
            usageBar.style.display = '';
            usageText.textContent = 'Unlimited AI content on your account.';
            usageFill.style.width = '0%';
            return;
        }
        usageBar.style.display = '';
        // The wallet pays for AI content (shared with interviews); go by the items left at the cheapest model.
        var items = typeof data.remainingItems === 'number' ? data.remainingItems : 0;
        usageText.textContent = data.balanceText + ' in your wallet (enough for about ' + items + ' item' + (items === 1 ? '' : 's') +
            '). Each item costs ' + data.itemPriceText + ' at the cheapest model.';
        var pct = data.limit > 0 ? Math.min(100, Math.round((data.used / data.limit) * 100)) : 100;
        usageFill.style.width = pct + '%';
        generateBtn.disabled = items <= 0;
    }

    function loadUsage() {
        return fetch('/api/business/ai-content/usage')
            .then(function (r) { return r.json(); })
            .then(function (data) {
                if (!data.featureEnabled) return; // already handled by loadModels()
                if (!data.hasAccess) {
                    lock('fa-lock', 'AI content generation is paid from your wallet, the same one as AI interviews. ' +
                        '<a href="/buy-credits?need=1&amp;next=' + encodeURIComponent(location.pathname) + '">Buy credits</a> to use it.');
                    return;
                }
                setUsageBar(data);
            })
            .catch(function () { /* non-fatal — usage display is informational */ });
    }

    function refreshUsageBar() {
        fetch('/api/business/ai-content/usage').then(function (r) { return r.json(); }).then(function (data) {
            if (data.featureEnabled && data.hasAccess) setUsageBar(data);
        }).catch(function () {});
    }

    function showResult(html, isError) {
        resultPanel.style.display = '';
        resultPanel.className = isError ? 'admin-alert admin-alert-error' : 'admin-alert admin-alert-success';
        resultPanel.innerHTML = html;
    }

    // ── Rendering one previewed item as a reviewable card ──

    function questionItemHtml(q) {
        var parts = ['<div class="aiq-review-text">' + escapeHtml(q.questionText || '') + '</div>'];
        parts.push('<div class="aiq-review-meta"><span class="asn-type-pill">' + escapeHtml((q.type || 'MCQ').replace(/_/g, ' ')) + '</span>' +
            (q.difficulty ? ' <span class="asn-type-pill">' + escapeHtml(q.difficulty) + '</span>' : '') +
            (q.topic ? ' <span class="asn-type-pill">' + escapeHtml(q.topic) + '</span>' : '') + '</div>');
        var options = [['A', q.optionA], ['B', q.optionB], ['C', q.optionC], ['D', q.optionD]]
            .filter(function (p) { return p[1]; });
        if (options.length) {
            var correctSet = q.correctAnswers && q.correctAnswers.length ? q.correctAnswers : (q.correctAnswer ? [q.correctAnswer] : []);
            var optHtml = options.map(function (p) {
                var isCorrect = correctSet.indexOf(p[0]) !== -1;
                return '<li' + (isCorrect ? ' class="aiq-review-correct"' : '') + '>' + p[0] + '. ' + escapeHtml(p[1]) +
                    (isCorrect ? ' <i class="fa-solid fa-check" aria-hidden="true"></i>' : '') + '</li>';
            }).join('');
            parts.push('<ul class="aiq-review-options">' + optHtml + '</ul>');
        } else if (q.correctAnswer) {
            parts.push('<div class="aiq-review-meta">Answer: ' + escapeHtml(q.correctAnswer) + '</div>');
        }
        return parts.join('');
    }

    function flashcardItemHtml(c) {
        return '<div class="aiq-review-text"><strong>Front:</strong> ' + escapeHtml(c.front || '') + '</div>' +
            '<div class="aiq-review-text"><strong>Back:</strong> ' + escapeHtml(c.back || '') + '</div>' +
            '<div class="aiq-review-meta"><span class="asn-type-pill">' + escapeHtml(c.topicName || 'General') + '</span></div>';
    }

    function itemHtml(item) {
        return isFlashcards ? flashcardItemHtml(item) : questionItemHtml(item);
    }

    function renderReview(logId, items) {
        currentBatch = { logId: logId, items: items };
        reviewList.innerHTML = '';
        items.forEach(function (item, index) {
            var row = document.createElement('div');
            row.className = 'aiq-review-item';
            row.dataset.index = index;
            // Explicit aria-label on both controls — the checkbox's <label> wraps no visible
            // text (just the box) and the regen button's only cue is a `title`, which screen
            // readers don't reliably announce, so a reviewer working through 10-20 generated
            // items would otherwise hear an unlabeled "checkbox" / "button" repeated N times.
            row.innerHTML =
                '<label class="aiq-review-checkbox"><input type="checkbox" checked ' +
                'aria-label="Keep ' + itemNoun + ' ' + (index + 1) + '"></label>' +
                '<div class="aiq-review-body">' + itemHtml(item) + '</div>' +
                '<button type="button" class="admin-btn admin-btn-sm aiq-review-regen" title="Regenerate this item" ' +
                'aria-label="Regenerate ' + itemNoun + ' ' + (index + 1) + '">' +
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

    reviewList && reviewList.addEventListener('change', function (e) {
        if (e.target.matches('input[type=checkbox]')) updateReviewSummary();
    });

    reviewList && reviewList.addEventListener('click', function (e) {
        var btn = e.target.closest('.aiq-review-regen');
        if (!btn || !currentBatch) return;
        var row = btn.closest('.aiq-review-item');
        var index = parseInt(row.dataset.index, 10);
        var originalBtnHtml = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i>';

        fetch('/api/business/ai-content/regenerate/' + currentBatch.logId + '/' + index, { method: 'POST' })
            .then(readReply)
            .then(function (res) {
                btn.disabled = false;
                btn.innerHTML = originalBtnHtml;
                if (!res.ok) {
                    showResult(escapeHtml(res.body.error || 'Could not regenerate this item.'), true);
                    return;
                }
                var replacement = isFlashcards ? res.body.flashcard : res.body.question;
                currentBatch.items[index] = replacement;
                row.querySelector('.aiq-review-body').innerHTML = itemHtml(replacement);
                refreshUsageBar();
            })
            .catch(function () {
                btn.disabled = false;
                btn.innerHTML = originalBtnHtml;
                showResult('Could not reach the server. Please try again.', true);
            });
    });

    function commitBatch(keepIndices) {
        if (!currentBatch) return;
        var saveOriginalHtml = reviewSaveBtn.innerHTML;
        var discardOriginalHtml = reviewDiscardBtn.innerHTML;
        reviewSaveBtn.disabled = true;
        reviewDiscardBtn.disabled = true;
        reviewSaveBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> Saving…';

        fetch('/api/business/ai-content/commit/' + currentBatch.logId, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ keepIndices: keepIndices })
        })
            .then(readReply)
            .then(function (res) {
                if (!res.ok) {
                    reviewSaveBtn.disabled = false;
                    reviewDiscardBtn.disabled = false;
                    reviewSaveBtn.innerHTML = saveOriginalHtml;
                    reviewDiscardBtn.innerHTML = discardOriginalHtml;
                    showResult(escapeHtml(res.body.error || 'Could not save the selected items.'), true);
                    return;
                }
                var r = res.body;
                reviewPanel.style.display = 'none';
                var msg = keepIndices.length === 0
                    ? 'Discarded — nothing was added.'
                    : r.saved + ' ' + itemNoun + (r.saved === 1 ? '' : 's') + ' added' +
                        (r.skippedDuplicates > 0 ? ', ' + r.skippedDuplicates + ' skipped as duplicates' : '') + '.';

                var onSaved = onSavedFnName && window[onSavedFnName];
                if (onSaved) {
                    // Hand off to the embedding page instead of reloading — restore this panel to
                    // its ready state so another batch can be generated right away.
                    showResult(msg, false);
                    reviewList.innerHTML = '';
                    currentBatch = null;
                    form.style.display = '';
                    reviewSaveBtn.disabled = false;
                    reviewDiscardBtn.disabled = false;
                    reviewSaveBtn.innerHTML = saveOriginalHtml;
                    reviewDiscardBtn.innerHTML = discardOriginalHtml;
                    onSaved(r, keepIndices);
                    return;
                }
                showResult(msg + ' Reloading…', false);
                setTimeout(function () { window.location.reload(); }, 1500);
            })
            .catch(function () {
                reviewSaveBtn.disabled = false;
                reviewDiscardBtn.disabled = false;
                reviewSaveBtn.innerHTML = saveOriginalHtml;
                reviewDiscardBtn.innerHTML = discardOriginalHtml;
                showResult('Could not reach the server. Please try again.', true);
            });
    }

    reviewSaveBtn && reviewSaveBtn.addEventListener('click', function () {
        var keepIndices = [];
        reviewList.querySelectorAll('.aiq-review-item').forEach(function (row) {
            if (row.querySelector('input[type=checkbox]').checked) {
                keepIndices.push(parseInt(row.dataset.index, 10));
            }
        });
        commitBatch(keepIndices);
    });

    reviewDiscardBtn && reviewDiscardBtn.addEventListener('click', function () {
        commitBatch([]);
    });

    // ── "Write questions from my syllabus": upload a PDF / Word / text file; its text (capped on the
    //    server) is sent with the instructions so the AI keeps to it. Added next to the instructions box
    //    on every page that has the generator.
    (function addSyllabusBox() {
        var instr = el('aiqInstructions');
        if (!instr || el('aiqSyllabus')) return;
        var field = instr.closest('.asn-field') || instr.parentNode;
        var box = document.createElement('div');
        box.className = 'asn-field';
        box.innerHTML = '<label for="aiqSyllabusFile">Syllabus <span class="asn-hint">(optional: PDF, Word or text, up to 5 MB; questions will come from it)</span></label>'
            + '<input type="file" id="aiqSyllabusFile" accept=".pdf,.docx,.txt,application/pdf">'
            + '<p class="asn-hint" id="aiqSyllabusStatus" role="status" style="margin:6px 0"></p>'
            + '<textarea id="aiqSyllabus" rows="4" maxlength="4000" placeholder="Or paste the syllabus topics here"></textarea>';
        field.parentNode.insertBefore(box, field.nextSibling);
        var fileInput = el('aiqSyllabusFile');
        var status = el('aiqSyllabusStatus');
        fileInput.addEventListener('change', function () {
            var f = fileInput.files && fileInput.files[0];
            if (!f) return;
            var fd = new FormData();
            fd.append('file', f);
            status.textContent = 'Reading ' + f.name + '…';
            fetch('/api/business/ai-content/syllabus-text', { method: 'POST', body: fd })
                .then(readReply)
                .then(function (res) {
                    if (!res.ok) { status.textContent = (res.body && res.body.error) || 'Couldn’t read that file.'; return; }
                    el('aiqSyllabus').value = res.body.text || '';
                    status.textContent = res.body.truncated
                        ? 'Done. It was long, so only the first ' + res.body.maxChars + ' characters are used. Trim it to the part you want.'
                        : 'Done. Check the text below, then generate.';
                })
                .catch(function () { status.textContent = 'Couldn’t reach the server. Please try again.'; })
                // Cleared so choosing the same file again (after editing it, or after an error) fires change.
                .then(function () { fileInput.value = ''; });
        });
    })();

    function instructionsWithSyllabus() {
        var base = val('aiqInstructions');
        var syl = val('aiqSyllabus');
        if (!syl) return base;
        return (base ? base + '\n\n' : '') + 'Write every item from this syllabus only (stay within its topics):\n' + syl;
    }

    function buildPayload() {
        if (isFlashcards) {
            return {
                subject: val('aiqSubject'),
                difficulty: el('aiqDifficulty') ? el('aiqDifficulty').value : null,
                additionalInstructions: instructionsWithSyllabus(),
                topics: collectTopics(),
                modelKey: selectedModelKey
            };
        }
        return {
            examTitle: val('aiqExamTitle'),
            subject: val('aiqSubject'),
            topic: val('aiqTopic'),
            questionType: el('aiqType') ? el('aiqType').value : null,
            difficulty: el('aiqDifficulty') ? el('aiqDifficulty').value : null,
            additionalInstructions: instructionsWithSyllabus(),
            numItems: parseInt(numItemsInput.value, 10) || 0,
            modelKey: selectedModelKey
        };
    }

    // Bound to the button's click (not the form's submit) — #aiqForm is a plain <div> on some
    // pages precisely so it can be embedded inside another real <form> (e.g. the assignment-
    // creation page's own #newAsnForm) without becoming an illegal nested <form>, which browsers
    // silently drop from the DOM, taking every field inside it down with it. See generateBtn's
    // type="button" in the template — this must never rely on native form-submit semantics.
    function markInvalid(field, message) {
        // field.focus() below scrolls it into view in the common case, but not if it's inside a
        // currently-inactive tab panel (display:none can't be focused at all) — scrollTo here
        // covers that too, and is a no-op if focus() already handled it.
        if (window.IqToast) IqToast.show(message, 'error', { scrollTo: field });
        if (field) {
            field.classList.add('is-invalid');
            field.focus();
            field.addEventListener('input', function clear() {
                field.classList.remove('is-invalid');
                field.removeEventListener('input', clear);
            });
        } else {
            // No single field to blame (e.g. a whole topic-row list) — the inline banner
            // below still carries the message even without IqToast/a red field to point at.
            showResult(message, true);
        }
    }

    generateBtn.addEventListener('click', function (e) {
        e.preventDefault();
        var payload = buildPayload();

        if (isFlashcards) {
            if (!payload.topics.length) {
                markInvalid(null, 'Add at least one topic with a name and a card count.');
                return;
            }
        } else {
            if (examTitleInput && !payload.examTitle) {
                markInvalid(examTitleInput, 'Please enter an exam/assessment title.');
                return;
            }
            if (payload.numItems < 1) {
                markInvalid(numItemsInput, 'Please enter how many ' + itemNoun + 's to generate.');
                return;
            }
        }

        var originalBtnHtml = generateBtn.innerHTML;
        generateBtn.disabled = true;
        generateBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> Generating…';
        resultPanel.style.display = 'none';

        var endpoint = '/api/business/ai-content/preview/' + contentType + (courseId ? '/' + courseId : '');

        fetch(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        })
            .then(readReply)
            .then(function (res) {
                generateBtn.disabled = false;
                generateBtn.innerHTML = originalBtnHtml;
                if (!res.ok) {
                    showResult(escapeHtml(res.body.error || 'Could not generate content.'), true);
                    return;
                }
                var r = res.body;
                var items = isFlashcards ? r.flashcards : r.questions;
                if (!items || !items.length) {
                    showResult('The AI didn\'t return any usable ' + itemNoun + 's. Please try again.', true);
                    return;
                }
                refreshUsageBar();
                renderReview(r.logId, items);
            })
            .catch(function () {
                generateBtn.disabled = false;
                generateBtn.innerHTML = originalBtnHtml;
                showResult('Could not reach the server. Please try again.', true);
            });
    });

    loadModels().then(loadUsage);
})();
