const TARGET = 120;
const tbody = document.getElementById('rows');
const statusBadge = document.getElementById('status-badge');
const toastEl = document.getElementById('toast');
const detailIds = ['student', 'roll', 'college', 'company', 'address', 'mentor', 'start', 'end', 'auth', 'designation'];

// Dynamic API Base URL: handles both http://localhost:8085 and file:///
const API_BASE = (window.location.protocol === 'http:' || window.location.protocol === 'https:')
  ? window.location.origin
  : 'http://localhost:8085';

let autoSaveTimer = null;
let isDirty = false;
let toastTimeout = null;

// If opened directly from file explorer (file:///), check if background server is up and redirect
if (window.location.protocol === 'file:') {
  fetch('http://localhost:8085/api/data', { cache: 'no-store' })
    .then(res => {
      if (res.ok) {
        window.location.replace('http://localhost:8085/');
      }
    })
    .catch(() => {
      // Background server not running; continue in standalone offline mode with data.js
    });
}

// ==========================================
// 1. HELPERS & UI FEEDBACK
// ==========================================

function duration(a, b) {
  if (!a || !b) return 0;
  const [ah, am] = a.split(':').map(Number);
  const [bh, bm] = b.split(':').map(Number);
  let diff = (bh * 60 + bm) - (ah * 60 + am);
  if (diff < 0) diff += 1440;
  return diff / 60;
}

function showToast(msg) {
  if (!toastEl) return;
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => {
    toastEl.classList.remove('show');
  }, 3200);
}

function setStatus(text, state = 'saved') {
  if (!statusBadge) return;
  statusBadge.className = `status-badge ${state}`;
  statusBadge.textContent = text;
}

// ==========================================
// 2. DOM MANIPULATION & CALCULATIONS
// ==========================================

function addRow(d = {}) {
  const tr = document.createElement('tr');
  const n = tbody.rows.length + 1;
  const taskEscaped = (d.task || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

  tr.innerHTML = `
    <td class="serial">${n}</td>
    <td><input type="date" data-k="date" value="${d.date || ''}"></td>
    <td><input type="time" data-k="in" value="${d.in || ''}"></td>
    <td><input type="time" data-k="out" value="${d.out || ''}"></td>
    <td><textarea data-k="task" placeholder="Describe the work performed">${taskEscaped}</textarea></td>
    <td class="hours" data-hours>0</td>
    <td><button class="delete" type="button" title="Delete day">Delete</button></td>
  `;

  tr.querySelector('.delete').onclick = () => {
    tr.remove();
    renumber();
    update();
    scheduleAutoSave();
  };

  tr.querySelectorAll('input, textarea').forEach(el => {
    el.addEventListener('input', () => {
      update();
      scheduleAutoSave();
    });
  });

  tbody.appendChild(tr);
  renumber();
  update();
}

function renumber() {
  [...tbody.rows].forEach((r, i) => {
    const s = r.querySelector('.serial');
    if (s) s.textContent = i + 1;
  });
}

function update() {
  let sum = 0;
  [...tbody.rows].forEach(r => {
    const a = r.querySelector('[data-k="in"]')?.value;
    const b = r.querySelector('[data-k="out"]')?.value;
    const h = duration(a, b);
    const hrsEl = r.querySelector('[data-hours]');
    if (hrsEl) {
      hrsEl.textContent = h > 0 ? h.toFixed(2).replace(/0$/, '').replace(/\.$/, '') : '0';
    }
    sum += h;
  });

  const totalStr = sum.toFixed(2).replace(/0$/, '').replace(/\.$/, '');
  document.getElementById('total').textContent = totalStr;
  document.getElementById('sum').textContent = totalStr;

  const left = Math.max(0, TARGET - sum).toFixed(2).replace(/0$/, '').replace(/\.$/, '');
  document.getElementById('left').textContent = `${left} hours remaining${sum > TARGET ? ' (over target)' : ''}`;
  document.getElementById('bar').style.width = `${Math.min(100, (sum / TARGET) * 100)}%`;
}

function collect() {
  return {
    version: 2,
    updatedAt: new Date().toISOString(),
    details: Object.fromEntries(detailIds.map(id => [id, document.getElementById(id)?.value || ''])),
    rows: [...tbody.rows].map(r => Object.fromEntries([...r.querySelectorAll('[data-k]')].map(e => [e.dataset.k, e.value])))
  };
}

// ==========================================
// 3. PERSISTENCE & AUTO-SAVE
// ==========================================

async function saveData(isManual = false) {
  clearTimeout(autoSaveTimer);
  setStatus('🟡 Saving changes...', 'saving');

  const data = collect();
  const jsonStr = JSON.stringify(data);

  // 1. Mirror immediately to LocalStorage (works on both http and file://)
  try {
    localStorage.setItem('dailyAIFullStackLogbook', jsonStr);
    localStorage.setItem('dailyDSLogbook', jsonStr);
  } catch (err) {
    console.warn('LocalStorage error:', err);
  }

  // 2. Transmit to backend server
  let serverSaved = false;
  try {
    const res = await fetch(`${API_BASE}/api/save`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: jsonStr
    });
    if (res.ok) {
      serverSaved = true;
    }
  } catch (err) {
    serverSaved = false;
  }

  isDirty = false;
  const now = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  if (serverSaved) {
    setStatus(`🟢 Saved (Disk & Browser) · ${now}`, 'saved');
    if (isManual) showToast('✅ Saved permanently to disk and browser!');
  } else {
    setStatus(`🟢 Saved (Browser Cache) · ${now}`, 'offline');
    if (isManual) showToast('💾 Saved in browser storage.');
  }
}

