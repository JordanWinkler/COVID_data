(function () {
  const addressInput = document.getElementById('addressInput');
  const lookupBtn = document.getElementById('lookupBtn');
  const errorAlert = document.getElementById('errorAlert');
  const loadingSpinner = document.getElementById('loadingSpinner');
  const resultsSection = document.getElementById('resultsSection');
  const matchedAddress = document.getElementById('matchedAddress');
  const roadsTableBody = document.getElementById('roadsTableBody');
  const noRoadsMsg = document.getElementById('noRoadsMsg');

  function fmtNumber(n) {
    if (n == null) return 'N/A';
    return n.toLocaleString('en-US');
  }

  function fmtCurrency(n) {
    if (n == null) return 'N/A';
    return n.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  }

  function setRadiusData(suffix, data) {
    document.getElementById('pop' + suffix).textContent = fmtNumber(data.population);
    document.getElementById('hh' + suffix).textContent = fmtNumber(data.households);
    document.getElementById('inc' + suffix).textContent = fmtCurrency(data.avg_household_income);
  }

  function setLoading(on) {
    lookupBtn.disabled = on;
    lookupBtn.textContent = on ? 'Looking up…' : 'Look Up';
    loadingSpinner.classList.toggle('d-none', !on);
  }

  function showError(msg) {
    errorAlert.textContent = msg;
    errorAlert.classList.remove('d-none');
  }

  function clearError() {
    errorAlert.textContent = '';
    errorAlert.classList.add('d-none');
  }

  function renderRoads(roads) {
    roadsTableBody.innerHTML = '';
    if (!roads || roads.length === 0) {
      noRoadsMsg.classList.remove('d-none');
      document.querySelector('#trafficSection .card').classList.add('d-none');
      return;
    }
    noRoadsMsg.classList.add('d-none');
    document.querySelector('#trafficSection .card').classList.remove('d-none');

    roads.forEach(function (road) {
      const tr = document.createElement('tr');
      tr.innerHTML =
        '<td class="fw-semibold">' + escHtml(road.name) + '</td>' +
        '<td><span class="badge bg-secondary">' + escHtml(road.highway_type) + '</span></td>' +
        '<td>' + escHtml(road.estimated_daily_traffic) + ' vehicles/day</td>' +
        '<td>' + road.distance_miles.toFixed(2) + ' mi</td>';
      roadsTableBody.appendChild(tr);
    });
  }

  function escHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  async function doLookup() {
    const address = addressInput.value.trim();
    if (!address) {
      showError('Please enter an address.');
      return;
    }

    clearError();
    resultsSection.classList.add('d-none');
    setLoading(true);

    try {
      const resp = await fetch('/api/demographics', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ address }),
      });

      const data = await resp.json();

      if (!resp.ok) {
        showError(data.error || 'An unexpected error occurred.');
        return;
      }

      matchedAddress.textContent = data.matched_address;
      setRadiusData('1', data.radii['1']);
      setRadiusData('3', data.radii['3']);
      setRadiusData('5', data.radii['5']);
      renderRoads(data.roads);
      resultsSection.classList.remove('d-none');
    } catch (err) {
      showError('Network error — please try again.');
    } finally {
      setLoading(false);
    }
  }

  lookupBtn.addEventListener('click', doLookup);
  addressInput.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') doLookup();
  });
})();
