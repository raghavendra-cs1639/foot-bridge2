document.addEventListener('DOMContentLoaded', async () => {
  let currentUser = null;
  let myDonations = [];
  let incomingRequests = [];
  let requestStats = {
    newRequests: 0,
    acceptedRequests: 0,
    readyForPickup: 0,
    completedRequests: 0,
    rejectedOrCancelled: 0
  };
  let activeRequestSubtab = 'NEW';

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
    document.getElementById('welcomeHeading').textContent = FoodBridge.t('donor_welcome', { name: displayName });
    document.getElementById('donorLocationSub').textContent = `${FoodBridge.translateDonorType(user.donor_type || 'Individual')} · ${FoodBridge.formatLocation(user)}`;
    document.getElementById('sidebarUserName').textContent = user.full_name;
    document.getElementById('sidebarUserMeta').textContent = user.email;
  }

  function prefillLocationFields(user) {
    document.getElementById('pickup_address').value = user.address || '';
    document.getElementById('city').value = user.city || '';
    document.getElementById('village_town').value = user.village_town || '';
    document.getElementById('district').value = user.district || '';
    document.getElementById('state').value = user.state || '';
    document.getElementById('pin_code').value = user.pin_code || '';
    document.getElementById('contact_name').value = user.full_name || '';
    document.getElementById('contact_phone').value = user.phone || '';

    const now = new Date();
    const expiry = new Date(now.getTime() + 6 * 60 * 60 * 1000);
    document.getElementById('prepared_at').value = FoodBridge.toDateTimeLocalInput(now);
    document.getElementById('expires_at').value = FoodBridge.toDateTimeLocalInput(expiry);
  }

  function openRequestAndFocus(requestId) {
    const reqObj = incomingRequests.find((r) => r.id === Number(requestId));
    switchTab('requestsTab');
    if (reqObj) {
      if (reqObj.status === 'REQUESTED') activeRequestSubtab = 'NEW';
      else if (reqObj.status === 'ACCEPTED') activeRequestSubtab = 'ACCEPTED';
      else if (reqObj.status === 'READY_FOR_PICKUP') activeRequestSubtab = 'READY';
      else if (reqObj.status === 'COMPLETED') activeRequestSubtab = 'COMPLETED';
      else activeRequestSubtab = 'CLOSED';
      renderIncomingRequests();
    }
    FoodBridge.openRequestDetailsModal(requestId, 'donor', { onUpdated: loadAllDonorData });
  }

  currentUser = await FoodBridge.requireDashboardUser('donor', {
    onNotificationClick: ({ requestId }) => {
      if (requestId) openRequestAndFocus(requestId);
      else switchTab('requestsTab');
    },
    onNewNotifications: () => {
      loadAllDonorData();
    }
  });
  if (!currentUser) return;

  updateUserHeader(currentUser);
  prefillLocationFields(currentUser);

  document.getElementById('mobileMenuBtn').addEventListener('click', () => sidebar.classList.toggle('open'));
  document.querySelectorAll('.sidebar-btn[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });
  document.getElementById('quickAddBtn').addEventListener('click', () => switchTab('addDonationTab'));
  document.getElementById('logoutBtn').addEventListener('click', () => FoodBridge.logoutAndRedirect());

  window.addEventListener('foodbridge:user-updated', (e) => {
    currentUser = e.detail.user;
    updateUserHeader(currentUser);
  });

  window.addEventListener('foodbridge:language-changed', () => {
    updateUserHeader(currentUser);
    renderDonations();
    renderIncomingRequests();
  });

  document.getElementById('food_image').addEventListener('change', (e) => {
    const file = e.target.files[0];
    const preview = document.getElementById('createImagePreview');
    if (!file) {
      preview.style.display = 'none';
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      FoodBridge.showToast('Image must be 2 MB or smaller.', 'error');
      e.target.value = '';
      preview.style.display = 'none';
      return;
    }
    preview.src = URL.createObjectURL(file);
    preview.style.display = 'block';
  });

  function formatRequestBreakdown(d) {
    const counts = d.request_counts || {};
    const parts = [];
    if (counts.completed > 0) parts.push(`${counts.completed} ${FoodBridge.t('req_sec_completed')}`);
    if (counts.ready > 0) parts.push(`${counts.ready} ${FoodBridge.t('req_sec_ready')}`);
    if (counts.accepted > 0) parts.push(`${counts.accepted} ${FoodBridge.t('req_sec_accepted')}`);
    if (counts.pending > 0) parts.push(`${counts.pending} ${FoodBridge.t('req_sec_new')}`);
    if (!parts.length) return '';
    return `<div style="font-size:0.78rem;color:var(--ink-subtle);margin-top:2px;">${FoodBridge.escapeHtml(parts.join(' · '))}</div>`;
  }

  function renderDonationActionCell(d, showActions) {
    const displayStatus = d.effective_status || d.status;
    const buttons = [];
    if (showActions && d.can_edit) {
      buttons.push(`<button type="button" class="btn btn-outline btn-sm edit-donation-btn" data-id="${d.id}">${FoodBridge.escapeHtml(FoodBridge.t('btn_edit'))}</button>`);
    }
    if (showActions && ['Available', 'Requested'].includes(displayStatus) && d.can_delete) {
      buttons.push(`<button type="button" class="btn btn-warning btn-sm cancel-donation-btn" data-id="${d.id}">${FoodBridge.escapeHtml(FoodBridge.t('btn_cancel'))}</button>`);
    }
    if (d.can_delete) {
      buttons.push(`<button type="button" class="btn btn-danger btn-sm delete-donation-btn" data-id="${d.id}">${FoodBridge.escapeHtml(FoodBridge.t('btn_delete'))}</button>`);
    }

    const statusBadge = d.action_status ? FoodBridge.renderRequestStatusBadge(d.action_status) : '';
    if (!statusBadge && !buttons.length) {
      return '<span style="font-size:0.8rem;color:var(--ink-subtle);">-</span>';
    }
    return `${statusBadge}${buttons.join('')}`;
  }

  function formatDonationQuantityCell(d, isHistory) {
    const unit = FoodBridge.translateUnit(d.quantity_unit);
    if (isHistory) {
      const completedQty = Number(d.completed_quantity || 0);
      return `${FoodBridge.escapeHtml(completedQty)} / ${FoodBridge.escapeHtml(d.quantity_total)} ${FoodBridge.escapeHtml(unit)}`;
    }
    return `${FoodBridge.escapeHtml(d.quantity_available)} / ${FoodBridge.escapeHtml(d.quantity_total)} ${FoodBridge.escapeHtml(unit)}`;
  }

  function buildDonationTable(rows, { showActions, isHistory }) {
    const qtyLabel = isHistory ? FoodBridge.t('col_dist_total') : FoodBridge.t('col_quantity');
    return `
      <div class="table-responsive">
        <table class="dash-table-cards">
          <thead>
            <tr>
              <th>${FoodBridge.escapeHtml(FoodBridge.t('col_food'))}</th>
              <th>${FoodBridge.escapeHtml(qtyLabel)}</th>
              <th>${FoodBridge.escapeHtml(FoodBridge.t('col_location'))}</th>
              <th>${FoodBridge.escapeHtml(FoodBridge.t('col_expires'))}</th>
              <th>${FoodBridge.escapeHtml(FoodBridge.t('col_status'))}</th>
              <th>${FoodBridge.escapeHtml(FoodBridge.t('col_requests'))}</th>
              <th>${FoodBridge.escapeHtml(FoodBridge.t('col_actions'))}</th>
            </tr>
          </thead>
          <tbody>
            ${rows
              .map(
                (d) => `
              <tr>
                <td data-label="${FoodBridge.escapeHtml(FoodBridge.t('col_food'))}">
                  <strong>${FoodBridge.escapeHtml(d.food_name)}</strong><br/>
                  <span style="font-size:0.8rem;color:var(--ink-subtle);">${FoodBridge.escapeHtml(FoodBridge.translateCategory(d.category))}</span>
                </td>
                <td data-label="${FoodBridge.escapeHtml(qtyLabel)}">${formatDonationQuantityCell(d, isHistory)}</td>
                <td data-label="${FoodBridge.escapeHtml(FoodBridge.t('col_location'))}">${FoodBridge.escapeHtml(FoodBridge.formatLocation(d))}</td>
                <td data-label="${FoodBridge.escapeHtml(FoodBridge.t('col_expires'))}">${isHistory ? FoodBridge.escapeHtml(FoodBridge.formatDateTime(d.expires_at)) : FoodBridge.renderCountdownHtml(d.expires_at)}</td>
                <td data-label="${FoodBridge.escapeHtml(FoodBridge.t('col_status'))}">${FoodBridge.renderDonationStatusBadge(d.effective_status || d.status)}</td>
                <td data-label="${FoodBridge.escapeHtml(FoodBridge.t('col_requests'))}">
                  ${d.pending_requests} / ${d.total_requests}
                  ${formatRequestBreakdown(d)}
                </td>
                <td data-label="${FoodBridge.escapeHtml(FoodBridge.t('col_actions'))}">
                  <div class="table-actions">
                    ${renderDonationActionCell(d, showActions)}
                  </div>
                </td>
              </tr>
            `
              )
              .join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  function renderDonations() {
    const activeContainer = document.getElementById('myDonationsContainer');
    const historyContainer = document.getElementById('historyContainer');
    const getEffectiveStatus = (d) => d.effective_status || d.status;
    const activeList = myDonations.filter(
      (d) => !['Completed', 'Expired', 'Cancelled'].includes(getEffectiveStatus(d))
    );
    const historyList = myDonations.filter((d) =>
      ['Completed', 'Expired', 'Cancelled'].includes(getEffectiveStatus(d))
    );

    if (!activeList.length) {
      activeContainer.innerHTML = `
        <div class="empty-state">
          <h3>${FoodBridge.escapeHtml(FoodBridge.t('donor_empty_active_title'))}</h3>
          <p>${FoodBridge.escapeHtml(FoodBridge.t('donor_empty_active_desc'))}</p>
          <button type="button" class="btn btn-primary" onclick="document.querySelector('[data-tab=addDonationTab]').click()" style="margin-top:10px;">${FoodBridge.escapeHtml(FoodBridge.t('donor_tab_add'))}</button>
        </div>
      `;
    } else {
      activeContainer.innerHTML = buildDonationTable(activeList, { showActions: true, isHistory: false });
    }

    if (!historyList.length) {
      historyContainer.innerHTML = `
        <div class="empty-state">
          <h3>${FoodBridge.escapeHtml(FoodBridge.t('donor_empty_hist_title'))}</h3>
          <p>${FoodBridge.escapeHtml(FoodBridge.t('donor_empty_hist_desc'))}</p>
        </div>
      `;
    } else {
      historyContainer.innerHTML = buildDonationTable(historyList, { showActions: false, isHistory: true });
    }

    FoodBridge.startLiveCountdowns();
    attachDonationRowHandlers();
  }

  function attachDonationRowHandlers() {
    document.querySelectorAll('.edit-donation-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const d = myDonations.find((item) => item.id === Number(btn.dataset.id));
        if (!d) return;
        document.getElementById('editFormError').classList.remove('show');
        document.getElementById('edit_id').value = d.id;
        document.getElementById('edit_food_name').value = d.food_name;
        document.getElementById('edit_category').value = d.category;
        document.getElementById('edit_description').value = d.description || '';
        document.getElementById('edit_quantity').value = d.quantity_total;
        document.getElementById('edit_quantity_unit').value = d.quantity_unit;
        document.getElementById('edit_prepared_at').value = FoodBridge.toDateTimeLocalInput(d.prepared_at);
        document.getElementById('edit_expires_at').value = FoodBridge.toDateTimeLocalInput(d.expires_at);
        document.getElementById('edit_pickup_address').value = d.pickup_address;
        document.getElementById('edit_city').value = d.city;
        document.getElementById('edit_village_town').value = d.village_town || '';
        document.getElementById('edit_district').value = d.district;
        document.getElementById('edit_state').value = d.state;
        document.getElementById('edit_pin_code').value = d.pin_code;
        document.getElementById('edit_contact_name').value = d.contact_name;
        document.getElementById('edit_contact_phone').value = d.contact_phone;
        document.getElementById('edit_food_image').value = '';
        document.getElementById('editDonationModal').classList.add('open');
      });
    });

    document.querySelectorAll('.cancel-donation-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const ok = await FoodBridge.confirmDialog({
          title: FoodBridge.t('confirm_cancel_donation_title'),
          message: FoodBridge.t('confirm_cancel_donation_msg'),
          confirmText: FoodBridge.t('confirm_cancel_donation_btn'),
          danger: true
        });
        if (!ok) return;
        try {
          const res = await FoodBridge.apiFetch(`/api/donations/${btn.dataset.id}/cancel`, {
            method: 'PATCH'
          });
          FoodBridge.showToast(res.message, 'success');
          await loadAllDonorData();
        } catch (err) {
          FoodBridge.showToast(err.message, 'error');
        }
      });
    });

    document.querySelectorAll('.delete-donation-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const ok = await FoodBridge.confirmDialog({
          title: FoodBridge.t('confirm_delete_donation_title'),
          message: FoodBridge.t('confirm_delete_donation_msg'),
          confirmText: FoodBridge.t('btn_delete'),
          danger: true
        });
        if (!ok) return;
        try {
          const res = await FoodBridge.apiFetch(`/api/donations/${btn.dataset.id}`, {
            method: 'DELETE'
          });
          FoodBridge.showToast(res.message, 'success');
          await loadAllDonorData();
        } catch (err) {
          FoodBridge.showToast(err.message, 'error');
        }
      });
    });
  }

  function renderDonorRequestSubtabs() {
    const bar = document.getElementById('donorReqSubtabs');
    const tabs = [
      { key: 'NEW', label: FoodBridge.t('req_sec_new'), count: requestStats.newRequests },
      { key: 'ACCEPTED', label: FoodBridge.t('req_sec_accepted'), count: requestStats.acceptedRequests },
      { key: 'READY', label: FoodBridge.t('req_sec_ready'), count: requestStats.readyForPickup },
      { key: 'COMPLETED', label: FoodBridge.t('req_sec_completed'), count: requestStats.completedRequests },
      { key: 'CLOSED', label: FoodBridge.t('req_sec_closed'), count: requestStats.rejectedOrCancelled }
    ];

    bar.innerHTML = tabs
      .map(
        (tab) => `
        <button type="button" class="subtab-btn ${activeRequestSubtab === tab.key ? 'active' : ''}" data-subtab="${tab.key}">
          <span>${FoodBridge.escapeHtml(tab.label)}</span>
          <span class="subtab-count">${tab.count}</span>
        </button>
      `
      )
      .join('');

    bar.querySelectorAll('.subtab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeRequestSubtab = btn.dataset.subtab;
        renderIncomingRequests();
      });
    });
  }

  function getFilteredDonorRequests() {
    switch (activeRequestSubtab) {
      case 'NEW':
        return incomingRequests.filter((r) => r.status === 'REQUESTED');
      case 'ACCEPTED':
        return incomingRequests.filter((r) => r.status === 'ACCEPTED');
      case 'READY':
        return incomingRequests.filter((r) => r.status === 'READY_FOR_PICKUP');
      case 'COMPLETED':
        return incomingRequests.filter((r) => r.status === 'COMPLETED');
      case 'CLOSED':
        return incomingRequests.filter((r) => ['REJECTED', 'CANCELLED'].includes(r.status));
      default:
        return incomingRequests;
    }
  }

  function renderIncomingRequests() {
    renderDonorRequestSubtabs();
    const container = document.getElementById('incomingRequestsContainer');
    const filtered = getFilteredDonorRequests();

    if (!filtered.length) {
      container.innerHTML = `
        <div class="empty-state">
          <h3>${FoodBridge.escapeHtml(FoodBridge.t('donor_empty_req_title'))}</h3>
          <p>${FoodBridge.escapeHtml(FoodBridge.t('donor_empty_req_desc'))}</p>
        </div>
      `;
      return;
    }

    container.innerHTML = `
      <div class="table-responsive">
        <table class="dash-table-cards">
          <thead>
            <tr>
              <th>${FoodBridge.escapeHtml(FoodBridge.t('col_food_item'))}</th>
              <th>${FoodBridge.escapeHtml(FoodBridge.t('col_ngo_name'))}</th>
              <th>${FoodBridge.escapeHtml(FoodBridge.t('col_req_qty'))}</th>
              <th>${FoodBridge.escapeHtml(FoodBridge.t('col_req_date'))}</th>
              <th>${FoodBridge.escapeHtml(FoodBridge.t('col_status'))}</th>
              <th>${FoodBridge.escapeHtml(FoodBridge.t('col_latest_update'))}</th>
              <th>${FoodBridge.escapeHtml(FoodBridge.t('col_actions'))}</th>
            </tr>
          </thead>
          <tbody>
            ${filtered
              .map((r) => {
                const unit = FoodBridge.translateUnit(r.quantity_unit);
                const latestTs = FoodBridge.formatDateTime(r.latest_update_at || r.updated_at || r.created_at);
                const actions = [];

                if (r.status === 'REQUESTED') {
                  actions.push(`<button type="button" class="btn btn-primary btn-sm accept-req-btn" data-id="${r.id}">${FoodBridge.escapeHtml(FoodBridge.t('btn_accept'))}</button>`);
                  actions.push(`<button type="button" class="btn btn-danger btn-sm reject-req-btn" data-id="${r.id}">${FoodBridge.escapeHtml(FoodBridge.t('btn_reject'))}</button>`);
                } else if (r.status === 'ACCEPTED') {
                  actions.push(`<button type="button" class="btn btn-primary btn-sm ready-req-btn" data-id="${r.id}">${FoodBridge.escapeHtml(FoodBridge.t('btn_mark_ready'))}</button>`);
                  actions.push(`<button type="button" class="btn btn-outline btn-sm edit-instr-btn" data-id="${r.id}">${FoodBridge.escapeHtml(FoodBridge.t('btn_edit_pickup'))}</button>`);
                  actions.push(`<button type="button" class="btn btn-ghost btn-sm cancel-req-btn" data-id="${r.id}">${FoodBridge.escapeHtml(FoodBridge.t('btn_cancel_req'))}</button>`);
                } else if (r.status === 'READY_FOR_PICKUP') {
                  actions.push(`<button type="button" class="btn btn-outline btn-sm edit-instr-btn" data-id="${r.id}">${FoodBridge.escapeHtml(FoodBridge.t('btn_edit_pickup'))}</button>`);
                }

                actions.push(`<button type="button" class="btn btn-outline btn-sm view-req-details-btn" data-id="${r.id}">${FoodBridge.escapeHtml(FoodBridge.t('btn_view_details'))}${r.message_count > 0 ? ` (${r.message_count})` : ''}</button>`);

                return `
                  <tr>
                    <td data-label="${FoodBridge.escapeHtml(FoodBridge.t('col_food_item'))}">
                      <strong>${FoodBridge.escapeHtml(r.food_name)}</strong><br/>
                      <span style="font-size:0.78rem;color:var(--ink-subtle);">${FoodBridge.escapeHtml(r.quantity_available)} ${FoodBridge.escapeHtml(unit)} ${FoodBridge.escapeHtml(FoodBridge.t('ngo_left'))}</span>
                    </td>
                    <td data-label="${FoodBridge.escapeHtml(FoodBridge.t('col_ngo_name'))}">
                      <strong>${FoodBridge.escapeHtml(r.ngo_name)}</strong><br/>
                      <span style="font-size:0.8rem;color:var(--ink-muted);">${FoodBridge.escapeHtml(r.ngo_contact_name)} &middot; ${FoodBridge.escapeHtml(r.ngo_phone)}</span>
                    </td>
                    <td data-label="${FoodBridge.escapeHtml(FoodBridge.t('col_req_qty'))}">
                      <strong>${FoodBridge.escapeHtml(r.requested_quantity)} ${FoodBridge.escapeHtml(unit)}</strong>
                      ${r.beneficiaries_count ? `<div style="font-size:0.78rem;color:var(--ink-subtle);">${FoodBridge.escapeHtml(r.beneficiaries_count)} ${FoodBridge.escapeHtml(FoodBridge.t('sec_beneficiaries'))}</div>` : ''}
                    </td>
                    <td data-label="${FoodBridge.escapeHtml(FoodBridge.t('col_req_date'))}" style="font-size:0.84rem;">
                      ${FoodBridge.escapeHtml(FoodBridge.formatDateTime(r.created_at))}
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

    container.querySelectorAll('.accept-req-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.getElementById('accept_request_id').value = btn.dataset.id;
        document.getElementById('accept_note').value = '';
        document.getElementById('accept_instructions').value = '';
        document.getElementById('scheduled_pickup_time').value = '';
        document.getElementById('acceptModal').classList.add('open');
      });
    });

    container.querySelectorAll('.reject-req-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.getElementById('reject_request_id').value = btn.dataset.id;
        document.getElementById('reject_reason').value = '';
        document.getElementById('rejectModal').classList.add('open');
      });
    });

    container.querySelectorAll('.ready-req-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const reqObj = incomingRequests.find((r) => r.id === Number(btn.dataset.id));
        document.getElementById('ready_request_id').value = btn.dataset.id;
        document.getElementById('readyModalDesc').textContent = FoodBridge.t('ready_modal_desc', {
          ngo: reqObj ? reqObj.ngo_name : 'NGO'
        });
        document.getElementById('ready_instructions').value = reqObj?.pickup_instructions || '';
        document.getElementById('readyModal').classList.add('open');
      });
    });

    container.querySelectorAll('.edit-instr-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const reqObj = incomingRequests.find((r) => r.id === Number(btn.dataset.id));
        document.getElementById('instr_request_id').value = btn.dataset.id;
        document.getElementById('instr_text').value = reqObj?.pickup_instructions || '';
        document.getElementById('instr_pickup_time').value = reqObj?.scheduled_pickup_time
          ? FoodBridge.toDateTimeLocalInput(reqObj.scheduled_pickup_time)
          : '';
        document.getElementById('instructionsModal').classList.add('open');
      });
    });

    container.querySelectorAll('.cancel-req-btn').forEach((btn) => {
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
          await loadAllDonorData();
        } catch (err) {
          FoodBridge.showToast(err.message, 'error');
        }
      });
    });

    container.querySelectorAll('.view-req-details-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        FoodBridge.openRequestDetailsModal(Number(btn.dataset.id), 'donor', {
          onUpdated: loadAllDonorData
        });
      });
    });
  }

  async function loadAllDonorData() {
    try {
      const [donRes, reqRes] = await Promise.all([
        FoodBridge.apiFetch('/api/donations/my'),
        FoodBridge.apiFetch('/api/requests/donor')
      ]);
      myDonations = donRes.data.donations;
      const stats = donRes.data.stats;
      incomingRequests = reqRes.data.requests;
      requestStats = reqRes.data.stats;

      document.getElementById('statTotal').textContent = stats.total;
      document.getElementById('statAvailable').textContent = stats.available;
      document.getElementById('statRequested').textContent = stats.requested;
      document.getElementById('statAccepted').textContent = stats.accepted;
      document.getElementById('statCompleted').textContent = stats.completed;
      document.getElementById('statExpired').textContent = stats.expired;

      renderDonations();
      renderIncomingRequests();
    } catch (err) {
      FoodBridge.showToast(err.message, 'error');
    }
  }

  // Create donation form submit
  const createForm = document.getElementById('createDonationForm');
  const createBtn = document.getElementById('createDonationBtn');
  const createErr = document.getElementById('donationFormError');

  createForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    createErr.classList.remove('show');
    FoodBridge.setButtonLoading(createBtn, true, FoodBridge.t('btn_publishing'));

    try {
      const formData = new FormData(createForm);
      const res = await FoodBridge.apiFetch('/api/donations', {
        method: 'POST',
        body: formData
      });
      FoodBridge.showToast(res.message, 'success');
      createForm.reset();
      document.getElementById('createImagePreview').style.display = 'none';
      prefillLocationFields(currentUser);
      await loadAllDonorData();
      switchTab('donationsTab');
    } catch (err) {
      createErr.textContent = err.message;
      createErr.classList.add('show');
    } finally {
      FoodBridge.setButtonLoading(createBtn, false);
    }
  });

  // Edit donation modal handlers
  const editModal = document.getElementById('editDonationModal');
  document.getElementById('closeEditModal').addEventListener('click', () => editModal.classList.remove('open'));
  document.getElementById('cancelEditBtn').addEventListener('click', () => editModal.classList.remove('open'));

  const editForm = document.getElementById('editDonationForm');
  const saveEditBtn = document.getElementById('saveEditBtn');
  const editErr = document.getElementById('editFormError');

  editForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    editErr.classList.remove('show');
    FoodBridge.setButtonLoading(saveEditBtn, true);

    try {
      const id = document.getElementById('edit_id').value;
      const formData = new FormData(editForm);
      const res = await FoodBridge.apiFetch(`/api/donations/${id}`, {
        method: 'PUT',
        body: formData
      });
      FoodBridge.showToast(res.message, 'success');
      editModal.classList.remove('open');
      await loadAllDonorData();
    } catch (err) {
      editErr.textContent = err.message;
      editErr.classList.add('show');
    } finally {
      FoodBridge.setButtonLoading(saveEditBtn, false);
    }
  });

  // Accept request modal
  const acceptModal = document.getElementById('acceptModal');
  document.getElementById('closeAcceptModal').addEventListener('click', () => acceptModal.classList.remove('open'));
  document.getElementById('cancelAcceptBtn').addEventListener('click', () => acceptModal.classList.remove('open'));

  document.getElementById('acceptRequestForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const confirmBtn = document.getElementById('confirmAcceptBtn');
    FoodBridge.setButtonLoading(confirmBtn, true);
    try {
      const id = document.getElementById('accept_request_id').value;
      const res = await FoodBridge.apiFetch(`/api/requests/${id}/accept`, {
        method: 'PATCH',
        body: JSON.stringify({
          donor_response_note: document.getElementById('accept_note').value.trim(),
          pickup_instructions: document.getElementById('accept_instructions').value.trim(),
          scheduled_pickup_time: document.getElementById('scheduled_pickup_time').value || null
        })
      });
      FoodBridge.showToast(res.message, 'success');
      acceptModal.classList.remove('open');
      activeRequestSubtab = 'ACCEPTED';
      await loadAllDonorData();
    } catch (err) {
      FoodBridge.showToast(err.message, 'error');
    } finally {
      FoodBridge.setButtonLoading(confirmBtn, false);
    }
  });

  // Reject request modal
  const rejectModal = document.getElementById('rejectModal');
  document.getElementById('closeRejectModal').addEventListener('click', () => rejectModal.classList.remove('open'));
  document.getElementById('cancelRejectBtn').addEventListener('click', () => rejectModal.classList.remove('open'));

  document.getElementById('rejectRequestForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = document.getElementById('confirmRejectBtn');
    FoodBridge.setButtonLoading(btn, true);
    try {
      const id = document.getElementById('reject_request_id').value;
      const res = await FoodBridge.apiFetch(`/api/requests/${id}/reject`, {
        method: 'PATCH',
        body: JSON.stringify({
          donor_response_note: document.getElementById('reject_reason').value.trim()
        })
      });
      FoodBridge.showToast(res.message, 'success');
      rejectModal.classList.remove('open');
      await loadAllDonorData();
    } catch (err) {
      FoodBridge.showToast(err.message, 'error');
    } finally {
      FoodBridge.setButtonLoading(btn, false);
    }
  });

  // Ready for pickup modal
  const readyModal = document.getElementById('readyModal');
  document.getElementById('closeReadyModal').addEventListener('click', () => readyModal.classList.remove('open'));
  document.getElementById('cancelReadyBtn').addEventListener('click', () => readyModal.classList.remove('open'));

  document.getElementById('readyForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = document.getElementById('confirmReadyBtn');
    FoodBridge.setButtonLoading(btn, true);
    try {
      const id = document.getElementById('ready_request_id').value;
      const res = await FoodBridge.apiFetch(`/api/requests/${id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({
          status: 'READY_FOR_PICKUP',
          pickup_instructions: document.getElementById('ready_instructions').value.trim()
        })
      });
      FoodBridge.showToast(res.message, 'success');
      readyModal.classList.remove('open');
      activeRequestSubtab = 'READY';
      await loadAllDonorData();
    } catch (err) {
      FoodBridge.showToast(err.message, 'error');
    } finally {
      FoodBridge.setButtonLoading(btn, false);
    }
  });

  // Update pickup instructions modal
  const instrModal = document.getElementById('instructionsModal');
  document.getElementById('closeInstrModal').addEventListener('click', () => instrModal.classList.remove('open'));
  document.getElementById('cancelInstrBtn').addEventListener('click', () => instrModal.classList.remove('open'));

  document.getElementById('instructionsForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = document.getElementById('saveInstrBtn');
    FoodBridge.setButtonLoading(btn, true);
    try {
      const id = document.getElementById('instr_request_id').value;
      const res = await FoodBridge.apiFetch(`/api/requests/${id}/pickup-instructions`, {
        method: 'PATCH',
        body: JSON.stringify({
          pickup_instructions: document.getElementById('instr_text').value.trim(),
          scheduled_pickup_time: document.getElementById('instr_pickup_time').value || null
        })
      });
      FoodBridge.showToast(res.message, 'success');
      instrModal.classList.remove('open');
      await loadAllDonorData();
    } catch (err) {
      FoodBridge.showToast(err.message, 'error');
    } finally {
      FoodBridge.setButtonLoading(btn, false);
    }
  });

  document.getElementById('refreshDonationsBtn').addEventListener('click', loadAllDonorData);
  document.getElementById('refreshRequestsBtn').addEventListener('click', loadAllDonorData);

  await loadAllDonorData();

  const urlParams = new URLSearchParams(window.location.search);
  const targetReqId = Number(urlParams.get('requestId') || 0);
  if (targetReqId > 0) {
    openRequestAndFocus(targetReqId);
  }
});