function scheduleAutoSave() {
  isDirty = true;
  setStatus('🟠 Unsaved changes', 'unsaved');
  clearTimeout(autoSaveTimer);
  autoSaveTimer = setTimeout(() => {
    saveData(false);
  }, 1200);
}

// ==========================================
// 4. MULTI-TIER RESILIENT HYDRATION
// ==========================================

async function load() {
  setStatus('🟡 Loading past entries...', 'saving');
  let loadedData = null;

  // Tier 1: Try fetching from backend API
  try {
    const res = await fetch(`${API_BASE}/api/data`, { cache: 'no-store' });
    if (res.ok) {
      const serverData = await res.json();
      const hasContent = serverData.rows?.some(r => r.date || r.task) || Object.values(serverData.details || {}).some(v => v);
      if (hasContent) {
        loadedData = serverData;
      }
    }
  } catch (err) {
    console.log('Backend not reachable; falling back to local/embedded data.');
  }

  // Tier 2: Check LocalStorage if backend had no content
  if (!loadedData) {
    const local = localStorage.getItem('dailyAIFullStackLogbook') || localStorage.getItem('dailyDSLogbook');
    if (local) {
      try {
        const parsedLocal = JSON.parse(local);
        const hasLocalContent = parsedLocal.rows?.some(r => r.date || r.task) || Object.values(parsedLocal.details || {}).some(v => v);
        if (hasLocalContent) {
          loadedData = parsedLocal;
        }
      } catch (err) {
        console.error('Invalid local storage JSON:', err);
      }
    }
  }

  // Tier 3: Fall back to window.INITIAL_LOGBOOK_DATA (from data.js - embedded file)
  if (!loadedData && window.INITIAL_LOGBOOK_DATA) {
    const initData = window.INITIAL_LOGBOOK_DATA;
    const hasInitContent = initData.rows?.some(r => r.date || r.task) || Object.values(initData.details || {}).some(v => v);
    if (hasInitContent) {
      loadedData = initData;
      // Pre-populate LocalStorage so future offline loads are fast
      try {
        localStorage.setItem('dailyAIFullStackLogbook', JSON.stringify(initData));
      } catch (e) {}
    }
  }

  // Render UI with resolved data
  tbody.innerHTML = '';
  if (loadedData) {
    detailIds.forEach(id => {
      const el = document.getElementById(id);
      if (el) el.value = loadedData.details?.[id] || '';
    });

    if (loadedData.rows && loadedData.rows.length > 0) {
      loadedData.rows.forEach(addRow);
    } else {
      for (let i = 0; i < 20; i++) addRow();
    }

    const now = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    setStatus(`🟢 All past entries loaded · ${now}`, 'saved');
  } else {
    for (let i = 0; i < 20; i++) addRow();
    setStatus('🟢 Ready (Auto-save on)', 'saved');
  }

  update();
}

// ==========================================
// 5. BACKUP TOOLS
// ==========================================

function exportBackup() {
  const data = collect();
  const dateStr = new Date().toISOString().split('T')[0];
  const filename = `internship_logbook_backup_${dateStr}.json`;
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  showToast('📥 Backup downloaded to your computer!');
}

function importBackup(file) {
  if (!file) return;
  const reader = new FileReader();
  reader.onload = async (e) => {
    try {
      const data = JSON.parse(e.target.result);
      if (!data.rows && !data.details) {
        throw new Error('Unrecognized backup JSON format.');
      }

      if (confirm('Import this backup? Existing entries will be replaced.')) {
        tbody.innerHTML = '';
        detailIds.forEach(id => {
          const el = document.getElementById(id);
          if (el) el.value = data.details?.[id] || '';
        });

        if (data.rows && data.rows.length > 0) {
          data.rows.forEach(addRow);
        } else {
          for (let i = 0; i < 20; i++) addRow();
        }

        update();
        await saveData(true);
        showToast('✅ Backup imported and saved successfully!');
      }
    } catch (err) {
      alert('Failed to import backup: ' + err.message);
    }
  };
  reader.readAsText(file);
}

