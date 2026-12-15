/**
 * IntQues – UX Animations
 * Handles: ripple effect, scroll-reveal, stagger-children, btn-glow on CTAs
 */
(function () {
    'use strict';

    /* ─────────────────────────────────────────
       1. RIPPLE — attach to every .ripple-btn
    ───────────────────────────────────────── */
    function createRipple(e) {
        var btn = e.currentTarget;
        var circle = document.createElement('span');
        var diameter = Math.max(btn.clientWidth, btn.clientHeight);
        var radius = diameter / 2;
        var rect = btn.getBoundingClientRect();

        circle.classList.add('ripple-circle');
        circle.style.width  = circle.style.height = diameter + 'px';
        circle.style.left   = (e.clientX - rect.left - radius) + 'px';
        circle.style.top    = (e.clientY - rect.top  - radius) + 'px';

        var existing = btn.querySelector('.ripple-circle');
        if (existing) existing.remove();

        btn.appendChild(circle);
    }

    function attachRipples() {
        document.querySelectorAll('.ripple-btn').forEach(function (btn) {
            btn.removeEventListener('mousedown', createRipple);
            btn.addEventListener('mousedown', createRipple);
        });
    }

    /* ─────────────────────────────────────────
       2. AUTO-UPGRADE main CTA buttons
          (add ripple-btn + btn-glow classes)
    ───────────────────────────────────────── */
    var CTA_SELECTORS = [
        '.pricing-btn-primary',
        '.cp-main-button',
        '.certificate-btn-primary',
        '.demo-cta-btn',
        '.of-btn-enroll',
        '.of-btn-o',
        '.od-btn-enroll',
        '.od-btn-enroll-lg',
        '.course-btn-primary',
        '.lcb-btn',
    ];

    function upgradeCTAs() {
        CTA_SELECTORS.forEach(function (sel) {
            document.querySelectorAll(sel).forEach(function (el) {
                el.classList.add('btn-glow', 'ripple-btn');
            });
        });
    }

    /* ─────────────────────────────────────────
       3. SCROLL-REVEAL via IntersectionObserver
    ───────────────────────────────────────── */
    function initScrollReveal() {
        var REVEAL_SELECTOR = '.section-reveal, .stagger-children, .reveal-left, .reveal-right, .reveal-scale';

        if (!('IntersectionObserver' in window) || !document.documentElement.classList.contains('js-anim')) {
            document.querySelectorAll(REVEAL_SELECTOR).forEach(function (el) {
                el.classList.add('is-visible');
            });
            return;
        }

        var pending = [];
        var observer = new IntersectionObserver(function (entries) {
            entries.forEach(function (entry) {
                if (entry.isIntersecting) {
                    entry.target.classList.add('is-visible');
                    observer.unobserve(entry.target);
                }
            });
        }, { threshold: 0, rootMargin: '0px 0px 80px 0px' });

        document.querySelectorAll(REVEAL_SELECTOR).forEach(function (el) {
            pending.push(el);
            observer.observe(el);
        });

        // A jump (anchor link, find-in-page, restored scroll position) skips past sections without
        // them ever intersecting, so anything already above the fold is shown at once.
        var ticking = false;
        function revealPassed() {
            ticking = false;
            var vh = window.innerHeight;
            pending = pending.filter(function (el) {
                if (el.classList.contains('is-visible')) return false;
                if (el.getBoundingClientRect().top < vh) {
                    el.classList.add('is-visible');
                    observer.unobserve(el);
                    return false;
                }
                return true;
            });
            if (!pending.length) {
                window.removeEventListener('scroll', onScroll);
                window.removeEventListener('hashchange', revealPassed);
            }
        }
        function onScroll() {
            if (!ticking) { ticking = true; requestAnimationFrame(revealPassed); }
        }
        window.addEventListener('scroll', onScroll, { passive: true });
        window.addEventListener('hashchange', revealPassed);
        revealPassed();
    }

    /* ─────────────────────────────────────────
       4. AUTO-MARK sections for reveal
    ───────────────────────────────────────── */
    var SECTION_HEADERS = [
        '.testimonials-header',
        '.faq-header',
    ];

    var GRID_SELECTORS = [
        '.testimonials-grid',
    ];

    function autoMarkReveal() {
        SECTION_HEADERS.forEach(function (sel) {
            document.querySelectorAll(sel).forEach(function (el) {
                el.classList.add('section-reveal');
            });
        });

        GRID_SELECTORS.forEach(function (sel) {
            document.querySelectorAll(sel).forEach(function (el) {
                el.classList.add('stagger-children');
            });
        });
    }

    /* ─────────────────────────────────────────
       5. FLOATING ANIMATION on hero orbs
          (adds slight continuous drift)
    ───────────────────────────────────────── */
    function injectFloatKeyframes() {
        if (document.getElementById('ux-float-keyframes')) return;
        var style = document.createElement('style');
        style.id = 'ux-float-keyframes';
        style.textContent = [
            '@keyframes uxFloat {',
            '  0%,100% { transform: translateY(0px) scale(1); }',
            '  50%      { transform: translateY(-18px) scale(1.04); }',
            '}',
            '.cp-bg-glow { animation: uxFloat 11s ease-in-out infinite 3s !important; }',
        ].join('\n');
        document.head.appendChild(style);
    }

    /* ─────────────────────────────────────────
       6. COUNTER ANIMATION — animated number roll-up
          Generic utility: any element with
          data-counter-target="1000" (+ optional
          data-counter-suffix="+") counts up from 0
          once it scrolls into view. Used by the
          homepage trust-stats section and reusable
          anywhere else a number should animate in.
    ───────────────────────────────────────── */
    function initCounterAnimation() {
        document.querySelectorAll('[data-counter-target]').forEach(function (el) {
            var target = parseInt(el.getAttribute('data-counter-target'), 10);
            if (isNaN(target)) return;
            var suffix = el.getAttribute('data-counter-suffix') || '';
            var duration = 1400;
            var startTime = null;
            var started = false;

            function step(timestamp) {
                if (!startTime) startTime = timestamp;
                var progress = Math.min((timestamp - startTime) / duration, 1);
                var ease = 1 - Math.pow(1 - progress, 3);
                el.textContent = Math.round(ease * target) + suffix;
                if (progress < 1) requestAnimationFrame(step);
            }

            function start() {
                if (started) return;
                started = true;
                el.classList.add('is-counted'); /* releases any opacity/transform reveal-gate CSS */
                requestAnimationFrame(step);
            }

            if ('IntersectionObserver' in window) {
                var obs = new IntersectionObserver(function (entries) {
                    if (entries[0].isIntersecting) {
                        start();
                        obs.disconnect();
                    }
                }, { threshold: 0.4 });
                obs.observe(el.closest('section') || el);
            } else {
                start();
            }
        });
    }

    /* ─────────────────────────────────────────
       7. NAVBAR — glass morphism on scroll
    ───────────────────────────────────────── */
    function initNavbarScroll() {
        var navbar = document.querySelector('.navbar');
        if (!navbar) return;

        function onScroll() {
            if (window.scrollY > 12) {
                navbar.classList.add('scrolled');
            } else {
                navbar.classList.remove('scrolled');
            }
        }

        window.addEventListener('scroll', onScroll, { passive: true });
        onScroll();
    }

    /* ─────────────────────────────────────────
       8. INFINITE MARQUEE — popular offerings
          Cards clone themselves and scroll
          continuously. Pauses on hover.
    ───────────────────────────────────────── */
    function initMarquees() {
        document.querySelectorAll('[data-marquee]').forEach(function (track) {
            var cards = Array.from(track.children);
            if (cards.length === 0) return;

            /* Clone all cards for seamless loop (original + clone = 200%) */
            cards.forEach(function (card) {
                var clone = card.cloneNode(true);
                clone.setAttribute('aria-hidden', 'true');
                /* Prevent duplicate interactive elements in clones */
                clone.querySelectorAll('a, button').forEach(function (el) {
                    el.setAttribute('tabindex', '-1');
                });
                track.appendChild(clone);
            });

            /* Speed: ~6s per card, min 20s, max 60s */
            var dur = Math.min(60, Math.max(20, cards.length * 7));
            track.style.setProperty('--marquee-dur', dur + 's');
            track.classList.add('marquee-ready');
        });
    }

    /* ─────────────────────────────────────────
       9. AUTO-PLAY — sc-track carousels
          Advances automatically, pauses on
          hover or touch, loops back to start.
    ───────────────────────────────────────── */
    /* Content that moves by itself stays still for people who asked for less motion (WCAG 2.2.2). */
    function prefersReducedMotion() {
        try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; }
    }

    function initAutoPlay() {
        if (prefersReducedMotion()) return;
        var INTERVAL  = 3800; /* ms between advances */
        var TOUCH_RESUME = 3000; /* ms after touch to resume */

        document.querySelectorAll('.sc-track').forEach(function (track) {
            var timer  = null;
            var paused = false;

            function cardStep() {
                /* Use first real card (not aria-hidden clone) */
                var first = track.querySelector(':scope > *:not([aria-hidden="true"])');
                return first ? first.offsetWidth + 20 : 300;
            }

            function advance() {
                if (paused) return;
                var max = track.scrollWidth - track.clientWidth;
                if (max <= 4) return; /* single card — nothing to scroll */

                if (track.scrollLeft + 6 >= max) {
                    track.scrollTo({ left: 0, behavior: 'smooth' });
                } else {
                    track.scrollBy({ left: cardStep(), behavior: 'smooth' });
                }
            }

            // Clears first: mouseleave and touchend could each start one, and two timers ran it double speed.
            function start() { clearInterval(timer); timer = setInterval(advance, INTERVAL); }
            function stop()  { clearInterval(timer); }

            track.addEventListener('mouseenter', function () { paused = true;  stop(); });
            track.addEventListener('mouseleave', function () { paused = false; start(); });

            track.addEventListener('touchstart', function () { stop(); }, { passive: true });
            track.addEventListener('touchend', function () {
                setTimeout(function () { start(); }, TOUCH_RESUME);
            }, { passive: true });

            /* Sync arrow buttons on scroll (keeps nav state correct) */
            track.addEventListener('scroll', function () {
                var atStart = track.scrollLeft <= 4;
                var atEnd   = track.scrollLeft + track.clientWidth >= track.scrollWidth - 4;
                var wrap    = track.closest('.sc-wrap');
                var fade    = wrap ? wrap.querySelector('.sc-fade') : null;
                var id      = track.id;
                if (id) {
                    document.querySelectorAll('[data-carousel="' + id + '"]').forEach(function (btn) {
                        var d = parseInt(btn.getAttribute('data-dir'), 10);
                        btn.disabled = (d === -1 && atStart) || (d === 1 && atEnd);
                    });
                }
                if (fade) fade.style.opacity = atEnd ? '0' : '1';
            }, { passive: true });

            /* Arrow button clicks */
            if (track.id) {
                document.querySelectorAll('[data-carousel="' + track.id + '"]').forEach(function (btn) {
                    btn.addEventListener('click', function () {
                        var d = parseInt(btn.getAttribute('data-dir'), 10);
                        track.scrollBy({ left: d * cardStep(), behavior: 'smooth' });
                        /* Brief pause so user sees where they clicked to */
                        stop();
                        setTimeout(start, INTERVAL * 2);
                    });
                });
            }

            /* Stagger start times so not all sections advance simultaneously */
            var delay = 1500 + Math.random() * 1000;
            setTimeout(start, delay);
        });
    }

    /* ─────────────────────────────────────────
       10. Remove stagger-children from carousels
           Cards must be fully visible — no fade-in
    ───────────────────────────────────────── */
    function fixCarouselStagger() {
        document.querySelectorAll('.pop-marquee-track, .sc-track').forEach(function (el) {
            el.classList.remove('stagger-children');
            el.querySelectorAll(':scope > *').forEach(function (card) {
                card.style.opacity    = '';
                card.style.transform  = '';
                card.style.transition = '';
            });
        });
    }

    /* ─────────────────────────────────────────
       11. HERO SEARCH — redirect to offerings
    ───────────────────────────────────────── */
    /* ─────────────────────────────────────────
       12. HERO HEADLINE — rotating word
           "Only Coding." → "Building." → …
           Slides old word up, slides new in from below.
    ───────────────────────────────────────── */
    function initHeroWordRotate() {
        var el = document.querySelector('.h1-rotate');
        if (!el || prefersReducedMotion()) return;

        var words   = ['Hired.', 'Interview-Ready.', 'Noticed.', 'Job-Ready.'];
        var current = 0;

        /* Reserve the height of the tallest phrase ("Get Interview-Ready." wraps to two lines on a phone,
           "Get Noticed." does not) so nothing below the headline moves when the word changes. */
        var h1 = el.closest('h1');
        function reserveHeadlineHeight() {
            if (!h1) return;
            var shown = el.textContent, max = 0;
            h1.style.minHeight = '';
            words.concat(shown).forEach(function (w) {
                el.textContent = w;
                max = Math.max(max, h1.offsetHeight);
            });
            el.textContent = shown;
            h1.style.minHeight = Math.ceil(max) + 'px';
        }
        reserveHeadlineHeight();
        var resizeTimer;
        window.addEventListener('resize', function () {
            clearTimeout(resizeTimer);
            resizeTimer = setTimeout(reserveHeadlineHeight, 150);
        });
        if (document.fonts && document.fonts.ready) document.fonts.ready.then(reserveHeadlineHeight);

        function rotateTo(next) {
            /* Exit: fade + slide up */
            el.style.opacity   = '0';
            el.style.transform = 'translateY(-14px)';
            el.style.transition = 'opacity 240ms ease-in, transform 240ms ease-in';

            setTimeout(function () {
                /* Teleport below, swap text */
                el.style.transition = 'none';
                el.style.transform  = 'translateY(18px)';
                el.style.opacity    = '0';
                el.textContent      = words[next];

                /* Force reflow so the reset is applied before the enter transition */
                void el.offsetWidth;

                /* Enter: slide up from below */
                el.style.transition = 'opacity 340ms ease-out, transform 380ms cubic-bezier(0.2, 0.9, 0.2, 1)';
                el.style.opacity    = '1';
                el.style.transform  = 'translateY(0)';
                current             = next;
            }, 260);
        }

        /* Start rotating after 2.4s so user reads the first word first */
        setTimeout(function () {
            setInterval(function () {
                rotateTo((current + 1) % words.length);
            }, 2600);
        }, 2400);
    }

    /* ─────────────────────────────────────────
       15. OFFERINGS SEARCH — cycling placeholder
           Keeps the same rotating hints as the
           hero search so both feel consistent.
    ───────────────────────────────────────── */
    function initOfferingsSearchPlaceholder() {
        var input = document.getElementById('of-search');
        if (!input) return;
        var hints = ['Java', 'Kafka', 'Spring Boot', 'SQL', 'REST APIs', 'AWS', 'Microservices'];
        var hi = 0;
        setInterval(function () {
            if (document.activeElement === input) return;
            hi = (hi + 1) % hints.length;
            input.placeholder = 'Try “' + hints[hi] + '”…';
        }, 2800);
    }

    /* ─────────────────────────────────────────
       13. MOUSE DRAG — desktop drag-to-scroll
           Lets desktop users drag carousels with
           mouse, same as touch swipe on mobile.
           Suppresses child link clicks when the
           gesture was a drag, not a tap.
    ───────────────────────────────────────── */
    function initMouseDrag() {
        document.querySelectorAll('.sc-track, .pop-marquee-track').forEach(function (track) {
            var isDown   = false;
            var hasMoved = false;
            var startX   = 0;
            var startScroll = 0;

            function rect() { return track.getBoundingClientRect(); }

            track.addEventListener('mousedown', function (e) {
                if (e.button !== 0) return;
                isDown     = true;
                hasMoved   = false;
                startX     = e.pageX - rect().left;
                startScroll = track.scrollLeft;
                track.style.cursor     = 'grabbing';
                track.style.userSelect = 'none';
            });

            track.addEventListener('mousemove', function (e) {
                if (!isDown) return;
                e.preventDefault();
                var x  = e.pageX - rect().left;
                var dx = x - startX;
                if (Math.abs(dx) > 4) hasMoved = true;
                track.scrollLeft = startScroll - dx;
            });

            function release() {
                if (!isDown) return;
                isDown = false;
                track.style.cursor     = 'grab';
                track.style.userSelect = '';
            }
            track.addEventListener('mouseup',    release);
            track.addEventListener('mouseleave', release);

            /* Block child-link navigation when the action was a drag, not a click */
            track.addEventListener('click', function (e) {
                if (hasMoved) {
                    e.preventDefault();
                    e.stopPropagation();
                    hasMoved = false;
                }
            }, true);
        });
    }

    /* ─────────────────────────────────────────
       14. RESET CAROUSEL SCROLL — ensure every
           carousel starts at position 0 so mobile
           users always see the first card.
    ───────────────────────────────────────── */
    function resetCarouselPositions() {
        document.querySelectorAll('.sc-track, .pop-marquee-track').forEach(function (track) {
            track.scrollLeft = 0;
        });
    }

    /* ─────────────────────────────────────────
       16. BACK-TO-TOP / WHATSAPP — share one corner slot.
       Near the top of the page, or while scrolling down, the WhatsApp bubble shows (it's the
       default "contact us" affordance). Once scrolled down past 400px AND the user scrolls
       upward, swap it for the back-to-top arrow instead — showing both stacked looked cluttered
       (see .btt-btn / .whatsapp-float in ux-overrides.css / footer.css, which now share the same
       bottom/right position). The swap is direction-driven but doesn't hide again on idle, so the
       arrow stays tappable instead of vanishing the instant scrolling stops.
    ───────────────────────────────────────── */
    function initScrollFab() {
        var whatsapp = document.querySelector('.whatsapp-float');

        var btn = document.createElement('button');
        btn.className = 'btt-btn';
        btn.id = 'btt-btn';
        btn.setAttribute('aria-label', 'Back to top');
        btn.innerHTML = '<i class="fa-solid fa-chevron-up" aria-hidden="true"></i>';
        btn.addEventListener('click', function () {
            window.scrollTo({ top: 0, behavior: 'smooth' });
        });
        document.body.appendChild(btn);

        var showingArrow = false;

        function setArrowVisible(show) {
            if (show === showingArrow) return;
            showingArrow = show;
            btn.classList.toggle('visible', show);
            /* WhatsApp stays put: back-to-top is stacked above it (ux-overrides.css .btt-btn), never in its place. */
        }

        /* Hysteresis, not a raw "did scrollY go down/up since the last event" comparison.
           On phones scrollY wobbles by a few px — momentum scrolling, rubber-banding, and the
           address bar collapsing/expanding all nudge it — so a bare direction check flipped every
           few frames and the WhatsApp / back-to-top bubbles flickered in and out while scrolling.
           Now the arrow only appears after scrolling UP a real distance from the furthest point
           reached, and only hides after scrolling DOWN a real distance from the highest point. */
        var SHOW_AFTER_UP = 60;
        var HIDE_AFTER_DOWN = 40;
        var peak = window.scrollY;
        var trough = window.scrollY;
        var ticking = false;

        function update() {
            ticking = false;
            var y = Math.max(0, window.scrollY); /* iOS overscroll reports negative values */
            if (whatsapp) whatsapp.classList.toggle('fab-hero-wait', y < window.innerHeight * 0.6);
            if (y <= 400) {
                setArrowVisible(false);
                peak = trough = y;
                return;
            }
            if (y > peak) peak = y;
            if (y < trough) trough = y;
            if (!showingArrow && peak - y >= SHOW_AFTER_UP) {
                setArrowVisible(true);
                trough = y;
            } else if (showingArrow && y - trough >= HIDE_AFTER_DOWN) {
                setArrowVisible(false);
                peak = y;
            }
        }

        update();
        window.addEventListener('scroll', function () {
            if (ticking) return;
            ticking = true;
            window.requestAnimationFrame(update);
        }, { passive: true });
    }

    /* ─────────────────────────────────────────
       INIT
    ───────────────────────────────────────── */
    document.addEventListener('DOMContentLoaded', function () {
        injectFloatKeyframes();
        autoMarkReveal();
        fixCarouselStagger();   /* clear stagger before reveal observer starts */
        upgradeCTAs();
        attachRipples();
        initScrollReveal();
        initCounterAnimation();
        initNavbarScroll();
        initMarquees();
        resetCarouselPositions(); /* ensure all carousels start at first card */
        initAutoPlay();
        initMouseDrag();
        initHeroWordRotate();
        initOfferingsSearchPlaceholder();
        initScrollFab();
        initChipRows();
    });

    /* Single-line chip rows (see ux-overrides.css "Chip rows never wrap"): mark the ones that
       actually overflow so only they get the trailing-edge fade, and drop the fade once the
       user has scrolled to the end. Re-checked on resize. */
    function initChipRows() {
        var SEL = '.qsub-features, .hero-v3-pills, .of-card-badges, .of-topics, .asn-qbank-item-meta, .qsub-active-links, ' +
                  '.qresult-actions, .gresult-actions, .fc-done-actions, .qprof-focus-chips, .asn-tabs, *:has(> .asn-type-btn)';
        function update(row) {
            var overflow = row.scrollWidth - row.clientWidth > 2;
            var atEnd = row.scrollLeft + row.clientWidth >= row.scrollWidth - 2;
            row.classList.toggle('is-scrollable', overflow && !atEnd);
        }
        function all() { Array.prototype.forEach.call(document.querySelectorAll(SEL), update); }
        document.addEventListener('scroll', function (e) {
            if (e.target && e.target.matches && e.target.matches(SEL)) update(e.target);
        }, true);
        window.addEventListener('resize', all);
        window.addEventListener('load', all);
        all();
    }
})();


