document.addEventListener('DOMContentLoaded', async () => {
  let currentUser = null;
  let availableDonations = [];
  let myRequests = [];
  let requestStats = {
    totalAvailableFood: 0,
    totalRequests: 0,
    awaitingResponse: 0,
    acceptedRequests: 0,
    readyForPickup: 0,
    activeRequests: 0,
    completedPickups: 0,
    rejectedOrCancelled: 0
  };
  let activeNgoSubtab = 'ALL';

  const sidebar = document.getElementById('sidebar');

  function switchTab(tabId) {
    document.querySelectorAll('.sidebar-btn[data-tab]').forEach((b) => {
      b.classList.toggle('active', b.dataset.tab === tabId);
    });
    document.querySelectorAll('.tab-section').forEach((sec) => {
      sec.classList.toggle('active', sec.id === tabId);
    });
    sidebar.classList.remove('open');
  }

  function updateUserHeader(user) {
    const displayName = user.organization_name || user.full_name;
    document.getElementById('welcomeHeading').textContent = FoodBridge.t('ngo_welcome', { name: displayName });
    document.getElementById('ngoLocationSub').textContent = `${user.full_name} · ${FoodBridge.formatLocation(user)}`;
    document.getElementById('sidebarUserName').textContent = displayName;
    document.getElementById('sidebarUserMeta').textContent = user.ngo_registration_no
      ? `Reg: ${user.ngo_registration_no}`
      : user.email;
  }

  function openRequestAndFocus(requestId) {
    switchTab('myRequestsTab');
    activeNgoSubtab = 'ALL';
    renderRequestsTabs();
    FoodBridge.openRequestDetailsModal(requestId, 'ngo', { onUpdated: loadNgoDashboardData });
  }

  currentUser = await FoodBridge.requireDashboardUser('ngo', {
    onNotificationClick: ({ requestId }) => {
      if (requestId) openRequestAndFocus(requestId);
      else switchTab('myRequestsTab');
    },
    onNewNotifications: () => {
      loadNgoDashboardData();
    }
  });
  if (!currentUser) return;

  updateUserHeader(currentUser);

  document.getElementById('mobileMenuBtn').addEventListener('click', () => sidebar.classList.toggle('open'));
  document.querySelectorAll('.sidebar-btn[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });
  document.getElementById('logoutBtn').addEventListener('click', () => FoodBridge.logoutAndRedirect());

  window.addEventListener('foodbridge:user-updated', (e) => {
    currentUser = e.detail.user;
    updateUserHeader(currentUser);
  });

  window.addEventListener('foodbridge:language-changed', () => {
    updateUserHeader(currentUser);
    renderAvailableDonations();
    renderRequestsTabs();
  });

  document.getElementById('filterMyLocationBtn').addEventListener('click', () => {
    switchTab('browseTab');
    document.getElementById('searchDistrict').value = currentUser.district || '';
    document.getElementById('searchState').value = currentUser.state || '';
    document.getElementById('searchCity').value = '';
    document.getElementById('searchPin').value = '';
    loadAvailableDonations();
  });

  function renderAvailableDonations() {
    const grid = document.getElementById('availableFoodGrid');
    if (!availableDonations.length) {
      grid.innerHTML = `
        <div class="empty-state" style="grid-column:1/-1;">
          <h3>${FoodBridge.escapeHtml(FoodBridge.t('browse_empty_title'))}</h3>
          <p>${FoodBridge.escapeHtml(FoodBridge.t('browse_empty_desc'))}</p>
        </div>
      `;
      return;
    }

    grid.innerHTML = availableDonations
      .map((d) => {
        const imgHtml = d.image_path
          ? `<img src="${FoodBridge.escapeHtml(d.image_path)}" alt="${FoodBridge.escapeHtml(d.food_name)}" />`
          : `<svg width="42" height="42" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M3 11h18M5 11v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7M8 11V7a4 4 0 0 1 8 0v4"/></svg>`;
        const unit = FoodBridge.translateUnit(d.quantity_unit);
        const reqAction = d.already_requested
          ? `<button type="button" class="btn btn-outline btn-sm" disabled style="flex:1;">${FoodBridge.escapeHtml(FoodBridge.formatRequestStatusLabel(d.my_request_status))}</button>`
          : `<button type="button" class="btn btn-primary btn-sm open-request-btn" data-id="${d.id}" style="flex:1;">${FoodBridge.escapeHtml(FoodBridge.t('ngo_btn_request_food'))}</button>`;

        return `
          <article class="donation-card">
            <div class="donation-thumb">${imgHtml}</div>
            <div class="donation-body">
              <div class="donation-meta">
                <span class="badge badge-green">${FoodBridge.escapeHtml(FoodBridge.translateCategory(d.category))}</span>
                <span class="badge badge-blue">${FoodBridge.escapeHtml(d.quantity_available)} ${FoodBridge.escapeHtml(unit)} ${FoodBridge.escapeHtml(FoodBridge.t('ngo_left'))}</span>
              </div>
              <h3 class="donation-title">${FoodBridge.escapeHtml(d.food_name)}</h3>
              <ul class="donation-info-list">
                <li><strong>${FoodBridge.escapeHtml(FoodBridge.t('col_donor_name'))}:</strong> ${FoodBridge.escapeHtml(d.donor_name)}</li>
                <li><strong>${FoodBridge.escapeHtml(FoodBridge.t('col_location'))}:</strong> ${FoodBridge.escapeHtml(FoodBridge.formatLocation(d))}</li>
                <li>${FoodBridge.renderCountdownHtml(d.expires_at)}</li>
              </ul>
              <div class="donation-actions">
                <button type="button" class="btn btn-outline btn-sm view-full-btn" data-id="${d.id}">${FoodBridge.escapeHtml(FoodBridge.t('btn_details'))}</button>
                ${reqAction}
              </div>
            </div>
          </article>
        `;
      })
      .join('');

    FoodBridge.startLiveCountdowns();

    grid.querySelectorAll('.view-full-btn').forEach((btn) => {
      btn.addEventListener('click', () => openFullDetailModal(Number(btn.dataset.id)));
    });
    grid.querySelectorAll('.open-request-btn').forEach((btn) => {
      btn.addEventListener('click', () => openRequestModal(Number(btn.dataset.id)));
    });
  }

  async function loadAvailableDonations() {
    const grid = document.getElementById('availableFoodGrid');
    grid.innerHTML = `
      <div class="loader-wrap" style="grid-column:1/-1;">
        <div class="spinner"></div>
        <span>${FoodBridge.escapeHtml(FoodBridge.t('loading_donations'))}</span>
      </div>
    `;

    const params = new URLSearchParams();
    const fields = {
      search: document.getElementById('searchFood').value.trim(),
      category: document.getElementById('searchCategory').value,
      city: document.getElementById('searchCity').value.trim(),
      district: document.getElementById('searchDistrict').value.trim(),
      state: document.getElementById('searchState').value.trim(),
      pin_code: document.getElementById('searchPin').value.trim()
    };
    Object.entries(fields).forEach(([k, v]) => {
      if (v) params.set(k, v);
    });

    try {
      const res = await FoodBridge.apiFetch(`/api/donations?${params.toString()}`);
      availableDonations = res.data.donations;
      renderAvailableDonations();
    } catch (err) {
      grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;"><p>${FoodBridge.escapeHtml(err.message)}</p></div>`;
    }
  }

  function openFullDetailModal(donationId) {
    const d = availableDonations.find((item) => item.id === donationId);
    if (!d) return;
    const donorPhone = d.donor_phone || d.contact_phone;
    const unit = FoodBridge.translateUnit(d.quantity_unit);
    document.getElementById('ngoDetailTitle').textContent = d.food_name;
    document.getElementById('ngoDetailBody').innerHTML = `
      ${d.image_path ? `<img src="${FoodBridge.escapeHtml(d.image_path)}" alt="${FoodBridge.escapeHtml(d.food_name)}" style="width:100%;max-height:220px;object-fit:cover;border-radius:8px;margin-bottom:14px;" />` : ''}
      <p style="margin-top:0;color:var(--ink-muted);">${FoodBridge.escapeHtml(d.description || FoodBridge.t('no_description'))}</p>
      <ul class="donation-info-list">
        <li><strong>${FoodBridge.escapeHtml(FoodBridge.t('field_category'))}:</strong> ${FoodBridge.escapeHtml(FoodBridge.translateCategory(d.category))}</li>
        <li><strong>${FoodBridge.escapeHtml(FoodBridge.t('col_quantity'))}:</strong> ${FoodBridge.escapeHtml(d.quantity_available)} / ${FoodBridge.escapeHtml(d.quantity_total)} ${FoodBridge.escapeHtml(unit)}</li>
        <li><strong>${FoodBridge.escapeHtml(FoodBridge.t('field_prepared'))}:</strong> ${FoodBridge.escapeHtml(FoodBridge.formatDateTime(d.prepared_at))}</li>
        <li>${FoodBridge.renderCountdownHtml(d.expires_at)}</li>
        <li><strong>${FoodBridge.escapeHtml(FoodBridge.t('field_pickup_addr'))}:</strong> ${FoodBridge.escapeHtml(d.pickup_address)}</li>
        <li><strong>${FoodBridge.escapeHtml(FoodBridge.t('col_location'))}:</strong> ${FoodBridge.escapeHtml(FoodBridge.formatLocation(d))}</li>
        <li><strong>${FoodBridge.escapeHtml(FoodBridge.t('col_donor_name'))}:</strong> ${FoodBridge.escapeHtml(d.donor_name)} (${FoodBridge.escapeHtml(FoodBridge.translateDonorType(d.donor_type || 'Individual'))})</li>
        <li>
          <div class="contact-row-wrap">
            <span><strong>${FoodBridge.escapeHtml(FoodBridge.t('field_contact_name'))}:</strong> ${FoodBridge.escapeHtml(d.contact_name)} &middot; ${FoodBridge.escapeHtml(donorPhone)}</span>
            ${d.can_view_contact !== false ? FoodBridge.renderCallDonorButton(donorPhone) : ''}
          </div>
        </li>
      </ul>
    `;
    FoodBridge.startLiveCountdowns();
    const footer = document.getElementById('ngoDetailFooter');
    if (d.already_requested) {
      footer.innerHTML = FoodBridge.renderRequestStatusBadge(d.my_request_status);
    } else {
      footer.innerHTML = `<button type="button" class="btn btn-primary" id="modalReqNowBtn">${FoodBridge.escapeHtml(FoodBridge.t('ngo_btn_req_modal'))}</button>`;
      document.getElementById('modalReqNowBtn').addEventListener('click', () => {
        document.getElementById('donationDetailModal').classList.remove('open');
        openRequestModal(d.id);
      });
    }
    document.getElementById('donationDetailModal').classList.add('open');
  }

  function openRequestModal(donationId) {
    const d = availableDonations.find((item) => item.id === donationId);
    if (!d) return;
    const unit = FoodBridge.translateUnit(d.quantity_unit);
    document.getElementById('requestFormError').classList.remove('show');
    document.getElementById('req_donation_id').value = d.id;
    document.getElementById('requestFoodSummary').textContent = `${d.food_name} — ${d.quantity_available} ${unit} (${FoodBridge.formatLocation(d)})`;
    document.getElementById('reqMaxHint').textContent = FoodBridge.t('ngo_max_hint', {
      qty: d.quantity_available,
      unit
    });
    const qtyInput = document.getElementById('req_quantity');
    qtyInput.max = d.quantity_available;
    qtyInput.value = d.quantity_available;
    document.getElementById('req_beneficiaries').value = '';
    document.getElementById('req_pickup_plan').value = '';
    document.getElementById('req_contact_name').value = currentUser.full_name || '';
    document.getElementById('req_contact_phone').value = currentUser.phone || '';
    document.getElementById('req_message').value = '';
    document.getElementById('requestFoodModal').classList.add('open');
  }

  function renderNgoRequestSubtabs() {
    const bar = document.getElementById('ngoReqSubtabs');
    const tabs = [
      { key: 'ALL', label: FoodBridge.t('req_sec_all_ngo'), count: requestStats.totalRequests },
      { key: 'AWAITING', label: FoodBridge.t('req_sec_awaiting'), count: requestStats.awaitingResponse },
      { key: 'ACCEPTED', label: FoodBridge.t('req_sec_accepted'), count: requestStats.acceptedRequests },
      { key: 'READY', label: FoodBridge.t('req_sec_ready'), count: requestStats.readyForPickup },
      { key: 'COMPLETED', label: FoodBridge.t('req_sec_completed'), count: requestStats.completedPickups },
      { key: 'CLOSED', label: FoodBridge.t('req_sec_closed'), count: requestStats.rejectedOrCancelled }
    ];

    bar.innerHTML = tabs
      .map(
        (tab) => `
        <button type="button" class="subtab-btn ${activeNgoSubtab === tab.key ? 'active' : ''}" data-subtab="${tab.key}">
          <span>${FoodBridge.escapeHtml(tab.label)}</span>
          <span class="subtab-count">${tab.count}</span>
        </button>
      `
      )
      .join('');

    bar.querySelectorAll('.subtab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeNgoSubtab = btn.dataset.subtab;
        renderRequestsTabs();
      });
    });
  }

  function getFilteredNgoRequests() {
    switch (activeNgoSubtab) {
      case 'AWAITING':
        return myRequests.filter((r) => r.status === 'REQUESTED');
      case 'ACCEPTED':
        return myRequests.filter((r) => r.status === 'ACCEPTED');
      case 'READY':
        return myRequests.filter((r) => r.status === 'READY_FOR_PICKUP');
      case 'COMPLETED':
        return myRequests.filter((r) => r.status === 'COMPLETED');
      case 'CLOSED':
        return myRequests.filter((r) => ['REJECTED', 'CANCELLED'].includes(r.status));
      default:
        return myRequests;
    }
  }

  function renderRequestsTabs() {
    renderNgoRequestSubtabs();
    const allContainer = document.getElementById('myRequestsContainer');
    const acceptedContainer = document.getElementById('acceptedContainer');
    const completedContainer = document.getElementById('completedContainer');

    const filteredMain = getFilteredNgoRequests();
    const activeList = myRequests.filter((r) => ['ACCEPTED', 'READY_FOR_PICKUP'].includes(r.status));
    const completedList = myRequests.filter((r) => r.status === 'COMPLETED');

    allContainer.innerHTML = filteredMain.length
      ? buildRequestsTable(filteredMain)
      : `<div class="empty-state"><h3>${FoodBridge.escapeHtml(FoodBridge.t('donor_empty_req_title'))}</h3><p>${FoodBridge.escapeHtml(FoodBridge.t('browse_empty_desc'))}</p></div>`;

    acceptedContainer.innerHTML = activeList.length
      ? buildRequestsTable(activeList)
      : `<div class="empty-state"><h3>${FoodBridge.escapeHtml(FoodBridge.t('donor_empty_req_title'))}</h3></div>`;

    completedContainer.innerHTML = completedList.length
      ? buildRequestsTable(completedList)
      : `<div class="empty-state"><h3>${FoodBridge.escapeHtml(FoodBridge.t('donor_empty_hist_title'))}</h3></div>`;

    FoodBridge.startLiveCountdowns();
    attachRequestActionHandlers();
  }

  function buildRequestsTable(rows) {
    return `
      <div class="table-responsive">
        <table class="dash-table-cards">
          <thead>
            <tr>
              <th>${FoodBridge.escapeHtml(FoodBridge.t('col_food_item'))}</th>
              <th>${FoodBridge.escapeHtml(FoodBridge.t('col_donor_name'))}</th>
              <th>${FoodBridge.escapeHtml(FoodBridge.t('col_req_qty'))}</th>
              <th>${FoodBridge.escapeHtml(FoodBridge.t('col_req_date'))}</th>
              <th>${FoodBridge.escapeHtml(FoodBridge.t('col_pickup_info'))}</th>
              <th>${FoodBridge.escapeHtml(FoodBridge.t('col_status'))}</th>
              <th>${FoodBridge.escapeHtml(FoodBridge.t('col_latest_update'))}</th>
              <th>${FoodBridge.escapeHtml(FoodBridge.t('col_actions'))}</th>
            </tr>
          </thead>
          <tbody>
            ${rows
              .map((r) => {
                const donorPhone = r.donor_phone || r.contact_phone;
                const unit = FoodBridge.translateUnit(r.quantity_unit);
                const showCountdown = ['REQUESTED', 'ACCEPTED', 'READY_FOR_PICKUP'].includes(r.status);
                const latestTs = FoodBridge.formatDateTime(r.latest_update_at || r.updated_at || r.created_at);

                const actions = [];
                if (r.status === 'REQUESTED' || r.status === 'ACCEPTED') {
                  actions.push(`<button type="button" class="btn btn-outline btn-sm cancel-ngo-req-btn" data-id="${r.id}">${FoodBridge.escapeHtml(FoodBridge.t('btn_cancel_req'))}</button>`);
                }
                if (r.status === 'READY_FOR_PICKUP') {
                  actions.push(`<button type="button" class="btn btn-primary btn-sm open-pickup-btn" data-id="${r.id}">${FoodBridge.escapeHtml(FoodBridge.t('btn_confirm_pickup'))}</button>`);
                }
                actions.push(`<button type="button" class="btn btn-outline btn-sm view-req-details-btn" data-id="${r.id}">${FoodBridge.escapeHtml(FoodBridge.t('btn_view_details'))}${r.message_count > 0 ? ` (${r.message_count})` : ''}</button>`);

                return `
                  <tr>
                    <td data-label="${FoodBridge.escapeHtml(FoodBridge.t('col_food_item'))}">
                      <strong>${FoodBridge.escapeHtml(r.food_name)}</strong><br/>
                      <span style="font-size:0.78rem;color:var(--ink-subtle);">${FoodBridge.escapeHtml(FoodBridge.translateCategory(r.category))}</span>
                      ${showCountdown ? `<div style="margin-top:6px;">${FoodBridge.renderCountdownHtml(r.expires_at)}</div>` : ''}
                    </td>
                    <td data-label="${FoodBridge.escapeHtml(FoodBridge.t('col_donor_name'))}">
                      <strong>${FoodBridge.escapeHtml(r.donor_name)}</strong>
                    </td>
                    <td data-label="${FoodBridge.escapeHtml(FoodBridge.t('col_req_qty'))}">
                      <strong>${FoodBridge.escapeHtml(r.requested_quantity)} ${FoodBridge.escapeHtml(unit)}</strong>
                    </td>
                    <td data-label="${FoodBridge.escapeHtml(FoodBridge.t('col_req_date'))}" style="font-size:0.84rem;">
                      ${FoodBridge.escapeHtml(FoodBridge.formatDateTime(r.created_at))}
                    </td>
                    <td data-label="${FoodBridge.escapeHtml(FoodBridge.t('col_pickup_info'))}">
                      <div class="contact-row-wrap" style="font-size:0.82rem;color:var(--ink-muted);">
                        <span>
                          ${FoodBridge.escapeHtml(r.pickup_address)}<br/>
                          ${FoodBridge.escapeHtml(FoodBridge.formatLocation(r))}<br/>
                          ${FoodBridge.escapeHtml(r.contact_name)} (${FoodBridge.escapeHtml(donorPhone)})
                          ${r.pickup_instructions ? `<br/><strong style="color:var(--primary-dark);">${FoodBridge.escapeHtml(r.pickup_instructions)}</strong>` : ''}
                        </span>
                        ${FoodBridge.renderCallDonorButton(donorPhone)}
                      </div>
                    </td>
                    <td data-label="${FoodBridge.escapeHtml(FoodBridge.t('col_status'))}">
                      ${FoodBridge.renderRequestStatusBadge(r.status, { showHint: true })}
                    </td>
                    <td data-label="${FoodBridge.escapeHtml(FoodBridge.t('col_latest_update'))}">
                      <div style="font-size:0.84rem;color:var(--ink);">${FoodBridge.escapeHtml(r.latest_update || '-')}</div>
                      <div style="font-size:0.75rem;color:var(--ink-subtle);">${FoodBridge.escapeHtml(latestTs)}</div>
                    </td>
                    <td data-label="${FoodBridge.escapeHtml(FoodBridge.t('col_actions'))}">
                      <div class="table-actions">${actions.join('')}</div>
                    </td>
                  </tr>
                `;
              })
              .join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  function attachRequestActionHandlers() {
    document.querySelectorAll('.cancel-ngo-req-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const ok = await FoodBridge.confirmDialog({
          title: FoodBridge.t('confirm_cancel_req_title'),
          message: FoodBridge.t('confirm_cancel_req_msg'),
          confirmText: FoodBridge.t('confirm_cancel_req_btn'),
          danger: true
        });
        if (!ok) return;
        try {
          const res = await FoodBridge.apiFetch(`/api/requests/${btn.dataset.id}/status`, {
            method: 'PATCH',
            body: JSON.stringify({ status: 'CANCELLED' })
          });
          FoodBridge.showToast(res.message, 'success');
          await loadNgoDashboardData();
        } catch (err) {
          FoodBridge.showToast(err.message, 'error');
        }
      });
    });

    document.querySelectorAll('.open-pickup-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const r = myRequests.find((item) => item.id === Number(btn.dataset.id));
        if (!r) return;
        const unit = FoodBridge.translateUnit(r.quantity_unit);
        document.getElementById('pickup_req_id').value = r.id;
        document.getElementById('confirmPickupSummary').innerHTML = `
          <div class="detail-block">
            <div class="detail-block-label">${FoodBridge.escapeHtml(FoodBridge.t('col_food_item'))}</div>
            <div class="detail-block-value"><strong>${FoodBridge.escapeHtml(r.food_name)}</strong> — ${FoodBridge.escapeHtml(r.requested_quantity)} ${FoodBridge.escapeHtml(unit)}</div>
          </div>
          <div class="detail-block">
            <div class="detail-block-label">${FoodBridge.escapeHtml(FoodBridge.t('col_donor_name'))} &amp; ${FoodBridge.escapeHtml(FoodBridge.t('col_pickup_info'))}</div>
            <div class="detail-block-value">
              ${FoodBridge.escapeHtml(r.donor_name)} (${FoodBridge.escapeHtml(r.contact_name)} &middot; ${FoodBridge.escapeHtml(r.donor_phone || r.contact_phone)})<br/>
              ${FoodBridge.escapeHtml(r.pickup_address)}, ${FoodBridge.escapeHtml(FoodBridge.formatLocation(r))}
              ${r.pickup_instructions ? `<br/><em>${FoodBridge.escapeHtml(r.pickup_instructions)}</em>` : ''}
            </div>
          </div>
        `;
        document.getElementById('pickup_person_name').value = currentUser.full_name || '';
        document.getElementById('pickup_person_phone').value = currentUser.phone || '';
        document.getElementById('pickup_notes').value = '';
        document.getElementById('pickupUpdateModal').classList.add('open');
      });
    });

    document.querySelectorAll('.view-req-details-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        FoodBridge.openRequestDetailsModal(Number(btn.dataset.id), 'ngo', {
          onUpdated: loadNgoDashboardData
        });
      });
    });
  }

  async function loadNgoRequests() {
    try {
      const res = await FoodBridge.apiFetch('/api/requests/ngo');
      myRequests = res.data.requests;
      requestStats = res.data.stats;

      document.getElementById('statAvailableFood').textContent = requestStats.totalAvailableFood;
      document.getElementById('statTotalRequests').textContent = requestStats.totalRequests;
      document.getElementById('statAcceptedRequests').textContent = requestStats.activeRequests;
      document.getElementById('statCompletedPickups').textContent = requestStats.completedPickups;

      renderRequestsTabs();
    } catch (err) {
      FoodBridge.showToast(err.message, 'error');
    }
  }

  async function loadNgoDashboardData() {
    await Promise.all([loadAvailableDonations(), loadNgoRequests()]);
  }

  document.getElementById('closeNgoDetailModal').addEventListener('click', () => {
    document.getElementById('donationDetailModal').classList.remove('open');
  });
  document.getElementById('closeRequestModal').addEventListener('click', () => {
    document.getElementById('requestFoodModal').classList.remove('open');
  });
  document.getElementById('cancelRequestBtn').addEventListener('click', () => {
    document.getElementById('requestFoodModal').classList.remove('open');
  });
  document.getElementById('closePickupModal').addEventListener('click', () => {
    document.getElementById('pickupUpdateModal').classList.remove('open');
  });
  document.getElementById('cancelPickupBtn').addEventListener('click', () => {
    document.getElementById('pickupUpdateModal').classList.remove('open');
  });

  document.getElementById('ngoSearchForm').addEventListener('submit', (e) => {
    e.preventDefault();
    loadAvailableDonations();
  });

  document.getElementById('resetSearchBtn').addEventListener('click', () => {
    document.getElementById('ngoSearchForm').reset();
    loadAvailableDonations();
  });

  document.getElementById('refreshNgoBtn').addEventListener('click', loadNgoDashboardData);

  const requestForm = document.getElementById('requestFoodForm');
  const submitRequestBtn = document.getElementById('submitRequestBtn');
  const reqErr = document.getElementById('requestFormError');

  requestForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    reqErr.classList.remove('show');
    FoodBridge.setButtonLoading(submitRequestBtn, true, FoodBridge.t('ngo_req_submitting'));

    try {
      const benefRaw = document.getElementById('req_beneficiaries').value;
      const res = await FoodBridge.apiFetch('/api/requests', {
        method: 'POST',
        body: JSON.stringify({
          donation_id: Number(document.getElementById('req_donation_id').value),
          requested_quantity: Number(document.getElementById('req_quantity').value),
          beneficiaries_count: benefRaw ? Number(benefRaw) : null,
          pickup_plan: document.getElementById('req_pickup_plan').value.trim(),
          ngo_contact_name: document.getElementById('req_contact_name').value.trim(),
          ngo_contact_phone: document.getElementById('req_contact_phone').value.trim(),
          message: document.getElementById('req_message').value.trim()
        })
      });
      FoodBridge.showToast(res.message, 'success');
      document.getElementById('requestFoodModal').classList.remove('open');
      await loadNgoDashboardData();
      switchTab('myRequestsTab');
    } catch (err) {
      reqErr.textContent = err.message;
      reqErr.classList.add('show');
    } finally {
      FoodBridge.setButtonLoading(submitRequestBtn, false);
    }
  });

  document.getElementById('pickupUpdateForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const saveBtn = document.getElementById('savePickupBtn');
    FoodBridge.setButtonLoading(saveBtn, true);
    try {
      const reqId = document.getElementById('pickup_req_id').value;
      const res = await FoodBridge.apiFetch(`/api/requests/${reqId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({
          status: 'COMPLETED',
          pickup_person_name: document.getElementById('pickup_person_name').value.trim(),
          pickup_person_phone: document.getElementById('pickup_person_phone').value.trim(),
          notes: document.getElementById('pickup_notes').value.trim()
        })
      });
      FoodBridge.showToast(res.message, 'success');
      document.getElementById('pickupUpdateModal').classList.remove('open');
      await loadNgoDashboardData();
    } catch (err) {
      FoodBridge.showToast(err.message, 'error');
    } finally {
      FoodBridge.setButtonLoading(saveBtn, false);
    }
  });

  await loadNgoDashboardData();

  const urlParams = new URLSearchParams(window.location.search);
  const targetReqId = Number(urlParams.get('requestId') || 0);
  if (targetReqId > 0) {
    openRequestAndFocus(targetReqId);
  }
});