function clearAll() {
  if (confirm('Are you sure you want to clear all data? This cannot be undone.')) {
    tbody.innerHTML = '';
    detailIds.forEach(id => {
      const el = document.getElementById(id);
      if (el) el.value = '';
    });
    localStorage.removeItem('dailyAIFullStackLogbook');
    localStorage.removeItem('dailyDSLogbook');

    fetch(`${API_BASE}/api/save`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ details: {}, rows: [] })
    }).catch(() => {});

    for (let i = 0; i < 20; i++) addRow();
    update();
    setStatus('🟢 Cleared', 'saved');
    showToast('Cleared all entries.');
  }
}

// ==========================================
// 6. PDF EXPORT
// ==========================================

function generatePDF() {
  if (!window.jspdf?.jsPDF) {
    alert('PDF tools require an active internet connection to load libraries.');
    return;
  }
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const d = collect().details;
  const total = [...tbody.rows].reduce((s, r) => s + duration(r.querySelector('[data-k="in"]')?.value, r.querySelector('[data-k="out"]')?.value), 0);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text((d.company || 'COMPANY LETTERHEAD').toUpperCase(), 148, 13, { align: 'center' });
  doc.setFontSize(13);
  doc.text('INTERNSHIP LOGBOOK - AI + FULL STACK WEB DEVELOPER', 148, 22, { align: 'center' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(`Student: ${d.student || '____________'}   Roll No: ${d.roll || '____________'}   College: ${d.college || '____________'}`, 12, 30);
  doc.text(`Company: ${d.company || '____________'}   Mentor: ${d.mentor || '____________'}   Internship: ${d.start || '________'} to ${d.end || '________'}`, 12, 36);
  if (d.address) doc.text(`Company Address: ${d.address}`, 12, 42);

  const data = [...tbody.rows].map((r, i) => {
    const g = k => r.querySelector(`[data-k="${k}"]`)?.value || '';
    return [i + 1, g('date'), g('in'), g('out'), g('task'), duration(g('in'), g('out')).toFixed(2)];
  });

  doc.autoTable({
    startY: d.address ? 47 : 42,
    head: [['Sl. No.', 'Date', 'Check In', 'Check Out', 'Task / Work Completed', 'Total Hours']],
    body: data,
    theme: 'grid',
    styles: { font: 'helvetica', fontSize: 8, cellPadding: 2, overflow: 'linebreak' },
    headStyles: { fillColor: [35, 79, 119], textColor: 255 },
    columnStyles: { 0: { cellWidth: 15 }, 1: { cellWidth: 30 }, 2: { cellWidth: 25 }, 3: { cellWidth: 25 }, 4: { cellWidth: 'auto' }, 5: { cellWidth: 25 } },
    margin: { left: 12, right: 12 }
  });

  let y = doc.lastAutoTable.finalY + 8;
  if (y > 180) {
    doc.addPage();
    y = 18;
  }
  doc.setFont('helvetica', 'bold');
  doc.text(`FINAL TOTAL HOURS: ${total.toFixed(2)} / ${TARGET}`, 12, y);
  doc.setFont('helvetica', 'normal');
  doc.text(`Name of Authorised Person: ${d.auth || '________________'}   Designation: ${d.designation || '________________'}`, 12, y + 12);
  doc.text('Authorised Signature & Company Seal: ____________________________', 12, y + 24);
  doc.text('Student Signature: ____________________________', 200, y + 24);
  doc.save('AI_Full_Stack_Web_Developer_Daily_Internship_Logbook.pdf');
}

// ==========================================
// 7. EVENT LISTENERS
// ==========================================

document.getElementById('add')?.addEventListener('click', () => {
  addRow();
  scheduleAutoSave();
});
document.getElementById('save')?.addEventListener('click', () => saveData(true));
document.getElementById('clear')?.addEventListener('click', clearAll);
document.getElementById('pdf')?.addEventListener('click', generatePDF);
document.getElementById('export-json')?.addEventListener('click', exportBackup);
document.getElementById('import-json')?.addEventListener('change', (e) => {
  if (e.target.files && e.target.files[0]) {
    importBackup(e.target.files[0]);
    e.target.value = '';
  }
});

detailIds.forEach(id => {
  document.getElementById(id)?.addEventListener('input', scheduleAutoSave);
});

window.addEventListener('beforeunload', () => {
  if (isDirty) {
    const dataStr = JSON.stringify(collect());
    localStorage.setItem('dailyAIFullStackLogbook', dataStr);
    if (navigator.sendBeacon) {
      const blob = new Blob([dataStr], { type: 'application/json' });
      navigator.sendBeacon(`${API_BASE}/api/save`, blob);
    }
  }
});

load();
