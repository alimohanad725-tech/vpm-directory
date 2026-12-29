const SB_CFG_KEY = 'vpm_sb_config_v1';
const SESSION_KEY = 'vpm_sb_session_v1';

let supabaseClient = null;
let currentUser = null;
let allRecords = [];

function todayStr() {
  return new Date().toISOString().split('T')[0];
}

function getActiveConfig() {
  if (typeof SUPABASE_CONFIG !== 'undefined' && SUPABASE_CONFIG.URL && SUPABASE_CONFIG.ANON_KEY) {
    return { url: SUPABASE_CONFIG.URL.trim(), key: SUPABASE_CONFIG.ANON_KEY.trim() };
  }
  const saved = localStorage.getItem(SB_CFG_KEY);
  if (saved) return JSON.parse(saved);
  return null;
}

function initSupabase(cfg) {
  supabaseClient = window.supabase.createClient(cfg.url, cfg.key);
}

document.addEventListener('DOMContentLoaded', () => {
  const cfg = getActiveConfig();
  if (!cfg) {
    document.getElementById('setupScreen').classList.remove('hidden');
  } else {
    initSupabase(cfg);
    checkSession();
  }

  document.getElementById('setupForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const url = document.getElementById('sbUrlInput').value.trim();
    const key = document.getElementById('sbKeyInput').value.trim();
    localStorage.setItem(SB_CFG_KEY, JSON.stringify({ url, key }));
    initSupabase({ url, key });
    document.getElementById('setupScreen').classList.add('hidden');
    document.getElementById('loginScreen').classList.remove('hidden');
  });

  document.getElementById('linkResetConfig').addEventListener('click', (e) => {
    e.preventDefault();
    localStorage.removeItem(SB_CFG_KEY);
    location.reload();
  });

  document.getElementById('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = document.getElementById('btnLoginSubmit');
    btn.disabled = true;
    btn.textContent = 'جاري التحقق...';

    const u = document.getElementById('loginUser').value.trim();
    const p = document.getElementById('loginPass').value.trim();

    try {
      const { data, error } = await supabaseClient
        .from('app_users')
        .select('*')
        .eq('username', u)
        .eq('password', p)
        .maybeSingle();

      if (error) throw error;

      if (data) {
        currentUser = data;
        sessionStorage.setItem(SESSION_KEY, JSON.stringify(data));
        document.getElementById('loginError').classList.add('hidden');
        await showApp();
      } else {
        document.getElementById('loginError').textContent = 'اسم المستخدم أو كلمة المرور غير صحيحة';
        document.getElementById('loginError').classList.remove('hidden');
      }
    } catch (err) {
      document.getElementById('loginError').textContent = 'خطأ في الاتصال بـ Supabase: تأكد من تنفيذ كود SQL وصحة المفاتيح.';
      document.getElementById('loginError').classList.remove('hidden');
    } finally {
      btn.disabled = false;
      btn.textContent = 'تسجيل الدخول';
    }
  });

  document.getElementById('btnLogout').addEventListener('click', () => {
    sessionStorage.removeItem(SESSION_KEY);
    location.reload();
  });

  document.getElementById('btnRefreshCloud').addEventListener('click', fetchRecordsFromCloud);

  document.getElementById('recordForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btnSave = document.getElementById('btnSave');
    btnSave.disabled = true;

    const idVal = document.getElementById('recordId').value;
    const payload = {
      full_name: document.getElementById('fullName').value.trim(),
      job_title: document.getElementById('jobTitle').value.trim(),
      ministry: document.getElementById('ministry').value.trim(),
      phone1: document.getElementById('phone1').value.trim(),
      phone2: document.getElementById('phone2').value.trim(),
      car_number: document.getElementById('carNumber').value.trim()
    };

    try {
      if (idVal) {
        const { error } = await supabaseClient.from('employees').update(payload).eq('id', idVal);
        if (error) throw error;
      } else {
        const { error } = await supabaseClient.from('employees').insert([payload]);
        if (error) throw error;
      }
      resetForm();
      await fetchRecordsFromCloud();
    } catch (err) {
      alert('حدث خطأ أثناء الحفظ في قاعدة البيانات: ' + err.message);
    } finally {
      btnSave.disabled = false;
    }
  });

  document.getElementById('btnClear').addEventListener('click', resetForm);
  document.getElementById('btnCancelEdit').addEventListener('click', resetForm);
  document.getElementById('searchInput').addEventListener('input', renderTable);
  document.getElementById('ministryFilter').addEventListener('change', renderTable);

  document.getElementById('btnOpenReport').addEventListener('click', openReportModal);
  document.getElementById('btnCloseReport').addEventListener('click', () => {
    document.getElementById('reportModal').classList.add('hidden');
  });
  document.getElementById('reportMinistryFilter').addEventListener('change', renderReportTable);
  document.getElementById('reportSearchInput').addEventListener('input', renderReportTable);

  document.getElementById('btnExportExcel').addEventListener('click', exportCSV);
  document.getElementById('btnBackupJson').addEventListener('click', downloadBackup);

  document.getElementById('btnChangePass').addEventListener('click', () => {
    document.getElementById('passModal').classList.remove('hidden');
  });
  document.getElementById('btnCancelPass').addEventListener('click', () => {
    document.getElementById('passModal').classList.add('hidden');
  });
  document.getElementById('btnSavePass').addEventListener('click', async () => {
    const np = document.getElementById('newPasswordInput').value.trim();
    if (!np) return;
    const { error } = await supabaseClient
      .from('app_users')
      .update({ password: np })
      .eq('id', currentUser.id);
    if (!error) {
      alert('تم تحديث كلمة المرور في قاعدة البيانات بنجاح.');
      document.getElementById('newPasswordInput').value = '';
      document.getElementById('passModal').classList.add('hidden');
    } else {
      alert('تعذر تغيير كلمة المرور: ' + error.message);
    }
  });
});