/* Collision-aware header dropdowns: after Bootstrap places a menu, nudge it back inside the viewport so the
   notifications and profile menus never run past the right (or left) edge. */
(function () {
    function clamp(menu) {
        if (!menu || !menu.getBoundingClientRect) return;
        var pad = 8, vw = document.documentElement.clientWidth;
        menu.style.removeProperty('--dd-shift');
        var r = menu.getBoundingClientRect(), shift = 0;
        if (r.right > vw - pad) shift = (vw - pad) - r.right;
        if (r.left + shift < pad) shift = pad - r.left;
        if (shift) menu.style.setProperty('--dd-shift', Math.round(shift) + 'px');
    }
    document.addEventListener('shown.bs.dropdown', function (e) {
        var host = e.target && e.target.closest ? (e.target.closest('.dropdown, .nav-item') || e.target.parentNode) : null;
        var menu = host && host.querySelector('.dropdown-menu.show');
        // Bootstrap/Popper may still be positioning on this frame: measure on the next one.
        requestAnimationFrame(function () { clamp(menu); });
    });
    window.addEventListener('resize', function () { clamp(document.querySelector('.nav-notif-menu.show, .nav-account-menu.show')); });
})();

/* One date formatter for the whole site: "14 Nov 2026" (en-IN), never the browser's own mm/dd/yyyy. */
window.IQDate = window.IQDate || (function () {
    var fmt;
    try { fmt = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }); } catch (e) { fmt = null; }
    return {
        format: function (v) {
            var d = v instanceof Date ? v : new Date(v);
            if (isNaN(d.getTime())) return '';
            return fmt ? fmt.format(d) : d.toDateString();
        }
    };
})();
