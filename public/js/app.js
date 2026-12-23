// Shared FoodBridge frontend helpers: i18n, API client, toasts, modals, notifications, profile dropdown, status badges

window.FoodBridge = (() => {
  const DASHBOARD_BY_ROLE = {
    donor: '/donor-dashboard.html',
    ngo: '/ngo-dashboard.html',
    admin: '/admin-dashboard.html'
  };

  let currentUserState = null;
  let notificationsState = [];
  let unreadCountState = 0;
  let notificationPollId = null;
  let onNotificationClickHandler = null;
  let onNewNotificationsHandler = null;

  function t(key, vars = {}) {
    if (window.FoodBridgeI18n) {
      return window.FoodBridgeI18n.t(key, vars);
    }
    return key;
  }

  function getLanguage() {
    return window.FoodBridgeI18n ? window.FoodBridgeI18n.getLanguage() : 'en';
  }

  async function setLanguage(lang, { syncServer = true, silent = false } = {}) {
    if (!window.FoodBridgeI18n) return 'en';
    const next = window.FoodBridgeI18n.setLanguage(lang, { silent });
    if (syncServer && currentUserState) {
      try {
        await apiFetch('/api/profile/language', {
          method: 'PATCH',
          body: JSON.stringify({ language: next })
        });
        currentUserState.preferred_language = next;
      } catch {
        // Keep local preference if offline
      }
    }
    refreshHeaderLanguageLabels();
    return next;
  }

  function translateCategory(cat) {
    if (!cat) return '';
    const map = {
      'Cooked Meals': 'cat_Cooked_Meals',
      'Fresh Produce': 'cat_Fresh_Produce',
      'Bakery & Bread': 'cat_Bakery_Bread',
      'Dairy & Beverages': 'cat_Dairy_Beverages',
      'Packaged & Dry Goods': 'cat_Packaged_Dry_Goods',
      'Sweets & Desserts': 'cat_Sweets_Desserts',
      Other: 'cat_Other'
    };
    return map[cat] ? t(map[cat]) : cat;
  }

  function translateUnit(unit) {
    if (!unit) return '';
    const map = {
      plates: 'unit_plates',
      kg: 'unit_kg',
      liters: 'unit_liters',
      packets: 'unit_packets',
      boxes: 'unit_boxes',
      servings: 'unit_servings'
    };
    return map[unit] ? t(map[unit]) : unit;
  }

  function translateDonorType(dtype) {
    if (!dtype) return '';
    const map = {
      Restaurant: 'dtype_Restaurant',
      Hotel: 'dtype_Hotel',
      'Hostel / PG': 'dtype_Hostel_PG',
      'Supermarket / Grocery': 'dtype_Supermarket_Grocery',
      'Event Organizer / Catering': 'dtype_Event_Organizer_Catering',
      Individual: 'dtype_Individual'
    };
    return map[dtype] ? t(map[dtype]) : dtype;
  }

  function translateRole(role) {
    const map = { donor: 'role_donor', ngo: 'role_ngo', admin: 'role_admin' };
    return map[role] ? t(map[role]) : String(role || '').toUpperCase();
  }

  function ensureToastContainer() {
    let container = document.querySelector('.toast-container');
    if (!container) {
      container = document.createElement('div');
      container.className = 'toast-container';
      document.body.appendChild(container);
    }
    return container;
  }

  function showToast(message, type = 'success') {
    const container = ensureToastContainer();
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.innerHTML = `
      <span>${escapeHtml(message)}</span>
      <button type="button" class="modal-close" aria-label="Dismiss">&times;</button>
    `;
    toast.querySelector('button').addEventListener('click', () => toast.remove());
    container.appendChild(toast);
    setTimeout(() => toast.remove(), 4500);
  }

  function escapeHtml(value) {
    if (value === null || value === undefined) return '';
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatDateTime(value) {
    if (!value) return '-';
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return String(value);
    const localeMap = { en: 'en-IN', kn: 'kn-IN', hi: 'hi-IN', te: 'te-IN', mr: 'mr-IN' };
    const loc = localeMap[getLanguage()] || 'en-IN';
    return d.toLocaleString(loc, {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  function toDateTimeLocalInput(value) {
    if (!value) return '';
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return '';
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
      d.getHours()
    )}:${pad(d.getMinutes())}`;
  }

  function formatLocation(item) {
    return (
      [item.village_town, item.city, item.district, item.state]
        .filter((part) => part && String(part).trim() !== '')
        .join(', ') + (item.pin_code ? ` - ${item.pin_code}` : '')
    );
  }

  function formatCountdownText(expiresAt) {
    if (!expiresAt) return t('expired_label');
    const targetMs = new Date(expiresAt).getTime();
    if (Number.isNaN(targetMs)) return t('expired_label');
    const diffMs = targetMs - Date.now();
    if (diffMs <= 0) return t('expired_label');

    const totalSeconds = Math.floor(diffMs / 1000);
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return `${t('time_remaining')}: ${pad(hours)}h ${pad(minutes)}m ${pad(seconds)}s`;
  }

  function renderCountdownHtml(expiresAt) {
    return `
      <div class="countdown-box">
        <span class="countdown-live">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
            <circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>
          </svg>
          <span data-countdown-expires="${escapeHtml(expiresAt)}">${escapeHtml(formatCountdownText(expiresAt))}</span>
        </span>
        <span class="countdown-expiry">${escapeHtml(t('expires_label'))}: ${escapeHtml(formatDateTime(expiresAt))}</span>
      </div>
    `;
  }

  let countdownIntervalId = null;

  function updateAllCountdowns() {
    document.querySelectorAll('[data-countdown-expires]').forEach((el) => {
      const expiresAt = el.getAttribute('data-countdown-expires');
      const nextText = formatCountdownText(expiresAt);
      if (el.textContent !== nextText) {
        el.textContent = nextText;
      }
    });
  }

  function startLiveCountdowns() {
    updateAllCountdowns();
    if (!countdownIntervalId) {
      countdownIntervalId = setInterval(updateAllCountdowns, 1000);
    }
  }

  function sanitizeTelHref(phone) {
    if (!phone) return '';
    const cleaned = String(phone).trim().replace(/[^\d+]/g, '');
    return cleaned ? `tel:${cleaned}` : '';
  }

  function renderCallDonorButton(phone) {
    const href = sanitizeTelHref(phone);
    if (!href) return '';
    return `
      <a href="${escapeHtml(href)}" class="btn btn-outline btn-sm call-donor-btn">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
          <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/>
        </svg>
        <span>${escapeHtml(t('btn_call_donor'))}</span>
      </a>
    `;
  }

  function statusBadgeClass(status) {
    switch (status) {
      case 'Available':
      case 'Completed':
      case 'COMPLETED':
        return 'badge-green';
      case 'Requested':
      case 'REQUESTED':
      case 'Pending':
        return 'badge-amber';
      case 'Accepted':
      case 'ACCEPTED':
        return 'badge-blue';
      case 'Ready for Pickup':
      case 'READY_FOR_PICKUP':
        return 'badge-teal';
      case 'Rejected':
      case 'REJECTED':
      case 'Expired':
        return 'badge-red';
      case 'Cancelled':
      case 'CANCELLED':
        return 'badge-gray';
      default:
        return 'badge-gray';
    }
  }

  function getStatusIconSvg(status) {
    switch (status) {
      case 'REQUESTED':
        return '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';
      case 'ACCEPTED':
        return '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><path d="M22 4L12 14.01l-3-3"/></svg>';
      case 'READY_FOR_PICKUP':
        return '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><path d="M3.27 6.96L12 12.01l8.73-5.05M12 22.08V12"/></svg>';
      case 'COMPLETED':
        return '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><path d="M20 6L9 17l-5-5"/></svg>';
      case 'REJECTED':
        return '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="12" cy="12" r="9"/><path d="M15 9l-6 6M9 9l6 6"/></svg>';
      case 'CANCELLED':
        return '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="12" cy="12" r="9"/><path d="M4.93 4.93l14.14 14.14"/></svg>';
      default:
        return '';
    }
  }

  function formatRequestStatusLabel(status) {
    const key = `status_${status}`;
    const label = t(key);
    return label === key ? status : label;
  }

  function formatRequestStatusDesc(status) {
    const key = `status_${status}_desc`;
    const desc = t(key);
    return desc === key ? '' : desc;
  }

  function renderRequestStatusBadge(status, { showHint = false } = {}) {
    const label = formatRequestStatusLabel(status);
    const desc = formatRequestStatusDesc(status);
    const icon = getStatusIconSvg(status);
    return `
      <div class="status-cell-wrap">
        <span class="badge ${statusBadgeClass(status)}" title="${escapeHtml(desc)}">
          ${icon}
          <span>${escapeHtml(label)}</span>
        </span>
        ${showHint && desc ? `<span class="status-hint">${escapeHtml(desc)}</span>` : ''}
      </div>
    `;
  }

  function renderDonationStatusBadge(status) {
    const keyMap = {
      Available: 'dstatus_Available',
      Requested: 'dstatus_Requested',
      Accepted: 'dstatus_Accepted',
      'Ready for Pickup': 'dstatus_Ready_for_Pickup',
      Completed: 'dstatus_Completed',
      Expired: 'dstatus_Expired',
      Cancelled: 'dstatus_Cancelled'
    };
    const label = keyMap[status] ? t(keyMap[status]) : status;
    return `<span class="badge ${statusBadgeClass(status)}">${escapeHtml(label)}</span>`;
  }

  async function apiFetch(url, options = {}) {
    const isFormData = options.body instanceof FormData;
    const headers = isFormData
      ? { ...(options.headers || {}) }
      : { 'Content-Type': 'application/json', ...(options.headers || {}) };

    const response = await fetch(url, {
      credentials: 'same-origin',
      ...options,
      headers
    });

    const contentType = response.headers.get('content-type') || '';
    const payload = contentType.includes('application/json')
      ? await response.json()
      : { success: response.ok, message: await response.text() };

    if (!response.ok || payload.success === false) {
      const err = new Error(payload.message || `Request failed (${response.status})`);
      err.status = response.status;
      err.code = payload.code;
      err.data = payload.data;
      err.retryAfterSeconds = payload.retryAfterSeconds;
      throw err;
    }
    return payload;
  }

  function setButtonLoading(button, isLoading, loadingText) {
    if (!button) return;
    if (isLoading) {
      button.dataset.originalHtml = button.innerHTML;
      button.disabled = true;
      button.innerHTML = `<span class="spinner spinner-sm"></span> ${escapeHtml(loadingText || t('please_wait'))}`;
    } else {
      button.disabled = false;
      if (button.dataset.originalHtml) {
        button.innerHTML = button.dataset.originalHtml;
      }
    }
  }

  function confirmDialog({
    title,
    message,
    confirmText,
    danger = false
  }) {
    return new Promise((resolve) => {
      const backdrop = document.createElement('div');
      backdrop.className = 'modal-backdrop open';
      backdrop.innerHTML = `
        <div class="modal" role="dialog" aria-modal="true">
          <div class="modal-header">
            <h3>${escapeHtml(title || t('confirm_action'))}</h3>
            <button type="button" class="modal-close" data-action="cancel">&times;</button>
          </div>
          <div class="modal-body">
            <p style="margin:0;color:var(--ink-muted)">${escapeHtml(message)}</p>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-ghost" data-action="cancel">${escapeHtml(t('btn_cancel'))}</button>
            <button type="button" class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-action="confirm">
              ${escapeHtml(confirmText || t('btn_confirm'))}
            </button>
          </div>
        </div>
      `;

      const cleanup = (result) => {
        backdrop.remove();
        resolve(result);
      };

      backdrop.querySelectorAll('[data-action="cancel"]').forEach((btn) =>
        btn.addEventListener('click', () => cleanup(false))
      );
      backdrop.querySelector('[data-action="confirm"]').addEventListener('click', () => cleanup(true));
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) cleanup(false);
      });

      document.body.appendChild(backdrop);
    });
  }

  function getNotificationIconMeta(type) {
    switch (type) {
      case 'NEW_REQUEST':
        return {
          cls: 'amber',
          svg: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>'
        };
      case 'REQUEST_ACCEPTED':
        return {
          cls: 'blue',
          svg: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>'
        };
      case 'REQUEST_REJECTED':
      case 'REQUEST_CANCELLED':
      case 'PICKUP_ISSUE':
        return {
          cls: 'red',
          svg: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>'
        };
      case 'READY_FOR_PICKUP':
      case 'PICKUP_INSTRUCTIONS_UPDATED':
        return {
          cls: 'blue',
          svg: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/></svg>'
        };
      case 'REQUEST_COMPLETED':
        return {
          cls: '',
          svg: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><polyline points="20 6 9 17 4 12"/></svg>'
        };
      default:
        return {
          cls: 'blue',
          svg: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>'
        };
    }
  }

  function closeAllDropdowns(exceptWrap = null) {
    document.querySelectorAll('.dropdown-panel.open').forEach((panel) => {
      if (exceptWrap && exceptWrap.contains(panel)) return;
      panel.classList.remove('open');
    });
  }

  let globalDropdownListenerAttached = false;
  function ensureGlobalDropdownListeners() {
    if (globalDropdownListenerAttached) return;
    globalDropdownListenerAttached = true;
    document.addEventListener('click', (e) => {
      if (!e.target.closest('.dropdown-wrap')) {
        closeAllDropdowns();
      }
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeAllDropdowns();
    });
  }

  function refreshHeaderLanguageLabels() {
    const activeLang = getLanguage();
    const langs = window.FoodBridgeI18n ? window.FoodBridgeI18n.LANGUAGES : [];
    const activeObj = langs.find((l) => l.code === activeLang) || { nativeName: 'English' };
    document.querySelectorAll('.lang-current-label').forEach((el) => {
      el.textContent = activeObj.nativeName;
    });
    document.querySelectorAll('.lang-choice-item').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.lang === activeLang);
    });
  }

  function buildLanguageControlHtml() {
    const langs = window.FoodBridgeI18n ? window.FoodBridgeI18n.LANGUAGES : [];
    const activeLang = getLanguage();
    const activeObj = langs.find((l) => l.code === activeLang) || { nativeName: 'English' };

    return `
      <div class="dropdown-wrap" data-dropdown="lang">
        <button type="button" class="icon-trigger-btn" data-dropdown-toggle="lang" title="${escapeHtml(t('lang_select_title'))}" aria-label="${escapeHtml(t('lang_select_title'))}">
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
            <circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/>
            <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>
          </svg>
          <span class="lang-current-label lang-label-text">${escapeHtml(activeObj.nativeName)}</span>
        </button>
        <div class="dropdown-panel" style="min-width:190px;">
          <div class="dropdown-header">
            <strong data-i18n="lang_select_title">${escapeHtml(t('lang_select_title'))}</strong>
          </div>
          <ul class="dropdown-list">
            ${langs
              .map(
                (l) => `
              <li>
                <button type="button" class="dropdown-item lang-choice-item ${l.code === activeLang ? 'active' : ''}" data-lang="${l.code}">
                  <span>${escapeHtml(l.nativeName)}</span>
                  ${l.code !== 'en' ? `<small style="margin-left:auto;color:var(--ink-subtle);">${escapeHtml(l.name)}</small>` : ''}
                </button>
              </li>
            `
              )
              .join('')}
          </ul>
        </div>
      </div>
    `;
  }

  function buildNotificationControlHtml() {
    return `
      <div class="dropdown-wrap" data-dropdown="notif">
        <button type="button" class="icon-trigger-btn icon-only" data-dropdown-toggle="notif" title="${escapeHtml(t('notif_title'))}" aria-label="${escapeHtml(t('notif_title'))}">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
            <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/>
            <path d="M13.73 21a2 2 0 0 1-3.46 0"/>
          </svg>
          <span class="notif-count-badge" id="headerNotifBadge" style="display:none;">0</span>
        </button>
        <div class="dropdown-panel notif-panel" id="headerNotifPanel">
          <div class="dropdown-header">
            <div>
              <strong data-i18n="notif_title">${escapeHtml(t('notif_title'))}</strong>
              <small id="headerNotifSub"></small>
            </div>
            <button type="button" class="btn btn-ghost btn-sm" id="headerMarkAllReadBtn" data-i18n="notif_mark_all" style="font-size:0.75rem;padding:4px 8px;">${escapeHtml(t('notif_mark_all'))}</button>
          </div>
          <div id="headerNotifList" style="max-height:320px;overflow-y:auto;"></div>
        </div>
      </div>
    `;
  }

  function buildProfileControlHtml(user, { showDashboardLink = false } = {}) {
    const dashUrl = DASHBOARD_BY_ROLE[user.role] || '/';
    const accountBadge = user.is_demo ? t('profile_demo_badge') : t('profile_verified_badge');

    return `
      <div class="dropdown-wrap" data-dropdown="profile">
        <button type="button" class="icon-trigger-btn" data-dropdown-toggle="profile" title="${escapeHtml(user.full_name)}" aria-label="${escapeHtml(t('profile_my_profile'))}">
          <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
            <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/>
            <circle cx="12" cy="7" r="4"/>
          </svg>
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true">
            <polyline points="6 9 12 15 18 9"/>
          </svg>
        </button>
        <div class="dropdown-panel" style="min-width:245px;">
          <div class="dropdown-header" style="flex-direction:column;align-items:flex-start;gap:4px;">
            <strong id="profileMenuName">${escapeHtml(user.organization_name || user.full_name)}</strong>
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
              <span class="badge badge-blue">${escapeHtml(translateRole(user.role))}</span>
              <span class="badge ${user.is_demo ? 'badge-amber' : 'badge-green'}">${escapeHtml(accountBadge)}</span>
            </div>
          </div>
          <ul class="dropdown-list">
            ${
              showDashboardLink
                ? `<li><a href="${dashUrl}" class="dropdown-item">
                     <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="9"/><rect x="14" y="3" width="7" height="5"/><rect x="14" y="12" width="7" height="9"/><rect x="3" y="16" width="7" height="5"/></svg>
                     <span data-i18n="nav_dashboard">${escapeHtml(t('nav_dashboard'))}</span>
                   </a></li>`
                : ''
            }
            <li><button type="button" class="dropdown-item" data-profile-action="profile">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
              <span data-i18n="profile_my_profile">${escapeHtml(t('profile_my_profile'))}</span>
            </button></li>
            <li><button type="button" class="dropdown-item" data-profile-action="language">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>
              <span data-i18n="profile_language">${escapeHtml(t('profile_language'))}</span>
            </button></li>
            <li><button type="button" class="dropdown-item" data-profile-action="notifications">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>
              <span data-i18n="profile_notifications">${escapeHtml(t('profile_notifications'))}</span>
            </button></li>
            <li><button type="button" class="dropdown-item" data-profile-action="password">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>
              <span data-i18n="profile_change_password">${escapeHtml(t('profile_change_password'))}</span>
            </button></li>
            <div class="dropdown-divider"></div>
            <li><button type="button" class="dropdown-item danger" data-profile-action="logout">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>
              <span data-i18n="profile_logout">${escapeHtml(t('profile_logout'))}</span>
            </button></li>
          </ul>
        </div>
      </div>
    `;
  }

  function renderHeaderControls(containerEl, user, { showDashboardLink = false } = {}) {
    if (!containerEl) return;
    ensureGlobalDropdownListeners();

    if (!user) {
      const existingButtons = containerEl.innerHTML;
      containerEl.innerHTML = `
        <div class="header-utils">
          ${buildLanguageControlHtml()}
          ${existingButtons}
        </div>
      `;
    } else {
      containerEl.innerHTML = `
        <div class="header-utils">
          ${buildLanguageControlHtml()}
          ${buildNotificationControlHtml()}
          ${buildProfileControlHtml(user, { showDashboardLink })}
        </div>
      `;
    }

    containerEl.querySelectorAll('[data-dropdown-toggle]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const wrap = btn.closest('.dropdown-wrap');
        const panel = wrap.querySelector('.dropdown-panel');
        const isOpen = panel.classList.contains('open');
        closeAllDropdowns(wrap);
        panel.classList.toggle('open', !isOpen);
        if (!isOpen && wrap.dataset.dropdown === 'notif') {
          loadNotifications().catch(() => {});
        }
      });
    });

    containerEl.querySelectorAll('.lang-choice-item').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const lang = btn.dataset.lang;
        await setLanguage(lang, { syncServer: true });
        closeAllDropdowns();
        showToast(t('lang_saved'), 'success');
      });
    });

    const markAllBtn = containerEl.querySelector('#headerMarkAllReadBtn');
    if (markAllBtn) {
      markAllBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        await markAllNotificationsRead();
      });
    }

    containerEl.querySelectorAll('[data-profile-action]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const action = btn.dataset.profileAction;
        closeAllDropdowns();
        if (action === 'profile') openProfileModal();
        else if (action === 'language') openLanguageModal();
        else if (action === 'notifications') openNotificationsModal();
        else if (action === 'password') openChangePasswordModal();
        else if (action === 'logout') logoutAndRedirect();
      });
    });

    if (user) {
      renderNotificationsDropdown();
    }
  }

  function renderNotificationsDropdown() {
    const badge = document.getElementById('headerNotifBadge');
    const sub = document.getElementById('headerNotifSub');
    const list = document.getElementById('headerNotifList');
    if (badge) {
      if (unreadCountState > 0) {
        badge.textContent = unreadCountState > 99 ? '99+' : String(unreadCountState);
        badge.style.display = 'inline-flex';
      } else {
        badge.style.display = 'none';
      }
    }
    if (sub) {
      sub.textContent = t('notif_unread_count', { count: unreadCountState });
    }
    if (!list) return;

    if (!notificationsState.length) {
      list.innerHTML = `<div style="padding:24px 16px;text-align:center;color:var(--ink-subtle);font-size:0.86rem;">${escapeHtml(t('notif_empty'))}</div>`;
      return;
    }

    list.innerHTML = notificationsState
      .slice(0, 15)
      .map((n) => {
        const iconMeta = getNotificationIconMeta(n.type);
        return `
          <div class="notif-item ${n.is_read ? '' : 'unread'}" data-notif-id="${n.id}" data-request-id="${n.request_id || ''}" data-donation-id="${n.donation_id || ''}">
            <div class="notif-icon ${iconMeta.cls}">${iconMeta.svg}</div>
            <div class="notif-body">
              <strong>${escapeHtml(n.title)}</strong>
              <p>${escapeHtml(n.message)}</p>
              <time>${escapeHtml(formatDateTime(n.created_at))}</time>
            </div>
          </div>
        `;
      })
      .join('');

    list.querySelectorAll('.notif-item').forEach((item) => {
      item.addEventListener('click', async () => {
        const id = Number(item.dataset.notifId);
        const reqId = Number(item.dataset.requestId || 0);
        const donId = Number(item.dataset.donationId || 0);
        await markNotificationRead(id);
        closeAllDropdowns();
        handleNotificationNavigation({ requestId: reqId, donationId: donId });
      });
    });
  }

  async function loadNotifications() {
    if (!currentUserState) return;
    try {
      const prevUnread = unreadCountState;
      const res = await apiFetch('/api/notifications');
      notificationsState = res.data.notifications || [];
      unreadCountState = Number(res.data.unreadCount || 0);
      renderNotificationsDropdown();
      if (unreadCountState > prevUnread && onNewNotificationsHandler) {
        onNewNotificationsHandler(unreadCountState);
      }
    } catch {
      // Ignore transient poll errors
    }
  }

  async function markNotificationRead(id) {
    try {
      await apiFetch(`/api/notifications/${id}/read`, { method: 'PATCH' });
      const target = notificationsState.find((n) => n.id === id);
      if (target && !target.is_read) {
        target.is_read = true;
        unreadCountState = Math.max(0, unreadCountState - 1);
      }
      renderNotificationsDropdown();
    } catch {
      // ignore
    }
  }

  async function markAllNotificationsRead() {
    try {
      await apiFetch('/api/notifications/read-all', { method: 'PATCH' });
      notificationsState.forEach((n) => {
        n.is_read = true;
      });
      unreadCountState = 0;
      renderNotificationsDropdown();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  function handleNotificationNavigation({ requestId, donationId }) {
    if (onNotificationClickHandler) {
      onNotificationClickHandler({ requestId, donationId });
      return;
    }
    if (currentUserState) {
      const dash = DASHBOARD_BY_ROLE[currentUserState.role] || '/';
      const params = new URLSearchParams();
      if (requestId) params.set('requestId', String(requestId));
      if (donationId) params.set('donationId', String(donationId));
      const qs = params.toString();
      window.location.href = qs ? `${dash}?${qs}` : dash;
    }
  }

  function startNotificationPolling({ onNotificationClick, onNewNotifications } = {}) {
    if (onNotificationClick) onNotificationClickHandler = onNotificationClick;
    if (onNewNotifications) onNewNotificationsHandler = onNewNotifications;
    loadNotifications();
    if (!notificationPollId) {
      notificationPollId = setInterval(() => {
        if (!document.hidden) loadNotifications();
      }, 15000);
      window.addEventListener('focus', () => loadNotifications());
    }
  }

  function openLanguageModal() {
    const langs = window.FoodBridgeI18n ? window.FoodBridgeI18n.LANGUAGES : [];
    const current = getLanguage();
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop open';
    backdrop.innerHTML = `
      <div class="modal" role="dialog" aria-modal="true">
        <div class="modal-header">
          <h3>${escapeHtml(t('lang_settings_title'))}</h3>
          <button type="button" class="modal-close" data-close>&times;</button>
        </div>
        <div class="modal-body">
          <p style="margin-top:0;color:var(--ink-muted);font-size:0.9rem;">${escapeHtml(t('lang_settings_desc'))}</p>
          <div class="lang-grid">
            ${langs
              .map(
                (l) => `
              <button type="button" class="lang-option-btn ${l.code === current ? 'active' : ''}" data-lang="${l.code}">
                <strong>${escapeHtml(l.nativeName)}</strong>
                <span>${escapeHtml(l.name)}</span>
              </button>
            `
              )
              .join('')}
          </div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-primary" data-close>${escapeHtml(t('btn_close'))}</button>
        </div>
      </div>
    `;
    backdrop.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => backdrop.remove()));
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) backdrop.remove();
    });
    backdrop.querySelectorAll('.lang-option-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const lang = btn.dataset.lang;
        await setLanguage(lang, { syncServer: true });
        backdrop.querySelectorAll('.lang-option-btn').forEach((b) => b.classList.toggle('active', b === btn));
        showToast(t('lang_saved'), 'success');
        backdrop.remove();
      });
    });
    document.body.appendChild(backdrop);
  }

  async function openNotificationsModal() {
    await loadNotifications();
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop open';

    const renderBody = () => {
      if (!notificationsState.length) {
        return `<div class="empty-state"><p>${escapeHtml(t('notif_empty'))}</p></div>`;
      }
      return notificationsState
        .map((n) => {
          const iconMeta = getNotificationIconMeta(n.type);
          return `
            <div class="notif-item ${n.is_read ? '' : 'unread'}" data-nid="${n.id}" data-req="${n.request_id || ''}" data-don="${n.donation_id || ''}" style="border-radius:8px;margin-bottom:6px;border:1px solid var(--border);">
              <div class="notif-icon ${iconMeta.cls}">${iconMeta.svg}</div>
              <div class="notif-body">
                <strong>${escapeHtml(n.title)}</strong>
                <p>${escapeHtml(n.message)}</p>
                <time>${escapeHtml(formatDateTime(n.created_at))}</time>
              </div>
              ${!n.is_read ? `<button type="button" class="btn btn-outline btn-sm mark-one-btn" data-nid="${n.id}" style="align-self:center;font-size:0.75rem;">${escapeHtml(t('notif_mark_read'))}</button>` : ''}
            </div>
          `;
        })
        .join('');
    };

    backdrop.innerHTML = `
      <div class="modal modal-lg" role="dialog" aria-modal="true">
        <div class="modal-header">
          <h3>${escapeHtml(t('notif_title'))}</h3>
          <button type="button" class="modal-close" data-close>&times;</button>
        </div>
        <div class="modal-body" id="notifModalBody" style="max-height:65vh;overflow-y:auto;">
          ${renderBody()}
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-outline" id="notifModalMarkAll">${escapeHtml(t('notif_mark_all'))}</button>
          <button type="button" class="btn btn-primary" data-close>${escapeHtml(t('btn_close'))}</button>
        </div>
      </div>
    `;

    const bindModalEvents = () => {
      backdrop.querySelectorAll('.mark-one-btn').forEach((btn) => {
        btn.addEventListener('click', async (e) => {
          e.stopPropagation();
          await markNotificationRead(Number(btn.dataset.nid));
          backdrop.querySelector('#notifModalBody').innerHTML = renderBody();
          bindModalEvents();
        });
      });
      backdrop.querySelectorAll('.notif-item').forEach((item) => {
        item.addEventListener('click', async () => {
          const nid = Number(item.dataset.nid);
          const reqId = Number(item.dataset.req || 0);
          const donId = Number(item.dataset.don || 0);
          await markNotificationRead(nid);
          backdrop.remove();
          handleNotificationNavigation({ requestId: reqId, donationId: donId });
        });
      });
    };

    bindModalEvents();
    backdrop.querySelector('#notifModalMarkAll').addEventListener('click', async () => {
      await markAllNotificationsRead();
      backdrop.querySelector('#notifModalBody').innerHTML = renderBody();
      bindModalEvents();
    });
    backdrop.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => backdrop.remove()));
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) backdrop.remove();
    });
    document.body.appendChild(backdrop);
  }

  function openProfileModal() {
    if (!currentUserState) return;
    const u = currentUserState;
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop open';
    backdrop.innerHTML = `
      <div class="modal modal-lg" role="dialog" aria-modal="true">
        <div class="modal-header">
          <h3>${escapeHtml(t('profile_modal_title'))}</h3>
          <button type="button" class="modal-close" data-close>&times;</button>
        </div>
        <div class="modal-body">
          <div id="profileErr" class="form-error"></div>
          <form id="profileModalForm" class="form-grid">
            <div class="form-group">
              <label>${escapeHtml(t('profile_email_readonly'))}</label>
              <input type="email" value="${escapeHtml(u.email)}" disabled />
            </div>
            <div class="form-group">
              <label>${escapeHtml(t('reg_full_name'))} *</label>
              <input type="text" id="prof_full_name" required value="${escapeHtml(u.full_name)}" />
            </div>
            <div class="form-group">
              <label>${escapeHtml(t('reg_phone'))} *</label>
              <input type="tel" id="prof_phone" required value="${escapeHtml(u.phone)}" />
            </div>
            <div class="form-group">
              <label>${escapeHtml(u.role === 'ngo' ? t('reg_ngo_org_name') : t('reg_org_name'))}</label>
              <input type="text" id="prof_org_name" value="${escapeHtml(u.organization_name || '')}" ${u.role === 'ngo' ? 'required' : ''} />
            </div>
            ${
              u.role === 'donor'
                ? `<div class="form-group">
                     <label>${escapeHtml(t('reg_donor_type'))}</label>
                     <select id="prof_donor_type">
                       ${['Restaurant', 'Hotel', 'Hostel / PG', 'Supermarket / Grocery', 'Event Organizer / Catering', 'Individual']
                         .map((dt) => `<option value="${escapeHtml(dt)}" ${u.donor_type === dt ? 'selected' : ''}>${escapeHtml(translateDonorType(dt))}</option>`)
                         .join('')}
                     </select>
                   </div>`
                : ''
            }
            ${
              u.role === 'ngo'
                ? `<div class="form-group">
                     <label>${escapeHtml(t('reg_ngo_reg_no'))}</label>
                     <input type="text" id="prof_ngo_reg" value="${escapeHtml(u.ngo_registration_no || '')}" />
                   </div>`
                : ''
            }
            <div class="form-group full">
              <label>${escapeHtml(t('reg_address'))}</label>
              <input type="text" id="prof_address" value="${escapeHtml(u.address || '')}" />
            </div>
            <div class="form-group">
              <label>${escapeHtml(t('reg_city'))} *</label>
              <input type="text" id="prof_city" required value="${escapeHtml(u.city)}" />
            </div>
            <div class="form-group">
              <label>${escapeHtml(t('reg_village'))}</label>
              <input type="text" id="prof_village" value="${escapeHtml(u.village_town || '')}" />
            </div>
            <div class="form-group">
              <label>${escapeHtml(t('reg_district'))} *</label>
              <input type="text" id="prof_district" required value="${escapeHtml(u.district)}" />
            </div>
            <div class="form-group">
              <label>${escapeHtml(t('reg_state'))} *</label>
              <input type="text" id="prof_state" required value="${escapeHtml(u.state)}" />
            </div>
            <div class="form-group">
              <label>${escapeHtml(t('reg_pin'))} *</label>
              <input type="text" id="prof_pin" maxlength="6" pattern="\\d{6}" required value="${escapeHtml(u.pin_code)}" />
            </div>
            <div class="form-group">
              <label>${escapeHtml(t('lang_label'))}</label>
              <select id="prof_lang">
                ${(window.FoodBridgeI18n ? window.FoodBridgeI18n.LANGUAGES : [])
                  .map((l) => `<option value="${l.code}" ${getLanguage() === l.code ? 'selected' : ''}>${escapeHtml(l.nativeName)} (${escapeHtml(l.name)})</option>`)
                  .join('')}
              </select>
            </div>
            <div class="form-group full" style="display:flex;flex-direction:row;justify-content:flex-end;gap:10px;margin-top:6px;">
              <button type="button" class="btn btn-ghost" data-close>${escapeHtml(t('btn_cancel'))}</button>
              <button type="submit" id="saveProfileBtn" class="btn btn-primary">${escapeHtml(t('profile_save_btn'))}</button>
            </div>
          </form>
        </div>
      </div>
    `;

    backdrop.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => backdrop.remove()));
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) backdrop.remove();
    });

    backdrop.querySelector('#profileModalForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const errEl = backdrop.querySelector('#profileErr');
      const saveBtn = backdrop.querySelector('#saveProfileBtn');
      errEl.classList.remove('show');
      setButtonLoading(saveBtn, true);
      try {
        const nextLang = backdrop.querySelector('#prof_lang').value;
        const res = await apiFetch('/api/profile', {
          method: 'PATCH',
          body: JSON.stringify({
            full_name: backdrop.querySelector('#prof_full_name').value.trim(),
            phone: backdrop.querySelector('#prof_phone').value.trim(),
            organization_name: backdrop.querySelector('#prof_org_name').value.trim(),
            donor_type: backdrop.querySelector('#prof_donor_type')?.value || undefined,
            ngo_registration_no: backdrop.querySelector('#prof_ngo_reg')?.value.trim() || undefined,
            address: backdrop.querySelector('#prof_address').value.trim(),
            city: backdrop.querySelector('#prof_city').value.trim(),
            village_town: backdrop.querySelector('#prof_village').value.trim(),
            district: backdrop.querySelector('#prof_district').value.trim(),
            state: backdrop.querySelector('#prof_state').value.trim(),
            pin_code: backdrop.querySelector('#prof_pin').value.trim(),
            preferred_language: nextLang
          })
        });
        currentUserState = res.data.user;
        await setLanguage(nextLang, { syncServer: false });
        const menuName = document.getElementById('profileMenuName');
        if (menuName) menuName.textContent = currentUserState.organization_name || currentUserState.full_name;
        window.dispatchEvent(new CustomEvent('foodbridge:user-updated', { detail: { user: currentUserState } }));
        showToast(res.message, 'success');
        backdrop.remove();
      } catch (err) {
        errEl.textContent = err.message;
        errEl.classList.add('show');
      } finally {
        setButtonLoading(saveBtn, false);
      }
    });

    document.body.appendChild(backdrop);
  }

  function openChangePasswordModal() {
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop open';
    backdrop.innerHTML = `
      <div class="modal" role="dialog" aria-modal="true">
        <div class="modal-header">
          <h3>${escapeHtml(t('change_pw_title'))}</h3>
          <button type="button" class="modal-close" data-close>&times;</button>
        </div>
        <div class="modal-body">
          <div class="info-banner neutral">${escapeHtml(t('change_pw_hint'))}</div>
          <div id="changePwErr" class="form-error"></div>
          <form id="changePwForm" class="form-grid" style="grid-template-columns:1fr;">
            <div class="form-group">
              <label>${escapeHtml(t('change_pw_current'))} *</label>
              <input type="password" id="cp_current" required autocomplete="current-password" />
            </div>
            <div class="form-group">
              <label>${escapeHtml(t('change_pw_new'))} *</label>
              <input type="password" id="cp_new" required minlength="8" autocomplete="new-password" />
            </div>
            <div class="form-group">
              <label>${escapeHtml(t('change_pw_confirm'))} *</label>
              <input type="password" id="cp_confirm" required minlength="8" autocomplete="new-password" />
            </div>
            <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:6px;">
              <button type="button" class="btn btn-ghost" data-close>${escapeHtml(t('btn_cancel'))}</button>
              <button type="submit" id="cpSubmitBtn" class="btn btn-primary">${escapeHtml(t('change_pw_btn'))}</button>
            </div>
          </form>
        </div>
      </div>
    `;

    backdrop.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => backdrop.remove()));
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) backdrop.remove();
    });

    backdrop.querySelector('#changePwForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const errEl = backdrop.querySelector('#changePwErr');
      const btn = backdrop.querySelector('#cpSubmitBtn');
      errEl.classList.remove('show');
      const newPw = backdrop.querySelector('#cp_new').value;
      const confirmPw = backdrop.querySelector('#cp_confirm').value;
      if (newPw !== confirmPw) {
        errEl.textContent = t('pw_mismatch');
        errEl.classList.add('show');
        return;
      }
      setButtonLoading(btn, true);
      try {
        const res = await apiFetch('/api/profile/change-password', {
          method: 'POST',
          body: JSON.stringify({
            current_password: backdrop.querySelector('#cp_current').value,
            new_password: newPw,
            confirm_password: confirmPw
          })
        });
        showToast(res.message, 'success');
        backdrop.remove();
      } catch (err) {
        errEl.textContent = err.message;
        errEl.classList.add('show');
      } finally {
        setButtonLoading(btn, false);
      }
    });

    document.body.appendChild(backdrop);
  }

  async function openRequestDetailsModal(requestId, viewerRole, { onUpdated } = {}) {
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop open';
    backdrop.innerHTML = `
      <div class="modal modal-lg" role="dialog" aria-modal="true">
        <div class="modal-header">
          <h3>${escapeHtml(t('req_details_title'))}</h3>
          <button type="button" class="modal-close" data-close>&times;</button>
        </div>
        <div class="modal-body" id="reqDetailsModalBody">
          <div class="loader-wrap"><div class="spinner"></div></div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-primary" data-close>${escapeHtml(t('btn_close'))}</button>
        </div>
      </div>
    `;
    backdrop.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => backdrop.remove()));
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) backdrop.remove();
    });
    document.body.appendChild(backdrop);

    async function loadAndRender() {
      const bodyEl = backdrop.querySelector('#reqDetailsModalBody');
      try {
        const res = await apiFetch(`/api/requests/${requestId}`);
        const { request: r, messages, history } = res.data;
        const canMessage = ['donor', 'ngo'].includes(viewerRole);
        const canReportIssue = viewerRole === 'ngo' && ['ACCEPTED', 'READY_FOR_PICKUP'].includes(r.status);

        bodyEl.innerHTML = `
          <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;margin-bottom:14px;">
            <div>
              <h4 style="margin:0 0 4px;font-size:1.12rem;">${escapeHtml(r.food_name)}</h4>
              <div style="font-size:0.86rem;color:var(--ink-muted);">
                ${escapeHtml(translateCategory(r.category))} &middot;
                <strong>${escapeHtml(r.requested_quantity)} ${escapeHtml(translateUnit(r.quantity_unit))}</strong>
                ${r.beneficiaries_count ? ` &middot; ${escapeHtml(t('sec_beneficiaries'))}: ${escapeHtml(r.beneficiaries_count)}` : ''}
              </div>
            </div>
            ${renderRequestStatusBadge(r.status, { showHint: true })}
          </div>

          <div class="detail-blocks">
            <div class="detail-block">
              <div class="detail-block-label">${escapeHtml(t('sec_ngo_message'))}</div>
              <div class="detail-block-value">${escapeHtml(r.message || '-')}</div>
              ${r.pickup_plan ? `<div style="font-size:0.82rem;color:var(--ink-muted);margin-top:4px;"><strong>${escapeHtml(t('sec_pickup_plan'))}:</strong> ${escapeHtml(r.pickup_plan)}</div>` : ''}
            </div>

            <div class="detail-block">
              <div class="detail-block-label">${escapeHtml(t('sec_donor_response'))}</div>
              <div class="detail-block-value">${escapeHtml(r.donor_response_note || '-')}</div>
            </div>

            <div class="detail-block">
              <div class="detail-block-label">${escapeHtml(t('sec_pickup_instructions'))}</div>
              <div class="detail-block-value">${escapeHtml(r.pickup_instructions || '-')}</div>
              ${r.scheduled_pickup_time ? `<div style="font-size:0.82rem;color:var(--primary-dark);margin-top:4px;">${escapeHtml(formatDateTime(r.scheduled_pickup_time))}</div>` : ''}
            </div>

            <div class="detail-block">
              <div class="detail-block-label">${escapeHtml(t('sec_latest_update'))}</div>
              <div class="detail-block-value">${escapeHtml(r.latest_update || '-')} <span style="color:var(--ink-subtle);font-size:0.8rem;">(${escapeHtml(formatDateTime(r.latest_update_at || r.updated_at))})</span></div>
            </div>

            <div class="detail-block">
              <div class="detail-block-label">${escapeHtml(t('sec_pickup_details'))}</div>
              <div class="detail-block-value">
                <strong>${escapeHtml(t('col_donor_name'))}:</strong> ${escapeHtml(r.donor_name)} (${escapeHtml(r.contact_name)} &middot; ${escapeHtml(r.contact_phone)})<br/>
                <strong>${escapeHtml(t('field_pickup_addr'))}:</strong> ${escapeHtml(r.pickup_address)}, ${escapeHtml(formatLocation(r))}<br/>
                <strong>${escapeHtml(t('col_ngo_name'))}:</strong> ${escapeHtml(r.ngo_name)} (${escapeHtml(r.ngo_contact_name)} &middot; ${escapeHtml(r.ngo_phone)})
                ${r.pickup_person_name ? `<br/><strong>Receiver:</strong> ${escapeHtml(r.pickup_person_name)} (${escapeHtml(r.pickup_person_phone || '')})` : ''}
              </div>
            </div>
          </div>

          <h4 style="margin:14px 0 8px;font-size:0.95rem;">${escapeHtml(t('sec_messages_thread'))}</h4>
          <div class="message-thread" id="reqMsgThread">
            ${
              messages.length
                ? messages
                    .map(
                      (m) => `
                  <div class="msg-bubble ${m.sender_role === viewerRole ? 'mine' : ''}">
                    <div class="msg-meta">
                      <strong>${escapeHtml(m.sender_name)} (${escapeHtml(translateRole(m.sender_role))})</strong>
                      <span>${escapeHtml(formatDateTime(m.created_at))}</span>
                    </div>
                    <div class="msg-text">${escapeHtml(m.message)}</div>
                  </div>
                `
                    )
                    .join('')
                : `<div style="color:var(--ink-subtle);font-size:0.85rem;text-align:center;padding:10px;">${escapeHtml(t('msg_empty'))}</div>`
            }
          </div>

          ${
            canMessage
              ? `<form id="reqMessageForm" style="display:flex;gap:8px;margin-bottom:14px;">
                   <input type="text" id="reqMessageInput" required minlength="2" placeholder="${escapeHtml(t('msg_placeholder'))}" style="flex:1;" />
                   <button type="submit" id="reqMessageSendBtn" class="btn btn-primary btn-sm">${escapeHtml(t('msg_send_btn'))}</button>
                 </form>`
              : ''
          }

          ${
            canReportIssue
              ? `<details style="margin-bottom:14px;">
                   <summary style="cursor:pointer;font-size:0.86rem;font-weight:600;color:var(--danger);">${escapeHtml(t('btn_report_issue'))}</summary>
                   <form id="reportIssueForm" style="display:flex;gap:8px;margin-top:8px;">
                     <input type="text" id="reportIssueInput" required minlength="5" placeholder="${escapeHtml(t('issue_placeholder'))}" style="flex:1;" />
                     <button type="submit" class="btn btn-danger btn-sm">${escapeHtml(t('btn_send'))}</button>
                   </form>
                 </details>`
              : ''
          }

          ${
            history.length
              ? `<h4 style="margin:12px 0 8px;font-size:0.95rem;">${escapeHtml(t('sec_status_history'))}</h4>
                 <ul class="timeline-list">
                   ${history
                     .map(
                       (h) => `
                     <li class="timeline-item">
                       <div>
                         <strong>${escapeHtml(formatRequestStatusLabel(h.to_status))}</strong>
                         ${h.note ? `<div style="color:var(--ink-muted);font-size:0.8rem;">${escapeHtml(h.note)}</div>` : ''}
                       </div>
                       <span style="color:var(--ink-subtle);font-size:0.78rem;white-space:nowrap;">${escapeHtml(formatDateTime(h.created_at))}</span>
                     </li>
                   `
                     )
                     .join('')}
                 </ul>`
              : ''
          }
        `;

        const threadEl = bodyEl.querySelector('#reqMsgThread');
        if (threadEl) threadEl.scrollTop = threadEl.scrollHeight;

        const msgForm = bodyEl.querySelector('#reqMessageForm');
        if (msgForm) {
          msgForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            const input = bodyEl.querySelector('#reqMessageInput');
            const sendBtn = bodyEl.querySelector('#reqMessageSendBtn');
            const msg = input.value.trim();
            if (msg.length < 2) return;
            setButtonLoading(sendBtn, true);
            try {
              await apiFetch(`/api/requests/${requestId}/messages`, {
                method: 'POST',
                body: JSON.stringify({ message: msg })
              });
              input.value = '';
              await loadAndRender();
              if (onUpdated) onUpdated();
            } catch (err) {
              showToast(err.message, 'error');
              setButtonLoading(sendBtn, false);
            }
          });
        }

        const issueForm = bodyEl.querySelector('#reportIssueForm');
        if (issueForm) {
          issueForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            const issue = bodyEl.querySelector('#reportIssueInput').value.trim();
            if (issue.length < 5) return;
            try {
              const res = await apiFetch(`/api/requests/${requestId}/report-issue`, {
                method: 'POST',
                body: JSON.stringify({ issue })
              });
              showToast(res.message, 'success');
              await loadAndRender();
              if (onUpdated) onUpdated();
            } catch (err) {
              showToast(err.message, 'error');
            }
          });
        }
      } catch (err) {
        bodyEl.innerHTML = `<div class="empty-state"><p>${escapeHtml(err.message)}</p></div>`;
      }
    }

    await loadAndRender();
  }

  async function initPublicNavbar() {
    if (window.FoodBridgeI18n) {
      window.FoodBridgeI18n.setLanguage(getLanguage(), { silent: true });
    }

    const navToggle = document.getElementById('navToggle');
    const navInner = document.getElementById('navInner');
    if (navToggle && navInner) {
      navToggle.addEventListener('click', () => navInner.classList.toggle('open'));
    }

    const actionsEl = document.getElementById('navAuthActions');
    try {
      const res = await apiFetch('/api/auth/me');
      const user = res.data.user;
      currentUserState = user;
      if (user.preferred_language && window.FoodBridgeI18n) {
        window.FoodBridgeI18n.setLanguage(user.preferred_language, { silent: true });
      }
      if (actionsEl) {
        renderHeaderControls(actionsEl, user, { showDashboardLink: true });
      }
      startNotificationPolling();
      return user;
    } catch {
      currentUserState = null;
      if (actionsEl) {
        renderHeaderControls(actionsEl, null);
      }
      return null;
    }
  }

  async function logoutAndRedirect() {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // Ignore error and redirect anyway
    }
    window.location.href = '/login.html';
  }

  async function requireDashboardUser(expectedRole, callbacks = {}) {
    if (window.FoodBridgeI18n) {
      window.FoodBridgeI18n.setLanguage(getLanguage(), { silent: true });
    }
    try {
      const res = await apiFetch('/api/auth/me');
      const user = res.data.user;
      if (user.role !== expectedRole) {
        window.location.href = DASHBOARD_BY_ROLE[user.role] || '/login.html';
        return null;
      }
      currentUserState = user;
      if (user.preferred_language && window.FoodBridgeI18n) {
        window.FoodBridgeI18n.setLanguage(user.preferred_language, { silent: true });
      }
      const dashControls = document.getElementById('dashHeaderControls');
      if (dashControls) {
        renderHeaderControls(dashControls, user, { showDashboardLink: false });
      }
      startNotificationPolling(callbacks);
      return user;
    } catch {
      window.location.href = '/login.html';
      return null;
    }
  }

  return {
    DASHBOARD_BY_ROLE,
    t,
    getLanguage,
    setLanguage,
    translateCategory,
    translateUnit,
    translateDonorType,
    translateRole,
    showToast,
    escapeHtml,
    formatDateTime,
    toDateTimeLocalInput,
    formatLocation,
    formatCountdownText,
    renderCountdownHtml,
    startLiveCountdowns,
    sanitizeTelHref,
    renderCallDonorButton,
    statusBadgeClass,
    formatRequestStatusLabel,
    formatRequestStatusDesc,
    renderRequestStatusBadge,
    renderDonationStatusBadge,
    apiFetch,
    setButtonLoading,
    confirmDialog,
    renderHeaderControls,
    loadNotifications,
    openRequestDetailsModal,
    openProfileModal,
    openLanguageModal,
    openNotificationsModal,
    openChangePasswordModal,
    initPublicNavbar,
    logoutAndRedirect,
    requireDashboardUser
  };
})();
