/**
 * Shared Chart.js init helpers + filter-bar behavior for the analytics dashboards
 * (learner progress, hiring analytics, admin dashboards). API: ANCharts.line/bar/multiBar/doughnut
 * (canvasId, dataId, opts); opts: label, color, horizontal, area, and percent (value axis 0-100). Requires Chart.js (loaded separately,
 * see the CDN <script> tag on each dashboard template) and expects each chart's
 * data to be embedded as a JSON <script type="application/json"> tag, read here
 * rather than inlined into onclick-style attributes.
 */
(function () {
    'use strict';

    // Brand palette, orange-led: orange, deep orange, pink, slate, then lighter/darker steps of the
    // same family for charts with more series. No blue/indigo/teal: series read as one product.
    var PALETTE = ['#ff6a00', '#c2410c', '#ff3d81', '#64748b', '#fb923c', '#9a3412', '#f472b6', '#94a3b8'];
    // Templates and the server still pass older hexes (opts.color, RadialStat colors, doughnut
    // data.colors): remap them here so every dashboard updates from one place. Green/amber/red stay
    // only where they mean strong/moderate/weak (the topic split doughnut).
    var LEGACY = {
        '#2a78d6': '#ff6a00', '#eb6834': '#ff6a00', '#1baf7a': '#c2410c', '#eda100': '#fb923c',
        '#e87ba4': '#ff3d81', '#4a3aa7': '#64748b', '#7c3aed': '#ff6a00', '#6366f1': '#64748b',
        '#10b981': '#c2410c', '#0ea5e9': '#64748b',
        '#008300': '#16a34a', '#0ca30c': '#16a34a',
        '#e34948': '#ef4444', '#fab219': '#f59e0b', '#d03b3b': '#ef4444'
    };
    function brand(c) { return (c && LEGACY[String(c).toLowerCase()]) || c; }
    function hexA(hex, a) {
        var h = String(hex).replace('#', '');
        if (h.length !== 6) return hex;
        return 'rgba(' + parseInt(h.slice(0, 2), 16) + ',' + parseInt(h.slice(2, 4), 16) + ',' + parseInt(h.slice(4, 6), 16) + ',' + a + ')';
    }
    /* Scriptable fill: a soft gradient along the bar/area instead of one flat block of colour. */
    function gradientFill(color, horizontal, fromA, toA) {
        return function (ctx) {
            var area = ctx.chart.chartArea;
            if (!area) return hexA(color, fromA);
            var g = horizontal
                ? ctx.chart.ctx.createLinearGradient(area.left, 0, area.right, 0)
                : ctx.chart.ctx.createLinearGradient(0, area.bottom, 0, area.top);
            g.addColorStop(0, hexA(color, toA));
            g.addColorStop(1, hexA(color, fromA));
            return g;
        };
    }
    // Theme-aware: the light-theme grey grid lines glared on dark-mode cards.
    var DARK = document.documentElement.getAttribute('data-theme') === 'dark';
    var MUTED = DARK ? '#94a3b8' : '#64748b';
    var GRID = DARK ? 'rgba(148, 163, 184, 0.18)' : '#e2e8f0';
    var SURFACE = DARK ? '#1a2332' : '#ffffff';

    /* Category axis for a time series whose labels repeat (several quiz attempts on "12 Nov"):
       Chart.js auto-skip kept printing the same date five times. Show each date once, at its first
       point, and thin those to about `max` evenly spaced labels; tooltips still name every point. */
    function dedupedTicks(labels, max) {
        var firsts = [];
        labels.forEach(function (l, i) { if (i === 0 || String(l) !== String(labels[i - 1])) firsts.push(i); });
        if (firsts.length === labels.length) return null; // no repeats: Chart.js auto-skip is fine
        var step = Math.max(1, Math.ceil(firsts.length / max));
        var show = {};
        firsts.forEach(function (idx, n) { if (n % step === 0) show[idx] = true; });
        return {
            autoSkip: false,
            maxRotation: 0,
            callback: function (value, index) { return show[index] ? String(labels[index]) : ''; }
        };
    }

    // Chart.js itself is loaded from a separate CDN <script> tag (see each dashboard
    // template) so a slow/unreachable CDN doesn't block the rest of the page — but that
    // means it can also simply fail to load (network hiccup, ad-blocker, CDN outage), in
    // which case `Chart` is never defined here. Every dashboard template calls
    // `ANCharts.line/bar/doughnut(...)` unconditionally from its own DOMContentLoaded
    // handler, so window.ANCharts still has to exist and its methods still have to be
    // safe to call — they just render nothing — instead of the whole IIFE throwing on the
    // very first line below and taking the unrelated filter-bar dropdown logic further
    // down this file with it.
    var chartJsAvailable = typeof Chart !== 'undefined';
    if (!chartJsAvailable) {
        console.warn('dashboard-charts.js: Chart.js failed to load — charts will not render.');
    } else {
        Chart.defaults.font.family = "system-ui, -apple-system, 'Segoe UI', sans-serif";
        Chart.defaults.color = MUTED;
        Chart.defaults.plugins.legend.labels.usePointStyle = true;
        Chart.defaults.plugins.legend.labels.boxWidth = 8;
        Chart.defaults.plugins.legend.labels.boxHeight = 8;

        // Screen readers get nothing from a <canvas>: every chart becomes role="img" with a label
        // made of its card title and its numbers ("Quiz scores. Score — 12 Nov: 60, 14 Nov: 75…").
        Chart.register({
            id: 'iqA11yLabel',
            afterUpdate: function (chart) {
                var canvas = chart.canvas;
                if (!canvas) return;
                var labels = (chart.data && chart.data.labels) || [];
                var MAX = 12;
                var parts = ((chart.data && chart.data.datasets) || []).map(function (ds) {
                    var values = ds.data || [];
                    var points = values.slice(0, MAX).map(function (v, i) {
                        var n = (v && typeof v === 'object') ? (v.y != null ? v.y : v.x) : v;
                        return (labels[i] != null ? labels[i] + ': ' : '') + n;
                    });
                    return (ds.label ? ds.label + ' — ' : '') + points.join(', ') + (values.length > MAX ? ', …' : '');
                });
                var card = canvas.closest('.an-card, .card, section');
                var heading = card && card.querySelector('h2, h3, h4, .an-card-title');
                var title = heading ? heading.textContent.replace(/\s+/g, ' ').trim() : 'Chart';
                canvas.setAttribute('role', 'img');
                canvas.setAttribute('aria-label', title + '. ' + parts.join('. '));
            }
        });
    }

    function datasets_single(data) { return !data.series || data.series.length === 1; }

    function readData(id) {
        var el = document.getElementById(id);
        if (!el) return null;
        try { return JSON.parse(el.textContent); } catch (e) { return null; }
    }

    function baseGrid(display) {
        return { display: !!display, color: GRID, drawTicks: false };
    }

    /* Every series is all-zero/empty → a chart would just draw a blank 0–1.0 grid (the Y axis
       defaults to 0…1 with decimal ticks). Swap the canvas for the same empty-state card the
       server-rendered "no data" branches use. Returns true when it replaced the chart. */
    function showEmptyIfNoData(canvas, series) {
        var hasValue = series.some(function (arr) {
            return (arr || []).some(function (v) { return Number(v) > 0; });
        });
        if (hasValue) return false;
        var wrap = canvas.parentElement;
        if (!wrap) return false;
        wrap.style.height = 'auto';
        wrap.innerHTML = '<div class="an-empty">Nothing to chart yet — all values are zero.</div>';
        return true;
    }

    /* Counts are whole numbers — don't let Chart.js label the axis 0.5, 1.5, … */
    var COUNT_TICKS = { precision: 0 };

    /* The value axis: starts at 0 (never below), whole-number ticks; opts.percent fixes it at 0-100
       so a 40% score doesn't fill the whole chart. */
    function valueAxis(opts, grid) {
        var axis = { beginAtZero: true, min: 0, grid: grid, ticks: COUNT_TICKS };
        if (opts && opts.percent) {
            axis.max = 100;
            axis.ticks = { precision: 0, stepSize: 25, callback: function (v) { return v + '%'; } };
        }
        return axis;
    }

    window.ANCharts = {
        palette: PALETTE,
        brand: brand,

        line: function (canvasId, dataId, opts) {
            if (!chartJsAvailable) return null;
            var data = readData(dataId);
            var canvas = document.getElementById(canvasId);
            if (!data || !canvas || !data.labels || !data.labels.length) return null;
            opts = opts || {};
            if (showEmptyIfNoData(canvas, (data.series || [{ data: data.values }]).map(function (s) { return s.data; }))) return null;
            var datasets = (data.series || [{ label: opts.label || '', data: data.values }]).map(function (s, i) {
                return {
                    label: s.label,
                    data: s.data,
                    borderColor: PALETTE[i % PALETTE.length],
                    backgroundColor: gradientFill(PALETTE[i % PALETTE.length], false, 0.28, 0.02),
                    // Single-series trends get the soft area fill too — a bare 2px line on a
                    // white card looked unfinished next to the gradient KPI tiles.
                    fill: !!opts.area || datasets_single(data),
                    pointBackgroundColor: SURFACE,
                    pointBorderColor: PALETTE[i % PALETTE.length],
                    // Monotone curves never overshoot the data: a smoothed (tension) line dipped
                    // below 0 between a zero day and a spike.
                    cubicInterpolationMode: 'monotone',
                    pointRadius: data.labels.length > 20 ? 0 : 3,
                    pointHoverRadius: 5,
                    borderWidth: 2
                };
            });
            return new Chart(canvas, {
                type: 'line',
                data: { labels: data.labels, datasets: datasets },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    // Room past the last point: a spike on the final day was clipped at the edge (QA #32).
                    layout: { padding: { top: 8, right: 14 } },
                    interaction: { mode: 'index', intersect: false },
                    plugins: { legend: { display: datasets.length > 1 } },
                    scales: {
                        x: { grid: { display: false }, ticks: dedupedTicks(data.labels, 5) || { maxRotation: 0, autoSkipPadding: 12 } },
                        y: valueAxis(opts, baseGrid(true))
                    }
                }
            });
        },

        bar:function (canvasId, dataId, opts) {
            if (!chartJsAvailable) return null;
            var data = readData(dataId);
            var canvas = document.getElementById(canvasId);
            if (!data || !canvas || !data.labels || !data.labels.length) return null;
            opts = opts || {};
            if (showEmptyIfNoData(canvas, [data.values])) return null;
            /* Per-bar drill-down: if the embedded data carries a `urls` array (one entry
               per label, nullable), clicking a bar navigates to that assignment/item's
               detail page instead of doing nothing. */
            var urls = Array.isArray(data.urls) ? data.urls : null;
            var hasLinks = !!urls && urls.some(function (u) { return !!u; });
            /* Category labels (assignment/course names) can be long: Chart.js used to rotate
               them diagonally, where they collided and squeezed the plot. Keep them level and
               shorten with an ellipsis — the tooltip still shows the full name. */
            var maxLen = opts.horizontal ? 22 : 14;
            var categoryTicks = {
                maxRotation: 0,
                autoSkip: true,
                autoSkipPadding: 10,
                callback: function (value) {
                    var label = String(this.getLabelForValue(value));
                    return label.length > maxLen ? label.slice(0, maxLen - 1) + '…' : label;
                }
            };
            return new Chart(canvas, {
                type: 'bar',
                data: {
                    labels: data.labels,
                    datasets: [{
                        label: opts.label || '',
                        data: data.values,
                        backgroundColor: gradientFill(brand(opts.color) || PALETTE[0], !!opts.horizontal, 1, 0.55),
                        hoverBackgroundColor: brand(opts.color) || PALETTE[0],
                        borderRadius: 6,

                        maxBarThickness: 34
                    }]
                },
                options: {
                    indexAxis: opts.horizontal ? 'y' : 'x',
                    responsive: true,
                    maintainAspectRatio: false,
                    plugins: { legend: { display: false } },
                    scales: opts.horizontal ? {
                        x: valueAxis(opts, baseGrid(true)),
                        y: { grid: { display: false }, ticks: categoryTicks }
                    } : {
                        x: { grid: { display: false }, ticks: categoryTicks },
                        y: valueAxis(opts, baseGrid(true))
                    },
                    onClick: hasLinks ? function (evt, elements) {
                        if (!elements.length) return;
                        var url = urls[elements[0].index];
                        if (url) window.location.href = url;
                    } : undefined,
                    onHover: hasLinks ? function (evt, elements) {
                        evt.native.target.style.cursor = elements.length ? 'pointer' : 'default';
                    } : undefined
                }
            });
        },

        multiBar: function (canvasId, dataId) {
            if (!chartJsAvailable) return null;
            var data = readData(dataId);
            var canvas = document.getElementById(canvasId);
            if (!data || !canvas || !data.labels || !data.labels.length) return null;
            var datasets = (data.series || []).map(function (s, i) {
                return { label: s.label, data: s.data, backgroundColor: PALETTE[i % PALETTE.length], borderRadius: 6, maxBarThickness: 28 };
            });
            return new Chart(canvas, {
                type: 'bar',
                data: { labels: data.labels, datasets: datasets },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    plugins: { legend: { display: datasets.length > 1 } },
                    scales: { x: { grid: { display: false } }, y: { beginAtZero: true, grid: baseGrid(true) } }
                }
            });
        },

        doughnut: function (canvasId, dataId) {
            if (!chartJsAvailable) return null;
            var data = readData(dataId);
            var canvas = document.getElementById(canvasId);
            if (!data || !canvas || !data.labels || !data.labels.length) return null;
            return new Chart(canvas, {
                type: 'doughnut',
                data: {
                    labels: data.labels,
                    datasets: [{
                        data: data.values,
                        backgroundColor: (data.colors || PALETTE).map(brand),
                        borderWidth: 3,
                        hoverOffset: 6,
                        borderColor: SURFACE
                    }]
                },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    cutout: '68%',
                    plugins: { legend: { position: 'bottom' } }
                }
            });
        }
    };

    /* ── Brand-new accounts: one summary panel instead of a wall of empty charts ──
       A new learner/organisation saw ~10 chart cards in a row all saying "No data yet", which
       reads as a broken dashboard. After the charts have rendered (or swapped themselves for the
       empty state), every chart grid whose cards are ALL empty is hidden, and a single panel
       explains that analytics appear once there's activity. Grids with any real data stay. */
    window.addEventListener('load', function () {
        setTimeout(function () {
            var root = document.querySelector('.an-root');
            if (!root) return;
            var hidden = 0, firstHidden = null;
            root.querySelectorAll('.an-grid').forEach(function (grid) {
                var cards = grid.querySelectorAll(':scope > .an-card');
                if (!cards.length) return;
                var allEmpty = Array.prototype.every.call(cards, function (c) {
                    return c.querySelector('.an-empty') && !c.querySelector('canvas');
                });
                if (!allEmpty) return;
                if (!firstHidden) firstHidden = grid;
                grid.hidden = true;
                hidden += cards.length;
            });
            if (hidden < 4 || !firstHidden) {
                // Only a couple of empty cards — un-hide, that's normal partial data.
                if (firstHidden) root.querySelectorAll('.an-grid[hidden]').forEach(function (g) { g.hidden = false; });
                return;
            }
            var panel = document.createElement('div');
            panel.className = 'an-card an-empty-summary';
            panel.innerHTML =
                '<div class="an-empty-summary-icon" aria-hidden="true"><i class="fa-solid fa-chart-line"></i></div>' +
                '<div><div class="an-card-title">Your analytics will appear here</div>' +
                '<p class="an-card-subtitle">' + hidden + ' charts — trends, proficiency, time spent and more — fill in automatically as activity comes in.</p></div>';
            firstHidden.parentNode.insertBefore(panel, firstHidden);
        }, 0);
    });

    /* ── Filter bar: submits the form on preset change; toggles custom range ── */
    document.addEventListener('DOMContentLoaded', function () {
        var select = document.getElementById('an-range-select');
        var customRow = document.getElementById('an-custom-range');
        var form = document.getElementById('an-filter-form');
        if (!select || !form) return;

        function syncCustomVisibility() {
            if (customRow) customRow.style.display = select.value === 'custom' ? 'flex' : 'none';
        }
        syncCustomVisibility();

        select.addEventListener('change', function () {
            syncCustomVisibility();
            if (select.value !== 'custom') form.submit();
        });
    });
})();
