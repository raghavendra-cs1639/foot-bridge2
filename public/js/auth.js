document.addEventListener('DOMContentLoaded', async () => {
  const currentUser = await FoodBridge.initPublicNavbar();
  if (
    currentUser &&
    (document.getElementById('loginForm') ||
      document.getElementById('registerForm') ||
      document.getElementById('fpEmailForm'))
  ) {
    window.location.href = FoodBridge.DASHBOARD_BY_ROLE[currentUser.role] || '/';
    return;
  }

  function startResendCooldown(button, seconds = 60) {
    if (!button) return;
    let remaining = Math.max(0, Number(seconds) || 0);
    if (button._cooldownTimer) clearInterval(button._cooldownTimer);
    if (remaining <= 0) {
      button.disabled = false;
      button.textContent = FoodBridge.t('otp_resend_btn');
      return;
    }
    button.disabled = true;
    const render = () => {
      button.textContent = FoodBridge.t('otp_resend_wait', { seconds: remaining });
    };
    render();
    button._cooldownTimer = setInterval(() => {
      remaining -= 1;
      if (remaining <= 0) {
        clearInterval(button._cooldownTimer);
        button.disabled = false;
        button.textContent = FoodBridge.t('otp_resend_btn');
      } else {
        render();
      }
    }, 1000);
  }

  const errorBox = document.getElementById('authError');
  const successBox = document.getElementById('authSuccess');
  const showError = (msg, box = errorBox) => {
    if (!box) return;
    box.textContent = msg;
    box.classList.add('show');
  };
  const clearBox = (box = errorBox) => {
    if (!box) return;
    box.textContent = '';
    box.classList.remove('show');
  };

  // Shared Registration/Login Email OTP verification handlers
  const otpVerifyPanel = document.getElementById('otpVerifyPanel');
  const otpErrorBox = document.getElementById('otpError');
  const otpSuccessBox = document.getElementById('otpSuccess');
  const resendOtpBtn = document.getElementById('resendOtpBtn');

  function showOtpPanel(email, cooldownSeconds = 60) {
    const loginPanel = document.getElementById('loginPanel');
    const registerPanel = document.getElementById('registerPanel');
    if (loginPanel) loginPanel.style.display = 'none';
    if (registerPanel) registerPanel.style.display = 'none';
    if (otpVerifyPanel) {
      otpVerifyPanel.style.display = 'block';
      document.getElementById('otpEmail').value = email;
      document.getElementById('otpSubtitle').textContent = FoodBridge.t('otp_subtitle', { email });
      document.getElementById('otpCode').value = '';
      clearBox(otpErrorBox);
      clearBox(otpSuccessBox);
      startResendCooldown(resendOtpBtn, cooldownSeconds);
    }
  }

  // Login Handler
  const loginForm = document.getElementById('loginForm');
  let pendingVerifyEmail = '';
  if (loginForm) {
    const loginBtn = document.getElementById('loginBtn');
    const unverifiedBox = document.getElementById('unverifiedActionBox');
    const openVerifyBtn = document.getElementById('openVerifyFromLoginBtn');

    loginForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      clearBox(errorBox);
      clearBox(successBox);
      if (unverifiedBox) unverifiedBox.style.display = 'none';
      FoodBridge.setButtonLoading(loginBtn, true, FoodBridge.t('login_logging_in'));

      try {
        const res = await FoodBridge.apiFetch('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({
            email: document.getElementById('loginEmail').value.trim(),
            password: document.getElementById('loginPassword').value
          })
        });
        if (res.data.user?.preferred_language) {
          await FoodBridge.setLanguage(res.data.user.preferred_language, { syncServer: false, silent: true });
        }
        FoodBridge.showToast(res.message, 'success');
        window.location.href = res.data.redirectTo;
      } catch (err) {
        showError(err.message, errorBox);
        if (err.code === 'EMAIL_NOT_VERIFIED' && unverifiedBox) {
          pendingVerifyEmail = err.data?.email || document.getElementById('loginEmail').value.trim();
          unverifiedBox.style.display = 'block';
        }
        FoodBridge.setButtonLoading(loginBtn, false);
      }
    });

    if (openVerifyBtn) {
      openVerifyBtn.addEventListener('click', async () => {
        if (!pendingVerifyEmail) return;
        FoodBridge.setButtonLoading(openVerifyBtn, true);
        try {
          const res = await FoodBridge.apiFetch('/api/auth/resend-otp', {
            method: 'POST',
            body: JSON.stringify({ email: pendingVerifyEmail, purpose: 'register' })
          });
          showOtpPanel(pendingVerifyEmail, res.data?.resendCooldownSeconds || 60);
        } catch (err) {
          if (err.retryAfterSeconds) {
            showOtpPanel(pendingVerifyEmail, err.retryAfterSeconds);
          } else {
            showError(err.message, errorBox);
          }
        } finally {
          FoodBridge.setButtonLoading(openVerifyBtn, false);
        }
      });
    }

    const backToLoginBtn = document.getElementById('backToLoginBtn');
    if (backToLoginBtn) {
      backToLoginBtn.addEventListener('click', () => {
        otpVerifyPanel.style.display = 'none';
        document.getElementById('loginPanel').style.display = 'block';
      });
    }
  }

  // Registration Handler (Donor or NGO)
  const registerForm = document.getElementById('registerForm');
  if (registerForm) {
    const registerBtn = document.getElementById('registerBtn');
    const role = registerForm.dataset.role;

    registerForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      clearBox(errorBox);

      const pw = document.getElementById('password').value;
      const confirmPw = document.getElementById('confirm_password').value;
      if (pw !== confirmPw) {
        showError(FoodBridge.t('pw_mismatch'), errorBox);
        return;
      }

      FoodBridge.setButtonLoading(registerBtn, true, FoodBridge.t('reg_creating'));

      const payload = {
        role,
        full_name: document.getElementById('full_name').value.trim(),
        organization_name: document.getElementById('organization_name')?.value.trim() || '',
        donor_type: document.getElementById('donor_type')?.value || '',
        ngo_registration_no: document.getElementById('ngo_registration_no')?.value.trim() || '',
        phone: document.getElementById('phone').value.trim(),
        email: document.getElementById('email').value.trim(),
        password: pw,
        confirm_password: confirmPw,
        address: document.getElementById('address').value.trim(),
        city: document.getElementById('city').value.trim(),
        village_town: document.getElementById('village_town').value.trim(),
        district: document.getElementById('district').value.trim(),
        state: document.getElementById('state').value.trim(),
        pin_code: document.getElementById('pin_code').value.trim(),
        preferred_language: FoodBridge.getLanguage()
      };

      try {
        const res = await FoodBridge.apiFetch('/api/auth/register', {
          method: 'POST',
          body: JSON.stringify(payload)
        });
        FoodBridge.showToast(res.message, 'success');
        showOtpPanel(res.data.email, res.data.resendCooldownSeconds || 60);
      } catch (err) {
        showError(err.message, errorBox);
      } finally {
        FoodBridge.setButtonLoading(registerBtn, false);
      }
    });

    const backToRegBtn = document.getElementById('backToRegisterBtn');
    if (backToRegBtn) {
      backToRegBtn.addEventListener('click', () => {
        otpVerifyPanel.style.display = 'none';
        document.getElementById('registerPanel').style.display = 'block';
      });
    }
  }

  // Verify Email OTP Submit
  const verifyOtpForm = document.getElementById('verifyOtpForm');
  if (verifyOtpForm) {
    const verifyOtpBtn = document.getElementById('verifyOtpBtn');
    verifyOtpForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      clearBox(otpErrorBox);
      clearBox(otpSuccessBox);
      FoodBridge.setButtonLoading(verifyOtpBtn, true, FoodBridge.t('otp_verifying'));

      try {
        const res = await FoodBridge.apiFetch('/api/auth/verify-email-otp', {
          method: 'POST',
          body: JSON.stringify({
            email: document.getElementById('otpEmail').value.trim(),
            otp: document.getElementById('otpCode').value.trim()
          })
        });
        FoodBridge.showToast(res.message, 'success');
        window.location.href = res.data.redirectTo;
      } catch (err) {
        showError(err.message, otpErrorBox);
        FoodBridge.setButtonLoading(verifyOtpBtn, false);
      }
    });

    if (resendOtpBtn) {
      resendOtpBtn.addEventListener('click', async () => {
        clearBox(otpErrorBox);
        clearBox(otpSuccessBox);
        FoodBridge.setButtonLoading(resendOtpBtn, true);
        try {
          const res = await FoodBridge.apiFetch('/api/auth/resend-otp', {
            method: 'POST',
            body: JSON.stringify({
              email: document.getElementById('otpEmail').value.trim(),
              purpose: 'register'
            })
          });
          showError(res.message, otpSuccessBox);
          startResendCooldown(resendOtpBtn, res.data?.resendCooldownSeconds || 60);
        } catch (err) {
          showError(err.message, otpErrorBox);
          if (err.retryAfterSeconds) {
            startResendCooldown(resendOtpBtn, err.retryAfterSeconds);
          } else {
            FoodBridge.setButtonLoading(resendOtpBtn, false);
          }
        }
      });
    }
  }

  // Forgot Password Workflow
  const fpEmailForm = document.getElementById('fpEmailForm');
  if (fpEmailForm) {
    const fpOtpForm = document.getElementById('fpOtpForm');
    const fpResetForm = document.getElementById('fpResetForm');
    const fpDonePanel = document.getElementById('fpDonePanel');
    const fpError = document.getElementById('fpError');
    const fpSuccess = document.getElementById('fpSuccess');
    const fpResendBtn = document.getElementById('fpResendOtpBtn');

    let fpEmail = '';
    let fpResetToken = '';

    fpEmailForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      clearBox(fpError);
      clearBox(fpSuccess);
      const btn = document.getElementById('fpSendOtpBtn');
      FoodBridge.setButtonLoading(btn, true, FoodBridge.t('fp_sending_otp'));
      fpEmail = document.getElementById('fpEmail').value.trim().toLowerCase();

      try {
        const res = await FoodBridge.apiFetch('/api/auth/forgot-password', {
          method: 'POST',
          body: JSON.stringify({ email: fpEmail })
        });
        fpEmailForm.style.display = 'none';
        fpOtpForm.style.display = 'grid';
        document.getElementById('fpOtpSentNote').textContent = FoodBridge.t('fp_otp_sent_note', { email: fpEmail });
        showError(res.message, fpSuccess);
        startResendCooldown(fpResendBtn, res.data?.resendCooldownSeconds || 60);
      } catch (err) {
        showError(err.message, fpError);
      } finally {
        FoodBridge.setButtonLoading(btn, false);
      }
    });

    fpResendBtn.addEventListener('click', async () => {
      clearBox(fpError);
      clearBox(fpSuccess);
      FoodBridge.setButtonLoading(fpResendBtn, true);
      try {
        const res = await FoodBridge.apiFetch('/api/auth/resend-otp', {
          method: 'POST',
          body: JSON.stringify({ email: fpEmail, purpose: 'password_reset' })
        });
        showError(res.message, fpSuccess);
        startResendCooldown(fpResendBtn, res.data?.resendCooldownSeconds || 60);
      } catch (err) {
        showError(err.message, fpError);
        if (err.retryAfterSeconds) {
          startResendCooldown(fpResendBtn, err.retryAfterSeconds);
        } else {
          FoodBridge.setButtonLoading(fpResendBtn, false);
        }
      }
    });

    fpOtpForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      clearBox(fpError);
      clearBox(fpSuccess);
      const btn = document.getElementById('fpVerifyOtpBtn');
      FoodBridge.setButtonLoading(btn, true, FoodBridge.t('otp_verifying'));
      try {
        const res = await FoodBridge.apiFetch('/api/auth/verify-reset-otp', {
          method: 'POST',
          body: JSON.stringify({
            email: fpEmail,
            otp: document.getElementById('fpOtpCode').value.trim()
          })
        });
        fpResetToken = res.data.resetToken;
        fpOtpForm.style.display = 'none';
        fpResetForm.style.display = 'grid';
        showError(res.message, fpSuccess);
      } catch (err) {
        showError(err.message, fpError);
      } finally {
        FoodBridge.setButtonLoading(btn, false);
      }
    });

    fpResetForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      clearBox(fpError);
      clearBox(fpSuccess);
      const newPassword = document.getElementById('fpNewPassword').value;
      const confirmPassword = document.getElementById('fpConfirmPassword').value;
      if (newPassword !== confirmPassword) {
        showError(FoodBridge.t('pw_mismatch'), fpError);
        return;
      }
      const btn = document.getElementById('fpResetBtn');
      FoodBridge.setButtonLoading(btn, true, FoodBridge.t('fp_resetting'));
      try {
        const res = await FoodBridge.apiFetch('/api/auth/reset-password', {
          method: 'POST',
          body: JSON.stringify({
            email: fpEmail,
            resetToken: fpResetToken,
            newPassword,
            confirmPassword
          })
        });
        fpResetForm.style.display = 'none';
        fpDonePanel.style.display = 'block';
        FoodBridge.showToast(res.message, 'success');
      } catch (err) {
        showError(err.message, fpError);
      } finally {
        FoodBridge.setButtonLoading(btn, false);
      }
    });
  }
});
