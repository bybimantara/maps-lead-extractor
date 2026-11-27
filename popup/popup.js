/**
 * Popup / Side Panel UI Logic
 */

document.addEventListener('DOMContentLoaded', async () => {
  // DOM Elements
  const statusBadge = document.getElementById('statusBadge');
  const leadCountEl = document.getElementById('leadCount');
  const statusTextEl = document.getElementById('statusText');
  const queryBadge = document.getElementById('queryBadge');
  const storageQuotaBadge = document.getElementById('storageQuotaBadge');
  const progressTrack = document.getElementById('progressTrack');
  const progressBar = document.getElementById('progressBar');
  const statInspected = document.getElementById('statInspected');
  const statSaved = document.getElementById('statSaved');
  const statSkipped = document.getElementById('statSkipped');
  const btnReloadTab = document.getElementById('btnReloadTab');
  const inputMaxLeads = document.getElementById('inputMaxLeads');
  const presetChips = Array.from(document.querySelectorAll('.preset-chip'));
  const chkOnlyPhone = document.getElementById('chkOnlyPhone');
  const chkOnlyWebsite = document.getElementById('chkOnlyWebsite');
  const btnStart = document.getElementById('btnStart');
  const btnPause = document.getElementById('btnPause');
  const btnResume = document.getElementById('btnResume');
  const btnStop = document.getElementById('btnStop');
  const btnClear = document.getElementById('btnClear');
  const clearConfirmBar = document.getElementById('clearConfirmBar');
  const btnConfirmClear = document.getElementById('btnConfirmClear');
  const btnCancelClear = document.getElementById('btnCancelClear');
  const btnCopyTSV = document.getElementById('btnCopyTSV');
  const btnExportCSV = document.getElementById('btnExportCSV');
  const btnExportJSON = document.getElementById('btnExportJSON');
  const previewTitle = document.getElementById('previewTitle');
  const searchPreview = document.getElementById('searchPreview');
  const btnToggleExpand = document.getElementById('btnToggleExpand');
  const viewPills = Array.from(document.querySelectorAll('.view-pill'));
  const previewBody = document.getElementById('previewBody');
  const emptyState = document.getElementById('emptyState');

  const SCRAPING_TAB_SESSION_KEY = 'scraping_tab_id';
  let currentLeads = [];
  let activeViewFilter = 'all';
  let isTableExpanded = false;
  let telemetry = {
    inspectedCount: 0,
    skippedCount: 0,
    maxLeads: 0,
    searchQuery: ''
  };

  // 1. Muat konfigurasi, data, & status aktif
  await loadScrapeConfig();
  await refreshStoredData();
  await checkActiveTabMapsStatus();
  await updateStorageQuota();

  // 2. Simpan konfigurasi saat user mengubah input/filter
  [inputMaxLeads, chkOnlyPhone, chkOnlyWebsite].forEach(el => {
    el.addEventListener('change', saveScrapeConfig);
  });

  presetChips.forEach(chip => {
    chip.addEventListener('click', () => {
      if (inputMaxLeads.disabled) return;
      const val = parseInt(chip.dataset.preset, 10) || 0;
      inputMaxLeads.value = val > 0 ? String(val) : '';
      saveScrapeConfig();
    });
  });

  viewPills.forEach(pill => {
    pill.addEventListener('click', () => {
      activeViewFilter = pill.dataset.filter || 'all';
      viewPills.forEach(p => p.classList.toggle('active', p === pill));
      updatePreviewTable(currentLeads);
    });
  });

  btnToggleExpand.addEventListener('click', () => {
    isTableExpanded = !isTableExpanded;
    document.body.classList.toggle('table-expanded', isTableExpanded);
    btnToggleExpand.textContent = isTableExpanded ? '⤡' : '⤢';
    btnToggleExpand.title = isTableExpanded ? 'Ciutkan tabel' : 'Perluas tabel';
    updatePreviewTable(currentLeads);
  });

  searchPreview.addEventListener('input', () => {
    updatePreviewTable(currentLeads);
  });

  btnReloadTab.addEventListener('click', async () => {
    const tab = await getActiveTab();
    if (!tab || !tab.id || !isSupportedMapsUrl(tab.url)) {
      setUIState('ERROR', 'Buka tab Google Maps (google.com/maps) terlebih dahulu!');
      return;
    }

    btnReloadTab.disabled = true;
    statusTextEl.innerText = 'Memuat ulang tab Google Maps...';
    try {
      await chrome.tabs.reload(tab.id);
      btnReloadTab.style.display = 'none';
      setUIState('IDLE', 'Tab dimuat ulang. Tunggu peta siap lalu klik Start.');
    } catch (err) {
      setUIState('ERROR', 'Gagal memuat ulang tab Google Maps.');
    } finally {
      btnReloadTab.disabled = false;
    }
  });

  // 3. Event Listeners Kontrol
  btnStart.addEventListener('click', async () => {
    hideClearConfirm();
    const tab = await getActiveTab();
    if (!tab || !tab.id) return;

    if (!isSupportedMapsUrl(tab.url)) {
      setUIState('ERROR', 'Buka tab Google Maps (google.com/maps) terlebih dahulu!');
      return;
    }

    const payload = getScrapeConfig();
    await saveScrapeConfig();

    try {
      const response = await chrome.tabs.sendMessage(tab.id, { action: 'START_SCRAPING', payload });
      btnReloadTab.style.display = 'none';

      if (response && response.status === 'error') {
        setUIState('ERROR', response.message || 'Gagal memulai scraping.');
        return;
      }
      if (response && response.status === 'finished') {
        setUIState('FINISHED', response.message || 'Target maksimal sudah tercapai.');
        return;
      }

      await setScrapingTabId(tab.id);
      setUIState('SCRAPING', 'Memulai pencarian...');
    } catch (err) {
      console.warn('Gagal mengirim start ke content script:', err);
      btnReloadTab.style.display = 'inline-flex';
      setUIState('ERROR', 'Koneksi ke tab Maps belum aktif. Klik "Muat Ulang Tab Google Maps" lalu coba Start.');
    }
  });

  btnPause.addEventListener('click', async () => {
    const tab = await getTargetMapsTab();
    if (!tab || !tab.id) {
      setUIState('ERROR', 'Tab Google Maps target tidak ditemukan.');
      return;
    }
    try {
      await chrome.tabs.sendMessage(tab.id, { action: 'PAUSE_SCRAPING' });
      setUIState('PAUSED', 'Scraping dijeda.');
    } catch (err) {
      await clearScrapingTabId();
      setUIState('ERROR', 'Tab Google Maps tidak merespons. Coba muat ulang tab.');
    }
  });

  btnResume.addEventListener('click', async () => {
    const tab = await getTargetMapsTab();
    if (!tab || !tab.id) {
      setUIState('ERROR', 'Tab Google Maps target tidak ditemukan.');
      return;
    }
    try {
      const response = await chrome.tabs.sendMessage(tab.id, { action: 'RESUME_SCRAPING' });
      if (response && response.status === 'ignored') {
        await clearScrapingTabId();
        setUIState('IDLE', 'Sesi sebelumnya sudah berakhir. Klik Start untuk mulai lagi.');
        return;
      }
      setUIState('SCRAPING', 'Melanjutkan scraping...');
    } catch (err) {
      await clearScrapingTabId();
      setUIState('ERROR', 'Tab Google Maps tidak merespons. Coba muat ulang tab.');
    }
  });

  btnStop.addEventListener('click', async () => {
    const tab = await getTargetMapsTab();
    if (tab && tab.id) {
      try {
        await chrome.tabs.sendMessage(tab.id, { action: 'STOP_SCRAPING' });
      } catch (err) {
        // Tab mungkin sudah ditutup atau direload
      }
    }
    await clearScrapingTabId();
    await refreshStoredData();
    setUIState('IDLE', 'Scraping dihentikan.');
  });

  btnClear.addEventListener('click', () => {
    if (btnClear.disabled) return;
    const isVisible = clearConfirmBar.style.display === 'flex';
    clearConfirmBar.style.display = isVisible ? 'none' : 'flex';
  });

  btnCancelClear.addEventListener('click', () => {
    hideClearConfirm();
  });

  btnConfirmClear.addEventListener('click', async () => {
    hideClearConfirm();
    await chrome.storage.local.remove('maps_leads_data');
    await clearScrapingTabId();
    currentLeads = [];
    searchPreview.value = '';
    telemetry.inspectedCount = 0;
    telemetry.skippedCount = 0;
    updateTelemetryUI(0);
    updatePreviewTable([]);
    leadCountEl.innerText = '0';
    btnCopyTSV.disabled = true;
    btnExportCSV.disabled = true;
    btnExportJSON.disabled = true;
    await updateStorageQuota();

    const tab = await getTargetMapsTab();
    if (tab && tab.id && isSupportedMapsUrl(tab.url)) {
      try {
        await chrome.tabs.sendMessage(tab.id, { action: 'CLEAR_DATA' });
      } catch (e) {
        // Abaikan jika content script belum aktif di tab
      }
    }

    setUIState('IDLE', 'Data berhasil dikosongkan.');
  });

  btnCopyTSV.addEventListener('click', async () => {
    if (!window.Exporter) return;
    const targetLeads = getExportTargetLeads();
    const res = await window.Exporter.copyTSV(targetLeads);
    if (res && res.ok) {
      statusTextEl.textContent = `✓ ${res.count} leads disalin ke clipboard (siap paste di Google Sheets)!`;
    } else if (res && res.error) {
      setUIState('ERROR', res.error);
    }
  });

  btnExportCSV.addEventListener('click', () => {
    if (!window.Exporter) return;
    const res = window.Exporter.downloadCSV(getExportTargetLeads());
    if (res && !res.ok && res.error) {
      setUIState('ERROR', res.error);
    }
  });

  btnExportJSON.addEventListener('click', () => {
    if (!window.Exporter) return;
    const res = window.Exporter.downloadJSON(getExportTargetLeads());
    if (res && !res.ok && res.error) {
      setUIState('ERROR', res.error);
    }
  });

  // 4. Listener pesan dari content script & lifecycle tab
  if (chrome.tabs && chrome.tabs.onUpdated) {
    chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
      if (changeInfo.status === 'complete' && tab && tab.active && isSupportedMapsUrl(tab.url)) {
        checkActiveTabMapsStatus();
      }
    });
  }
  if (chrome.tabs && chrome.tabs.onActivated) {
    chrome.tabs.onActivated.addListener(() => {
      checkActiveTabMapsStatus();
    });
  }

  chrome.runtime.onMessage.addListener((message) => {
    if (!message || !message.action) return;

    if (message.action === 'STATUS_UPDATE') {
      const payload = message.payload || {};
      const nextState = (payload.state || 'IDLE').toUpperCase();
      if (typeof payload.inspectedCount === 'number') telemetry.inspectedCount = payload.inspectedCount;
      if (typeof payload.skippedCount === 'number') telemetry.skippedCount = payload.skippedCount;
      if (typeof payload.maxLeads === 'number') telemetry.maxLeads = payload.maxLeads;
      if (typeof payload.searchQuery === 'string' && payload.searchQuery) telemetry.searchQuery = payload.searchQuery;

      setUIState(nextState, payload.statusText);
      const count = typeof payload.totalCount === 'number' ? payload.totalCount : currentLeads.length;
      leadCountEl.innerText = count;
      updateTelemetryUI(count);
      if (nextState === 'FINISHED' || nextState === 'IDLE' || nextState === 'ERROR') {
        clearScrapingTabId();
        refreshStoredData();
      }
    } else if (message.action === 'NEW_LEAD_EXTRACTED') {
      const lead = message.payload;
      if (!lead || !lead.id) return;

      const existingIdx = currentLeads.findIndex(item => item.id === lead.id);
      if (existingIdx >= 0) {
        currentLeads[existingIdx] = lead;
      } else {
        currentLeads.push(lead);
      }
      leadCountEl.innerText = currentLeads.length;
      btnCopyTSV.disabled = currentLeads.length === 0;
      btnExportCSV.disabled = currentLeads.length === 0;
      btnExportJSON.disabled = currentLeads.length === 0;
      updateTelemetryUI(currentLeads.length);
      updatePreviewTable(currentLeads);
      updateStorageQuota();
    }
  });

  // Helper functions
  function hideClearConfirm() {
    clearConfirmBar.style.display = 'none';
  }

  function isSupportedMapsUrl(url) {
    if (!url) return false;
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
      const host = parsed.hostname.toLowerCase();
      if (host === 'maps.google.com') return true;
      return (host === 'www.google.com' || host === 'google.com') && parsed.pathname.startsWith('/maps');
    } catch {
      return false;
    }
  }

  function getScrapeConfig() {
    const rawLimit = parseInt(inputMaxLeads.value, 10);
    return {
      maxLeads: Number.isFinite(rawLimit) && rawLimit > 0 ? rawLimit : 0,
      onlyWithPhone: chkOnlyPhone.checked,
      onlyWithWebsite: chkOnlyWebsite.checked
    };
  }

  async function loadScrapeConfig() {
    try {
      const res = await chrome.storage.local.get('scrape_config');
      const cfg = res.scrape_config;
      if (cfg) {
        inputMaxLeads.value = cfg.maxLeads > 0 ? String(cfg.maxLeads) : '';
        chkOnlyPhone.checked = Boolean(cfg.onlyWithPhone);
        chkOnlyWebsite.checked = Boolean(cfg.onlyWithWebsite);
      }
    } catch (e) {
      console.warn('Gagal memuat konfigurasi scraping:', e);
    }
  }

  async function saveScrapeConfig() {
    try {
      await chrome.storage.local.set({ scrape_config: getScrapeConfig() });
    } catch (e) {
      console.warn('Gagal menyimpan konfigurasi scraping:', e);
    }
  }

  async function refreshStoredData() {
    try {
      const res = await chrome.storage.local.get('maps_leads_data');
      currentLeads = Array.isArray(res.maps_leads_data) ? res.maps_leads_data : [];
      leadCountEl.innerText = currentLeads.length;
      updateTelemetryUI(currentLeads.length);
      updatePreviewTable(currentLeads);

      const hasData = currentLeads.length > 0;
      btnCopyTSV.disabled = !hasData;
      btnExportCSV.disabled = !hasData;
      btnExportJSON.disabled = !hasData;
      await updateStorageQuota();
    } catch (e) {
      console.warn('Gagal membaca storage:', e);
    }
  }

  function updateTelemetryUI(savedCount) {
    const inspected = Math.max(telemetry.inspectedCount, savedCount);
    statInspected.textContent = `Diperiksa: ${inspected}`;
    statSaved.textContent = `Tersimpan: ${savedCount}`;
    statSkipped.textContent = `Dilewati: ${telemetry.skippedCount}`;

    if (telemetry.searchQuery) {
      queryBadge.textContent = `📍 ${telemetry.searchQuery}`;
      queryBadge.title = telemetry.searchQuery;
    }

    if (telemetry.maxLeads > 0) {
      const pct = Math.min(100, Math.round((savedCount / telemetry.maxLeads) * 100));
      progressTrack.style.display = 'block';
      progressBar.style.width = `${pct}%`;
    } else {
      progressTrack.style.display = 'none';
      progressBar.style.width = '0%';
    }
  }

  async function updateStorageQuota() {
    if (!chrome.storage || !chrome.storage.local || !chrome.storage.local.getBytesInUse) return;
    try {
      const bytes = await chrome.storage.local.getBytesInUse('maps_leads_data');
      const kb = (bytes / 1024).toFixed(1);
      storageQuotaBadge.textContent = `${kb} KB / 10 MB`;
    } catch (e) {}
  }

  function getFilteredLeads(leads) {
    const query = searchPreview.value.trim().toLowerCase();
    return (leads || []).filter(item => {
      if (activeViewFilter === 'wa' && !item.whatsappUrl && item.phoneType !== 'Mobile') {
        return false;
      }
      if (activeViewFilter === 'no_website' && item.website && item.websiteStatus === 'Real Website') {
        return false;
      }
      if (activeViewFilter === 'high_rating' && !(typeof item.rating === 'number' && item.rating >= 4.5)) {
        return false;
      }
      if (!query) return true;
      return (
        (item.title || '').toLowerCase().includes(query) ||
        (item.category || '').toLowerCase().includes(query) ||
        (item.phone || '').toLowerCase().includes(query) ||
        (item.address || '').toLowerCase().includes(query) ||
        (item.searchQuery || '').toLowerCase().includes(query)
      );
    });
  }

  function getExportTargetLeads() {
    const hasFilter = activeViewFilter !== 'all' || searchPreview.value.trim().length > 0;
    return hasFilter ? getFilteredLeads(currentLeads) : currentLeads;
  }

  async function deleteLeadById(leadId) {
    currentLeads = currentLeads.filter(item => item.id !== leadId);
    await chrome.storage.local.set({ maps_leads_data: currentLeads });
    leadCountEl.innerText = currentLeads.length;
    const hasData = currentLeads.length > 0;
    btnCopyTSV.disabled = !hasData;
    btnExportCSV.disabled = !hasData;
    btnExportJSON.disabled = !hasData;
    updateTelemetryUI(currentLeads.length);
    updatePreviewTable(currentLeads);
    await updateStorageQuota();
  }

  function updatePreviewTable(leads) {
    previewBody.textContent = '';
    const query = searchPreview.value.trim().toLowerCase();

    if (!leads || leads.length === 0) {
      previewTitle.innerText = 'Pratinjau Data';
      emptyState.innerText = 'Belum ada data. Buka Google Maps, cari tempat, lalu klik Start.';
      emptyState.style.display = 'block';
      return;
    }

    const filtered = getFilteredLeads(leads);

    if (filtered.length === 0) {
      previewTitle.innerText = 'Hasil Filter (0)';
      emptyState.innerText = query
        ? `Tidak ada data yang cocok dengan "${searchPreview.value.trim()}".`
        : 'Tidak ada data yang cocok dengan filter ini.';
      emptyState.style.display = 'block';
      return;
    }

    emptyState.style.display = 'none';
    const rowsToRender = isTableExpanded ? filtered.slice().reverse() : filtered.slice(-25).reverse();
    previewTitle.innerText = (query || activeViewFilter !== 'all')
      ? `Hasil Filter (${filtered.length})`
      : (isTableExpanded ? `Semua Data (${filtered.length})` : `Pratinjau (${Math.min(filtered.length, 25)} Terbaru)`);

    const fragment = document.createDocumentFragment();
    rowsToRender.forEach(item => {
      const tr = document.createElement('tr');

      // Kolom 1: Prospek Bisnis (2 baris)
      const tdInfo = document.createElement('td');
      const divTitle = document.createElement('div');
      divTitle.className = 'lead-cell-title';
      divTitle.textContent = item.title || '-';
      if (item.title) divTitle.title = item.title;

      const divSub = document.createElement('div');
      divSub.className = 'lead-cell-sub';
      const ratingPart = item.rating !== null && item.rating !== undefined && item.rating !== '' ? `⭐ ${item.rating}` : '⭐ -';
      const catPart = item.category || 'Bisnis';
      divSub.textContent = `${catPart} · ${ratingPart}`;
      if (item.address) divSub.title = item.address;
      tdInfo.append(divTitle, divSub);

      // Kolom 2: Kontak & Skor
      const tdContact = document.createElement('td');
      const divPhone = document.createElement('div');
      divPhone.className = item.phone ? 'lead-phone-text' : 'lead-phone-text empty';
      divPhone.textContent = item.phone || 'Tanpa telepon';
      if (item.phone) divPhone.title = item.phone;

      const divBadges = document.createElement('div');
      divBadges.className = 'lead-badges';
      const scoreSpan = document.createElement('span');
      scoreSpan.className = 'score-pill';
      scoreSpan.textContent = `Skor ${typeof item.leadScore === 'number' ? item.leadScore : '-'}`;
      divBadges.appendChild(scoreSpan);

      if (item.whatsappUrl) {
        const waSpan = document.createElement('span');
        waSpan.className = 'tag-pill wa';
        waSpan.textContent = 'WA';
        divBadges.appendChild(waSpan);
      } else if (!item.website || item.websiteStatus === 'No Website') {
        const noWebSpan = document.createElement('span');
        noWebSpan.className = 'tag-pill noweb';
        noWebSpan.textContent = 'No Web';
        divBadges.appendChild(noWebSpan);
      }
      tdContact.append(divPhone, divBadges);

      // Kolom 3: Aksi Cepat
      const tdActions = document.createElement('td');
      const actionWrap = document.createElement('div');
      actionWrap.className = 'row-actions';

      const btnCopy = document.createElement('button');
      btnCopy.type = 'button';
      btnCopy.className = 'btn-row-action';
      btnCopy.textContent = '📋';
      btnCopy.title = item.phone ? `Salin ${item.phone}` : 'Tidak ada nomor';
      btnCopy.disabled = !item.phone;
      btnCopy.addEventListener('click', async () => {
        if (!item.phone || !navigator.clipboard) return;
        await navigator.clipboard.writeText(item.phone);
        btnCopy.textContent = '✓';
        setTimeout(() => { btnCopy.textContent = '📋'; }, 1200);
      });
      actionWrap.appendChild(btnCopy);

      if (item.whatsappUrl) {
        const btnWa = document.createElement('button');
        btnWa.type = 'button';
        btnWa.className = 'btn-row-action';
        btnWa.textContent = '💬';
        btnWa.title = `Buka WhatsApp (${item.whatsappUrl})`;
        btnWa.addEventListener('click', () => {
          chrome.tabs.create({ url: item.whatsappUrl, active: false });
        });
        actionWrap.appendChild(btnWa);
      }

      if (item.mapsUrl) {
        const btnMaps = document.createElement('button');
        btnMaps.type = 'button';
        btnMaps.className = 'btn-row-action';
        btnMaps.textContent = '↗';
        btnMaps.title = 'Buka di Google Maps';
        btnMaps.addEventListener('click', () => {
          chrome.tabs.create({ url: item.mapsUrl, active: false });
        });
        actionWrap.appendChild(btnMaps);
      }

      const btnDel = document.createElement('button');
      btnDel.type = 'button';
      btnDel.className = 'btn-row-action danger';
      btnDel.textContent = '✕';
      btnDel.title = 'Hapus baris ini';
      btnDel.addEventListener('click', () => {
        deleteLeadById(item.id);
      });
      actionWrap.appendChild(btnDel);

      tdActions.appendChild(actionWrap);
      tr.append(tdInfo, tdContact, tdActions);
      fragment.appendChild(tr);
    });
    previewBody.appendChild(fragment);
  }

  function setUIState(state, text) {
    const normalized = (state || 'IDLE').toUpperCase();
    statusBadge.className = `badge ${normalized.toLowerCase()}`;
    statusBadge.innerText = normalized;
    if (text) statusTextEl.innerText = text;

    const isLocked = normalized === 'SCRAPING' || normalized === 'PAUSED';
    inputMaxLeads.disabled = isLocked;
    chkOnlyPhone.disabled = isLocked;
    chkOnlyWebsite.disabled = isLocked;
    btnClear.disabled = isLocked;
    if (isLocked) hideClearConfirm();

    if (normalized === 'SCRAPING') {
      btnStart.style.display = 'none';
      btnPause.style.display = 'inline-flex';
      btnResume.style.display = 'none';
      btnStop.disabled = false;
    } else if (normalized === 'PAUSED') {
      btnStart.style.display = 'none';
      btnPause.style.display = 'none';
      btnResume.style.display = 'inline-flex';
      btnStop.disabled = false;
    } else {
      // IDLE / FINISHED / ERROR
      btnStart.style.display = 'inline-flex';
      btnPause.style.display = 'none';
      btnResume.style.display = 'none';
      btnStop.disabled = true;
    }
  }

  async function checkActiveTabMapsStatus() {
    const tab = await getTargetMapsTab();
    if (!tab || !isSupportedMapsUrl(tab.url)) {
      statusTextEl.innerText = 'Buka Google Maps & cari tempat untuk memulai.';
      return;
    }

    try {
      const res = await chrome.tabs.sendMessage(tab.id, { action: 'CHECK_MAPS_STATUS' });
      btnReloadTab.style.display = 'none';
      if (res) {
        if (typeof res.inspectedCount === 'number') telemetry.inspectedCount = res.inspectedCount;
        if (typeof res.skippedCount === 'number') telemetry.skippedCount = res.skippedCount;
        if (typeof res.maxLeads === 'number') telemetry.maxLeads = res.maxLeads;
        if (res.searchQuery) telemetry.searchQuery = res.searchQuery;
        updateTelemetryUI(currentLeads.length);
      }
      if (res && res.isScraping) {
        await setScrapingTabId(tab.id);
        setUIState(res.isPaused ? 'PAUSED' : 'SCRAPING');
      } else {
        await clearScrapingTabId();
      }
    } catch (e) {
      // Content script belum aktif pada tab Google Maps yang sudah terbuka sebelum ekstensi dimuat
      btnReloadTab.style.display = 'inline-flex';
    }
  }

  async function getActiveTab() {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    return tab;
  }

  async function setScrapingTabId(tabId) {
    if (!chrome.storage.session || !tabId) return;
    try {
      await chrome.storage.session.set({ [SCRAPING_TAB_SESSION_KEY]: tabId });
    } catch (e) {}
  }

  async function clearScrapingTabId() {
    if (!chrome.storage.session) return;
    try {
      await chrome.storage.session.remove(SCRAPING_TAB_SESSION_KEY);
    } catch (e) {}
  }

  async function getTargetMapsTab() {
    if (chrome.storage.session) {
      try {
        const res = await chrome.storage.session.get(SCRAPING_TAB_SESSION_KEY);
        const savedId = res[SCRAPING_TAB_SESSION_KEY];
        if (savedId) {
          const savedTab = await chrome.tabs.get(savedId);
          if (savedTab && isSupportedMapsUrl(savedTab.url)) {
            return savedTab;
          }
          await clearScrapingTabId();
        }
      } catch (e) {
        await clearScrapingTabId();
      }
    }
    return getActiveTab();
  }
});
