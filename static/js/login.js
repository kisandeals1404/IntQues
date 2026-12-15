(function () {
    'use strict';

    var form = document.getElementById('loginForm');
    if (!form) return;

    var state = { userId: null, email: '', otpSent: false };

    function el(id) { return document.getElementById(id); }

    // One tap from the code screen to the inbox, for the big webmail providers (their links open the
    // mail app on a phone). Unknown domains get nothing rather than a guess.
    function setOpenMailLink(link, email) {
        if (!link) return;
        var domain = String(email || "").split("@")[1] || "";
        domain = domain.toLowerCase();
        var target = null;
        if (/^(gmail|googlemail).com$/.test(domain)) target = ["Open Gmail", "https://mail.google.com/mail/u/0/#search/from%3Aintques"];
        else if (/^(outlook|hotmail|live|msn).(com|in|co.uk)$/.test(domain)) target = ["Open Outlook", "https://outlook.live.com/mail/"];
        else if (/^(yahoo|ymail|rocketmail).(com|co.in|in|co.uk)$/.test(domain)) target = ["Open Yahoo Mail", "https://mail.yahoo.com/"];
        link.hidden = !target;
        if (!target) return;
        link.href = target[1];
        link.innerHTML = "<i class=\"fa-regular fa-envelope-open\" aria-hidden=\"true\"></i> " + target[0];
    }

    var els = {
        // Step 1
        step1:          el('ls1'),
        emailInput:     el('lsEmail'),
        continueBtn:    el('lsContinueBtn'),
        continueLoader: el('lsContinueLoader'),

        // Step 2 header
        step2:          el('ls2'),
        emailDisplay:   el('lsEmailDisplay'),
        changeBtn:      el('lsChangeBtn'),

        // OTP panel
        otpSendState:    el('lsOtpSendState'),
        otpTargetEmail:  el('lsOtpTargetEmail'),
        sendOtpBtn:      el('lsSendOtpBtn'),
        sendOtpLoader:   el('lsSendOtpLoader'),
        otpVerifyState:  el('lsOtpVerifyState'),
        otpSentEmail:    el('lsOtpSentEmail'),
        openMail:        el('lsOpenMail'),
        verifyOtpBtn:    el('lsVerifyOtpBtn'),
        verifyOtpLoader: el('lsVerifyOtpLoader'),
        resendOtpBtn:    el('lsResendOtpBtn'),

        message:         el('lsMessage'),
        otpError:        el('lsOtpError'),
        emailError:      el('lsEmailError')
    };

    // Bail out if the core step-1 elements are missing (old bundle vs new template mismatch)
    if (!els.step1 || !els.emailInput || !els.continueBtn) return;

    // ── OTP boxes ──────────────────────────────────────────────
    function makeOtpBoxes(containerId, onComplete) {
        var container = el(containerId);
        if (!container) return null;
        var boxes = Array.from(container.querySelectorAll('.otp-box'));

        function getValue() { return boxes.map(function (b) { return b.value; }).join(''); }

        function reset() {
            boxes.forEach(function (b) {
                b.value = '';
                b.classList.remove('otp-verified', 'otp-error');
                b.disabled = false;
            });
        }

        function setError() {
            boxes.forEach(function (b) {
                b.classList.add('otp-error');
                b.classList.remove('otp-verified');
            });
            setTimeout(function () {
                boxes.forEach(function (b) {
                    b.value = '';
                    b.classList.remove('otp-error');
                    b.disabled = false;
                });
                if (boxes[0]) boxes[0].focus();
            }, 500);
        }

        function focusFirst() { if (boxes[0]) boxes[0].focus(); }

        boxes.forEach(function (box, i) {
            box.addEventListener('focus', function () { box.select(); });

            box.addEventListener('input', function () {
                var val = box.value.replace(/\D/g, '');
                box.classList.remove('otp-verified', 'otp-error');
                if (val.length > 2) {
                    // The whole code at once (iOS/Android "From Messages/Mail" autofill): spread it like a paste.
                    val.slice(0, boxes.length - i).split('').forEach(function (d, j) { boxes[i + j].value = d; });
                    boxes[Math.min(i + val.length, boxes.length) - 1].focus();
                } else {
                    box.value = val ? val.charAt(val.length - 1) : '';
                    if (box.value && i < boxes.length - 1) {
                        boxes[i + 1].focus();
                    }
                }
                var full = getValue();
                if (full.length === 6 && onComplete) onComplete();
            });

            box.addEventListener('keydown', function (e) {
                if (e.key === 'Backspace') {
                    if (box.value) {
                        box.value = '';
                    } else if (i > 0) {
                        boxes[i - 1].focus();
                        boxes[i - 1].value = '';
                    }
                    e.preventDefault();
                } else if (e.key === 'ArrowLeft' && i > 0) {
                    boxes[i - 1].focus(); e.preventDefault();
                } else if (e.key === 'ArrowRight' && i < boxes.length - 1) {
                    boxes[i + 1].focus(); e.preventDefault();
                }
            });

            box.addEventListener('paste', function (e) {
                e.preventDefault();
                var text = (e.clipboardData || window.clipboardData).getData('text');
                var digits = text.replace(/\D/g, '').slice(0, 6);
                digits.split('').forEach(function (d, j) { if (boxes[j]) boxes[j].value = d; });
                var idx = Math.min(digits.length, boxes.length - 1);
                if (boxes[idx]) boxes[idx].focus();
                if (digits.length === 6 && onComplete) onComplete();
            });
        });

        return { getValue: getValue, reset: reset, setError: setError, focusFirst: focusFirst };
    }

    var loginOtpBoxes = makeOtpBoxes('loginOtpBoxes', function () {
        if (els.verifyOtpBtn && !els.verifyOtpBtn.disabled) els.verifyOtpBtn.click();
    });

    var toastTimer = null;

    function toast(text, type) {
        if (!els.message) return;
        if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; }
        if (!text) { els.message.textContent = ''; els.message.className = 'auth-message'; return; }
        els.message.textContent = text;
        els.message.className = 'auth-message is-visible ' + (type || 'info');
        toastTimer = setTimeout(function () { els.message.classList.remove('is-visible'); }, 6000);
    }

    function showOtpError(text) {
        if (!els.otpError) { if (text) toast(text, 'error'); return; }
        els.otpError.textContent = text || '';
        els.otpError.hidden = !text;
    }

    function isValidEmail(v) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v); }

    // Keeps the visual invalid state (is-invalid) in sync with the ARIA state, so screen
    // readers announce the field as invalid and know the shared toast region explains why —
    // previously only the CSS class was set, so assistive tech had no signal at all.
    function markInvalid(input, invalid) {
        if (!input) return;
        input.classList.toggle('is-invalid', invalid);
        if (invalid) {
            input.setAttribute('aria-invalid', 'true');
            if (els.message) input.setAttribute('aria-describedby', els.message.id);
        } else {
            input.removeAttribute('aria-invalid');
            input.removeAttribute('aria-describedby');
        }
    }

    function postJson(url, body) {
        return fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify(body || {})
        }).then(function (res) {
            return res.json().catch(function () { return {}; }).then(function (json) {
                if (!res.ok) throw new Error(json.message || 'Request failed. Please try again.');
                return json;
            });
        });
    }

    function setLoading(btn, loader, on) {
        if (btn)    btn.disabled = on;
        if (loader) loader.hidden = !on;
    }

    // Disabling a resend button with no explanation reads as a dead control — this shows the
    // remaining wait so it reads as "resend in 30s" instead.
    function startResendCountdown(btn, seconds) {
        if (!btn) return;
        var originalLabel = btn.dataset.originalLabel || btn.textContent;
        btn.dataset.originalLabel = originalLabel;
        btn.disabled = true;
        var remaining = seconds;
        btn.textContent = 'Resend in ' + remaining + 's';
        if (btn._iqCountdown) clearInterval(btn._iqCountdown);
        var interval = btn._iqCountdown = setInterval(function () {
            remaining--;
            if (remaining <= 0) {
                clearInterval(interval);
                btn.disabled = false;
                btn.textContent = originalLabel;
            } else {
                btn.textContent = 'Resend in ' + remaining + 's';
            }
        }, 1000);
    }

    // ── Navigation ──────────────────────────────────────────────

    function showStep1() {
        if (els.step1) els.step1.hidden = false;
        if (els.step2) els.step2.hidden = true;
        toast('');
    }

    function showStep2() {
        if (els.step1) els.step1.hidden = true;
        if (els.step2) els.step2.hidden = false;
        if (els.emailDisplay)  els.emailDisplay.textContent  = state.email;
        if (els.otpTargetEmail) els.otpTargetEmail.textContent = state.email;
        if (els.otpSentEmail)  els.otpSentEmail.textContent  = state.email;
        setOpenMailLink(els.openMail, state.email);

        if (state.otpSent) {
            showOtpVerifyState();
        } else {
            // Email is the only thing to confirm — send the OTP immediately instead of
            // making the user click a second "Send Login OTP" button for no real decision.
            showOtpSendState();
            sendLoginOtp();
        }
    }

    // Human check (Cloudflare Turnstile — usually invisible) before every code we email.
    function startLogin() {
        var getToken = window.IqCaptcha ? window.IqCaptcha.getToken('loginCaptcha') : Promise.resolve('');
        return getToken.then(function (token) {
            return postJson('/api/auth/login/start', { email: state.email, captchaToken: token });
        });
    }

    function sendLoginOtp() {
        setLoading(els.sendOtpBtn, els.sendOtpLoader, true);
        return startLogin()
            .then(function (res) {
                state.userId  = res.userId;
                state.otpSent = true;
                showOtpVerifyState();
                toast('Code sent to ' + state.email + '.', 'success');
                // The server refuses another send until its cooldown is up — say so on the button.
                startResendCountdown(els.resendOtpBtn, res.resendAfterSeconds || 30);
            })
            .catch(function (err) {
                // Auto-send failed (e.g. mail service down) — fall back to the manual
                // send-state so the user has a button to retry, instead of being stuck.
                toast(err.message, 'error');
                showOtpSendState();
            })
            .finally(function () { setLoading(els.sendOtpBtn, els.sendOtpLoader, false); });
    }

    function showOtpSendState() {
        if (els.otpSendState)   els.otpSendState.hidden   = false;
        if (els.otpVerifyState) els.otpVerifyState.hidden = true;
    }

    function showOtpVerifyState() {
        if (els.otpSendState)   els.otpSendState.hidden   = true;
        if (els.otpVerifyState) els.otpVerifyState.hidden = false;
        if (loginOtpBoxes) loginOtpBoxes.focusFirst();
    }

    function handleLoginSuccess() {
        toast('Login successful. Redirecting…', 'success');
        var next = new URLSearchParams(window.location.search).get('next') || '';
        // Must be a same-site relative path — "/" alone doesn't rule out "//evil.com" or
        // "/\evil.com", both of which browsers resolve as a scheme-relative absolute URL
        // (an open-redirect an attacker could use to send a victim off-site right after a
        // real, trust-building login on this domain).
        // Checking characters isn't enough either: browsers drop tabs/newlines first, so
        // "/<tab>/evil.com" passes such a check and still lands off-site. Resolve and compare origins.
        var target = '/';
        if (next.charAt(0) === '/') {
            try {
                var u = new URL(next, window.location.origin);
                if (u.origin === window.location.origin) target = u.pathname + u.search + u.hash;
            } catch (e) { /* malformed: go home */ }
        }
        window.location.href = target;
    }

    // ── Step 1: Continue ───────────────────────────────────────

    // Step-1 problems are about the field itself, so they're shown right under it — a floating
    // banner over the navbar was easy to miss on phones and gave "No account found" no way forward.
    function emailError(text, signupEmail) {
        if (!els.emailError) { if (text) toast(text, 'error'); return; }
        els.emailError.textContent = '';
        els.emailError.hidden = !text;
        if (!text) { els.emailInput.classList.remove('is-invalid'); els.emailInput.removeAttribute('aria-invalid'); return; }
        els.emailInput.classList.add('is-invalid');
        els.emailInput.setAttribute('aria-invalid', 'true');
        els.emailError.appendChild(document.createTextNode(text + ' '));
        if (signupEmail) {
            var a = document.createElement('a');
            a.href = '/signup?email=' + encodeURIComponent(signupEmail);
            a.textContent = 'Create an account';
            els.emailError.appendChild(a);
        }
    }
    els.emailInput.addEventListener('input', function () {
        if (els.emailError && !els.emailError.hidden) emailError('');
    });

    els.continueBtn.addEventListener('click', function () {
        var email = (els.emailInput.value || '').trim();
        if (!email || !isValidEmail(email)) {
            emailError(email ? 'That doesn’t look like an email address. Check for typos.' : 'Enter your email address to continue.');
            els.emailInput.focus();
            return;
        }
        emailError('');
        setLoading(els.continueBtn, els.continueLoader, true);
        postJson('/api/auth/login/check', { email: email })
            .then(function (res) {
                state.userId  = res.userId;
                state.email   = email;
                state.otpSent = false;
                showStep2();
            })
            .catch(function (err) {
                var noAccount = /no account/i.test(err.message || '');
                emailError(noAccount ? 'No account uses this email yet.' : err.message, noAccount ? email : null);
            })
            .finally(function () { setLoading(els.continueBtn, els.continueLoader, false); });
    });

    els.emailInput.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') els.continueBtn.click();
    });

    // ── Change email ────────────────────────────────────────────

    if (els.changeBtn) {
        els.changeBtn.addEventListener('click', function () {
            state.userId  = null;
            state.otpSent = false;
            // The old address's digits and "wrong code" error were still there for the new address.
            if (loginOtpBoxes) loginOtpBoxes.reset();
            showOtpError('');
            showStep1();
            els.emailInput.focus();
        });
    }

    // ── Send OTP (manual retry, if auto-send failed) ─────────────

    if (els.sendOtpBtn) {
        els.sendOtpBtn.addEventListener('click', sendLoginOtp);
    }

    // ── Resend OTP ──────────────────────────────────────────────

    if (els.resendOtpBtn) {
        els.resendOtpBtn.addEventListener('click', function () {
            els.resendOtpBtn.disabled = true;
            startLogin()
                .then(function (res) {
                    state.userId = res.userId;
                    if (loginOtpBoxes) loginOtpBoxes.reset();
                    showOtpError('');
                    toast('A new code has been sent to ' + state.email + '.', 'success');
                    startResendCountdown(els.resendOtpBtn, res.resendAfterSeconds || 30);
                })
                .catch(function (err) {
                    toast(err.message, 'error');
                    els.resendOtpBtn.disabled = false;
                });
        });
    }

    // ── Verify OTP ──────────────────────────────────────────────

    if (els.verifyOtpBtn) {
        els.verifyOtpBtn.addEventListener('click', function () {
            if (!state.userId) { toast('Request a code first.', 'error'); return; }
            // A part-typed code went to the server and came back as a wrong-code error that wiped the boxes.
            if (loginOtpBoxes && loginOtpBoxes.getValue().length !== 6) { showOtpError('Enter all 6 digits of the code.'); return; }
            showOtpError('');
            setLoading(els.verifyOtpBtn, els.verifyOtpLoader, true);
            postJson('/api/auth/login/verify', {
                userId: state.userId,
                otp: loginOtpBoxes ? loginOtpBoxes.getValue() : ''
            })
            // Stays disabled on success: the code is spent, and a second click during the redirect
            // only showed an "OTP not sent yet" error.
            .then(handleLoginSuccess)
            .catch(function (err) {
                // Next to the boxes, where the user is looking — not only in the toast at the top.
                showOtpError(err.message);
                if (loginOtpBoxes) loginOtpBoxes.setError();
                setLoading(els.verifyOtpBtn, els.verifyOtpLoader, false);
            });
        });
    }

})();
