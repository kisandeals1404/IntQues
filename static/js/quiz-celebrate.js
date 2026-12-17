/* A short confetti burst from an element — streak milestones and a strong finish in practice
 * (quiz-play.ftl, my-course-quiz-play.ftl). Styles: ux-overrides.css (.qplay-confetti).
 * Does nothing when the visitor prefers reduced motion. Usage: IQCelebrate(element, pieces). */
(function () {
    'use strict';
    var COLORS = ['#ff6a00', '#ff3d81', '#7c3aed', '#16a34a', '#facc15', '#0ea5e9'];
    var reduced = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

    window.IQCelebrate = function (origin, count) {
        if (reduced || !origin) return;
        var r = origin.getBoundingClientRect();
        if (!r.width && !r.height) return;
        var layer = document.createElement('div');
        layer.className = 'qplay-confetti';
        layer.setAttribute('aria-hidden', 'true');
        layer.style.left = (r.left + r.width / 2) + 'px';
        layer.style.top = (r.top + r.height / 2) + 'px';
        for (var i = 0; i < count; i++) {
            var bit = document.createElement('i');
            var angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.5;
            var reach = 60 + Math.random() * (count > 20 ? 150 : 80);
            bit.style.setProperty('--dx', Math.round(Math.cos(angle) * reach) + 'px');
            bit.style.setProperty('--dy', Math.round(Math.sin(angle) * reach - 30) + 'px');
            bit.style.setProperty('--rot', Math.round(Math.random() * 540 - 270) + 'deg');
            bit.style.background = COLORS[i % COLORS.length];
            bit.style.animationDelay = Math.round(Math.random() * 90) + 'ms';
            if (i % 3 === 0) bit.style.borderRadius = '50%';
            layer.appendChild(bit);
        }
        document.body.appendChild(layer);
        setTimeout(function () { layer.remove(); }, 1400);
    };

    /** The practice summary headline for a score out of 100 (same wording on every practice page). */
    window.IQPracticeHeadline = function (score) {
        return score >= 80 ? 'Excellent work!'
            : score >= 60 ? 'Nicely done!'
            : score >= 40 ? 'Good effort. Keep going!'
            : 'Every miss is a lesson';
    };
})();