function checkSession() {
  const saved = sessionStorage.getItem(SESSION_KEY);
  if (saved) {
    currentUser = JSON.parse(saved);
    showApp();
  } else {
    document.getElementById('loginScreen').classList.remove('hidden');
  }
}

async function showApp() {
  document.getElementById('loginScreen').classList.add('hidden');
  document.getElementById('appContainer').classList.remove('hidden');
  document.getElementById('userBadge').textContent = `${currentUser.full_name} (${currentUser.role})`;
  await fetchRecordsFromCloud();
  subscribeRealtime();
}

function subscribeRealtime() {
  supabaseClient
    .channel('employees-changes')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'employees' }, () => {
      fetchRecordsFromCloud();
    })
    .subscribe();
}

async function fetchRecordsFromCloud() {
  const loader = document.getElementById('loadingIndicator');
  loader.classList.remove('hidden');
  try {
    const { data, error } = await supabaseClient
      .from('employees')
      .select('*')
      .order('id', { ascending: false });
    if (error) throw error;
    allRecords = data || [];
    updateKPIs();
    populateMinistries();
    renderTable();
  } catch (err) {
    alert('تعذر جلب البيانات من السحابة: ' + err.message);
  } finally {
    loader.classList.add('hidden');
  }
}

function updateKPIs() {
  const ministries = new Set(allRecords.map(r => r.ministry).filter(Boolean));
  const cars = allRecords.filter(r => r.car_number && r.car_number.trim() !== '').length;
  const today = todayStr();
  const todayCount = allRecords.filter(r => (r.created_at || '').startsWith(today)).length;

  document.getElementById('kpiTotal').textContent = allRecords.length.toLocaleString('en-US');
  document.getElementById('kpiMinistries').textContent = ministries.size.toLocaleString('en-US');
  document.getElementById('kpiCars').textContent = cars.toLocaleString('en-US');
  document.getElementById('kpiToday').textContent = '+' + todayCount.toLocaleString('en-US');
}

function populateMinistries() {
  const ministries = [...new Set(allRecords.map(r => r.ministry).filter(Boolean))].sort();
  const datalist = document.getElementById('ministriesDatalist');
  const mainFilter = document.getElementById('ministryFilter');
  const rptFilter = document.getElementById('reportMinistryFilter');

  const prevMain = mainFilter.value;
  datalist.innerHTML = '';
  mainFilter.innerHTML = '<option value="">كل الوزارات والجهات</option>';
  rptFilter.innerHTML = '<option value="">الكل (جميع الوزارات والجهات)</option>';

  ministries.forEach(m => {
    datalist.innerHTML += `<option value="${escapeHtml(m)}">`;
    mainFilter.innerHTML += `<option value="${escapeHtml(m)}">${escapeHtml(m)}</option>`;
    rptFilter.innerHTML += `<option value="${escapeHtml(m)}">${escapeHtml(m)}</option>`;
  });
  mainFilter.value = prevMain;
}

function getFilteredRecords(query, ministry) {
  const q = (query || '').toLowerCase().trim();
  return allRecords.filter(r => {
    const matchMin = !ministry || r.ministry === ministry;
    const matchQ = !q || [r.full_name, r.job_title, r.ministry, r.phone1, r.phone2, r.car_number]
      .some(field => (field || '').toLowerCase().includes(q));
    return matchMin && matchQ;
  });
}

