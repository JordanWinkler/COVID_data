const leaseForm = document.getElementById('lease-form');
const leaseTable = document.getElementById('lease-table');
const leaseBody = leaseTable.querySelector('tbody');
const leaseEmpty = document.getElementById('lease-empty');
const generateRollBtn = document.getElementById('generate-roll');
const clearFormBtn = document.getElementById('clear-form');

const rollEmpty = document.getElementById('roll-empty');
const rollWrap = document.getElementById('roll-wrap');
const rollTableBody = document.querySelector('#roll-table tbody');
const rollSummary = document.getElementById('roll-summary');
const downloadCsvBtn = document.getElementById('download-csv');

const leases = [];
let latestRoll = [];

const fmtCurrency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

leaseForm.addEventListener('submit', (event) => {
  event.preventDefault();

  const lease = {
    id: crypto.randomUUID(),
    tenantName: document.getElementById('tenantName').value.trim(),
    suite: document.getElementById('suite').value.trim(),
    startDate: document.getElementById('startDate').value,
    endDate: document.getElementById('endDate').value,
    baseRent: Number(document.getElementById('baseRent').value),
    escalation: Number(document.getElementById('escalation').value || 0),
    cam: Number(document.getElementById('cam').value || 0),
    nnn: Number(document.getElementById('nnn').value || 0),
    freeRentMonths: Number(document.getElementById('freeRentMonths').value || 0)
  };

  if (new Date(lease.endDate) < new Date(lease.startDate)) {
    alert('Lease end date must be on or after start date.');
    return;
  }

  leases.push(lease);
  leaseForm.reset();
  document.getElementById('escalation').value = '3';
  document.getElementById('cam').value = '0';
  document.getElementById('nnn').value = '0';
  document.getElementById('freeRentMonths').value = '0';
  renderLeaseTable();
});

clearFormBtn.addEventListener('click', () => {
  leaseForm.reset();
  document.getElementById('escalation').value = '3';
  document.getElementById('cam').value = '0';
  document.getElementById('nnn').value = '0';
  document.getElementById('freeRentMonths').value = '0';
});

generateRollBtn.addEventListener('click', () => {
  latestRoll = buildRentRoll(leases);
  renderRentRoll(latestRoll);
});

downloadCsvBtn.addEventListener('click', () => {
  if (!latestRoll.length) {
    alert('Generate a rent roll before downloading.');
    return;
  }

  const headers = ['Month', 'Tenant', 'Suite', 'BaseRent', 'CAM', 'NNN', 'Total'];
  const lines = latestRoll.map((row) => [
    row.month,
    row.tenant,
    row.suite,
    row.baseRent.toFixed(2),
    row.cam.toFixed(2),
    row.nnn.toFixed(2),
    row.total.toFixed(2)
  ].join(','));

  const blob = new Blob([[headers.join(','), ...lines].join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'rent-roll.csv';
  a.click();
  URL.revokeObjectURL(url);
});

function renderLeaseTable() {
  leaseBody.innerHTML = '';

  if (!leases.length) {
    leaseTable.classList.add('hidden');
    leaseEmpty.classList.remove('hidden');
    return;
  }

  leaseEmpty.classList.add('hidden');
  leaseTable.classList.remove('hidden');

  for (const lease of leases) {
    const row = document.createElement('tr');
    row.innerHTML = `
      <td>${lease.tenantName}</td>
      <td>${lease.suite}</td>
      <td>${formatMonth(lease.startDate)} - ${formatMonth(lease.endDate)}</td>
      <td>${fmtCurrency.format(lease.baseRent)}</td>
      <td>${lease.escalation.toFixed(2)}%</td>
      <td>${fmtCurrency.format(lease.cam + lease.nnn)}</td>
      <td><button data-remove="${lease.id}" class="secondary">Remove</button></td>
    `;
    leaseBody.appendChild(row);
  }

  leaseBody.querySelectorAll('button[data-remove]').forEach((button) => {
    button.addEventListener('click', () => {
      const index = leases.findIndex((lease) => lease.id === button.dataset.remove);
      if (index >= 0) {
        leases.splice(index, 1);
        renderLeaseTable();
      }
    });
  });
}

function buildRentRoll(leaseItems) {
  const rows = [];

  for (const lease of leaseItems) {
    const start = new Date(lease.startDate + 'T00:00:00');
    const end = new Date(lease.endDate + 'T00:00:00');
    let current = new Date(start);
    let monthIndex = 0;

    while (current <= end) {
      const yearsFromStart = Math.floor(monthIndex / 12);
      const monthlyBase = lease.baseRent * Math.pow(1 + lease.escalation / 100, yearsFromStart);
      const chargeableBase = monthIndex < lease.freeRentMonths ? 0 : monthlyBase;
      const total = chargeableBase + lease.cam + lease.nnn;

      rows.push({
        month: formatMonth(current.toISOString()),
        tenant: lease.tenantName,
        suite: lease.suite,
        baseRent: round2(chargeableBase),
        cam: round2(lease.cam),
        nnn: round2(lease.nnn),
        total: round2(total)
      });

      current = addOneMonth(current);
      monthIndex += 1;
    }
  }

  rows.sort((a, b) => new Date(a.month + '-01') - new Date(b.month + '-01') || a.tenant.localeCompare(b.tenant));
  return rows;
}

function renderRentRoll(rows) {
  rollTableBody.innerHTML = '';

  if (!rows.length) {
    rollEmpty.classList.remove('hidden');
    rollWrap.classList.add('hidden');
    rollSummary.classList.add('hidden');
    rollSummary.innerHTML = '';
    return;
  }

  rollEmpty.classList.add('hidden');
  rollWrap.classList.remove('hidden');
  rollSummary.classList.remove('hidden');

  let totalRevenue = 0;

  for (const row of rows) {
    totalRevenue += row.total;
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${row.month}</td>
      <td>${row.tenant}</td>
      <td>${row.suite}</td>
      <td>${fmtCurrency.format(row.baseRent)}</td>
      <td>${fmtCurrency.format(row.cam)}</td>
      <td>${fmtCurrency.format(row.nnn)}</td>
      <td>${fmtCurrency.format(row.total)}</td>
    `;
    rollTableBody.appendChild(tr);
  }

  const uniqueMonths = new Set(rows.map((row) => row.month));
  rollSummary.innerHTML = `
    <div class="metric">Rows<strong>${rows.length.toLocaleString()}</strong></div>
    <div class="metric">Covered Months<strong>${uniqueMonths.size.toLocaleString()}</strong></div>
    <div class="metric">Total Projected Rent<strong>${fmtCurrency.format(totalRevenue)}</strong></div>
    <div class="metric">Average Monthly Revenue<strong>${fmtCurrency.format(totalRevenue / uniqueMonths.size || 0)}</strong></div>
  `;
}

function addOneMonth(date) {
  const next = new Date(date);
  next.setMonth(next.getMonth() + 1);
  return next;
}

function formatMonth(dateLike) {
  const date = new Date(dateLike);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

function round2(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}