function renderTable() {
  const q = document.getElementById('searchInput').value;
  const min = document.getElementById('ministryFilter').value;
  const list = getFilteredRecords(q, min);
  const tbody = document.getElementById('recordsTbody');
  const isAdmin = currentUser && currentUser.role === 'مدير النظام';

  tbody.innerHTML = '';
  list.forEach((r, idx) => {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${idx + 1}</td>
      <td><strong>${escapeHtml(r.full_name)}</strong></td>
      <td>${escapeHtml(r.job_title)}</td>
      <td>${escapeHtml(r.ministry)}</td>
      <td>${r.phone1 ? `<a class="phone-link" href="tel:${escapeHtml(r.phone1)}">${escapeHtml(r.phone1)}</a>` : '-'}</td>
      <td>${r.phone2 ? `<a class="phone-link" href="tel:${escapeHtml(r.phone2)}">${escapeHtml(r.phone2)}</a>` : '-'}</td>
      <td>${escapeHtml(r.car_number || '-')}</td>
      <td>
        <button class="tbl-btn tbl-edit" onclick="editRecord(${r.id})">تعديل</button>
        ${isAdmin ? `<button class="tbl-btn tbl-del" onclick="deleteRecord(${r.id})">حذف</button>` : ''}
      </td>
    `;
    tbody.appendChild(tr);
  });
  document.getElementById('tableCount').textContent = `عدد السجلات المعروضة: ${list.length}`;
}

function editRecord(id) {
  const r = allRecords.find(x => x.id === id);
  if (!r) return;
  document.getElementById('recordId').value = r.id;
  document.getElementById('fullName').value = r.full_name || '';
  document.getElementById('jobTitle').value = r.job_title || '';
  document.getElementById('ministry').value = r.ministry || '';
  document.getElementById('phone1').value = r.phone1 || '';
  document.getElementById('phone2').value = r.phone2 || '';
  document.getElementById('carNumber').value = r.car_number || '';

  document.getElementById('btnSave').textContent = '💾 حفظ التعديلات';
  document.getElementById('btnCancelEdit').classList.remove('hidden');
  document.getElementById('editModeBadge').classList.remove('hidden');
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

async function deleteRecord(id) {
  if (!confirm('هل أنت متأكد من حذف هذا السجل نهائياً من قاعدة البيانات؟')) return;
  const { error } = await supabaseClient.from('employees').delete().eq('id', id);
  if (error) {
    alert('خطأ أثناء الحذف: ' + error.message);
  } else {
    await fetchRecordsFromCloud();
  }
}

function resetForm() {
  document.getElementById('recordForm').reset();
  document.getElementById('recordId').value = '';
  document.getElementById('btnSave').textContent = '➕ إضافة سجل';
  document.getElementById('btnCancelEdit').classList.add('hidden');
  document.getElementById('editModeBadge').classList.add('hidden');
}

function openReportModal() {
  document.getElementById('reportModal').classList.remove('hidden');
  document.getElementById('rptDate').textContent = new Date().toLocaleDateString('en-CA').replace(/-/g, '/');
  renderReportTable();
}

function renderReportTable() {
  const min = document.getElementById('reportMinistryFilter').value;
  const q = document.getElementById('reportSearchInput').value;
  const list = getFilteredRecords(q, min);

  document.getElementById('rptDocNum').textContent = list.length;
  document.getElementById('rptTitle').textContent = min
    ? `كشف بيانات الموظفين والهواتف والعجلات الرسمية - (${min})`
    : 'كشف بيانات الموظفين والهواتف والعجلات الرسمية';

  const tbody = document.getElementById('reportTbody');
  tbody.innerHTML = '';
  list.forEach((r, idx) => {
    tbody.innerHTML += `
      <tr>
        <td>${idx + 1}</td>
        <td><strong>${escapeHtml(r.full_name)}</strong></td>
        <td>${escapeHtml(r.job_title)}</td>
        <td>${escapeHtml(r.ministry)}</td>
        <td dir="ltr">${escapeHtml(r.phone1 || '-')}</td>
        <td dir="ltr">${escapeHtml(r.phone2 || '-')}</td>
        <td>${escapeHtml(r.car_number || '-')}</td>
      </tr>
    `;
  });
}

function exportCSV() {
  const list = getFilteredRecords(
    document.getElementById('searchInput').value,
    document.getElementById('ministryFilter').value
  );
  const headers = ['ت', 'الاسم الكامل', 'المسمى الوظيفي', 'الجهة / الوزارة', 'رقم الهاتف الأول', 'رقم الهاتف الثاني', 'رقم العجلة'];
  const rows = list.map((r, i) => [i + 1, r.full_name, r.job_title, r.ministry, r.phone1, r.phone2, r.car_number]);
  const csvContent = '\uFEFF' + [headers, ...rows].map(e => e.map(v => `"${(v || '').toString().replace(/"/g, '""')}"`).join(',')).join('\n');

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `كشف_مكتب_نائب_رئيس_الوزراء_${todayStr()}.csv`;
  link.click();
}

function downloadBackup() {
  const data = JSON.stringify(allRecords, null, 2);
  const blob = new Blob([data], { type: 'application/json' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `VPM_Cloud_Backup_${todayStr()}.json`;
  link.click();
}

function escapeHtml(str) {
  return (str || '').toString()
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
