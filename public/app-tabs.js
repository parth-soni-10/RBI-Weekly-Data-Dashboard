/* app-tabs.js - the code for the two tabs the first screen does not show.
 *
 * The Crude Oil Imports tab draws its KPIs, four charts and three tables from
 * the committed crude figures; the Compare tab diffs any two Fridays. Between
 * them they were about 18 KB of script that every visitor of `/` downloaded
 * and almost nobody ran, because the first screen is the dashboard and both
 * panes are hidden until a reader opens one.
 *
 * app.js loads this file the first time either tab is opened - through the
 * nav, a keyboard shortcut or a `#tab=` link - and never before. Nothing here
 * is on the first paint.
 *
 * A plain script shares this page global scope with app.js, so the helpers it
 * uses (`fmt`, `fmtDate`, `escHtml`, `chartGate`, `records`, `CH`, `G`, `BLUE`,
 * `AMB`, `loadCrudeData`, `crudeCharts`, `cmpFrom`, `cmpTo`) are the dashboard
 * own, and every renderer keeps its name, so the markup and the hash links
 * that name them go on working.
 *
 * The chart gate still applies: each crude chart asks chartGate() for its
 * canvas before it draws, so Chart.js is fetched when that canvas is on
 * screen - the same rule it followed from inside app.js.
 */

// ─── FULL CRUDE SECTION ──────────────────────────────────────
async function renderCrudeSection() {
  // show loading state immediately
  const kpiDiv = document.getElementById('crude-kpis');
  if (kpiDiv) kpiDiv.innerHTML = '<div class="kpi-msg">Loading live crude data…</div>';

  let c;
  try { c = await loadCrudeData(); } catch(e) {
    if (kpiDiv) kpiDiv.innerHTML = `<div class="kpi-msg err">Failed to load crude data: ${escHtml(e.message)}</div>`;
    return;
  }

  const daily  = filterCrudeToTimeline(c.daily);
  const prices = c.prices;

  // ── KPIs ──────────────────────────────────────────────────
  if (kpiDiv) {
    if (!daily.length && prices.brent == null) {
      kpiDiv.innerHTML = '<div class="kpi-msg">No live data returned from sources.</div>';
    } else {
      const newest   = daily.length ? daily[daily.length - 1] : null;
      // NO_DATA days are gaps, not zero barrels: use the newest real estimate
      // and average only days that have a figure.
      const latest   = latestCrudeEstimate(daily);
      const realDays = daily.filter(x => x.barrels_per_day > 0 || (x.barrels_per_day === 0 && x.tanker_arrivals > 0));
      const avg      = realDays.length ? Math.round(realDays.reduce((s,x)=>s+(x.barrels_per_day||0),0)/realDays.length) : null;
      const totalArr = daily.reduce((s,x)=>s+(x.tanker_arrivals||0),0);
      const indiaBound = c.tankers.length;

      kpiDiv.innerHTML = [
        latest ? `<div class="mc"><div class="mc-label">Latest Est. BPD</div><div class="mc-val">${latest.barrels_per_day.toLocaleString()}</div><div class="mc-sub">${latest === newest ? '' : 'last published · '}${fmtDate(latest.date)} · ${escHtml(latest.methodology)}</div></div>` : '',
        avg != null ? `<div class="mc"><div class="mc-label">Avg BPD (window)</div><div class="mc-val">${avg.toLocaleString()}</div><div class="mc-sub">${realDays.length} of ${daily.length} days with data</div></div>` : '',
        totalArr ? `<div class="mc"><div class="mc-label">Tanker Arrivals</div><div class="mc-val">${totalArr.toLocaleString()}</div><div class="mc-sub">in window</div></div>` : '',
        indiaBound ? `<div class="mc"><div class="mc-label">India-Bound Now</div><div class="mc-val">${indiaBound}</div><div class="mc-sub">AIS tracked</div></div>` : '',
      ].filter(Boolean).join('');
    }
  }

  // ── Daily BPD chart ───────────────────────────────────────
  if (chartGate('crude-daily', document.getElementById('crudeDaily'), () => { renderCrudeSection().catch(()=>{}); }) && document.getElementById('crudeDaily') && daily.length) {
    if (crudeCharts['crudeDaily']) crudeCharts['crudeDaily'].destroy();
    crudeCharts['crudeDaily'] = new Chart(document.getElementById('crudeDaily'), {
      type: 'line',
      data: {
        labels: daily.map(d => d.date.slice(5)),
        datasets: [
          { label: 'Reconciled BPD', data: daily.map(d =>
              (d.barrels_per_day > 0 || (d.barrels_per_day === 0 && d.tanker_arrivals > 0)) ? d.barrels_per_day : null),
            borderColor: G, backgroundColor: al(G, 0.15),
            fill: true, tension: 0.3, pointRadius: 0, borderWidth: 2 },
          { label: 'PPAC Monthly Avg', data: daily.map(d => d.ppac_monthly_bpd),
            borderColor: AMB, borderDash: [5,3], pointRadius: 0,
            borderWidth: 1.5, fill: false, spanGaps: true },
        ],
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        plugins: { legend: { display: true, labels: { color: CH.legend, font: { size: 11 } } } },
        scales: {
          x: { ticks: { color: CH.tick, font: { size: 10.5, family: 'Inter', weight: '500' }, maxTicksLimit: 10 }, grid: { color: CH.grid } },
          y: { ticks: { color: CH.tick, font: { size: 10.5, family: 'Inter', weight: '500' }, callback: v => (v/1e6).toFixed(1)+'M' }, grid: { color: CH.grid } }
        }
      }
    });
  }

  // ── Prices chart (historical from TankerMap + live from Yahoo) ───
  if (chartGate('crude-prices', document.getElementById('crudePrices'), () => { renderCrudeSection().catch(()=>{}); }) && document.getElementById('crudePrices') && daily.length) {
    if (crudeCharts['crudePrices']) crudeCharts['crudePrices'].destroy();
    const brentData = daily.map(d => d.brent_price);
    const wtiData   = daily.map(d => d.wti_price);
    const uralsData = daily.map(d => d.urals_price);
    const hasAny = brentData.some(v=>v!=null) || wtiData.some(v=>v!=null);
    if (hasAny) {
      crudeCharts['crudePrices'] = new Chart(document.getElementById('crudePrices'), {
        type: 'line',
        data: {
          labels: daily.map(d => d.date.slice(5)),
          datasets: [
            { label: 'Brent (USD/bbl)', data: brentData,
              borderColor: G, pointRadius: 0, borderWidth: 2, spanGaps: true, fill: false },
            { label: 'WTI (USD/bbl)', data: wtiData,
              borderColor: BLUE, pointRadius: 0, borderWidth: 2, spanGaps: true, fill: false },
            { label: 'Urals (USD/bbl)', data: uralsData,
              borderColor: CH.violet, pointRadius: 0, borderWidth: 1.5,
              borderDash: [4,3], spanGaps: true, fill: false },
          ],
        },
        options: {
          responsive: true, maintainAspectRatio: false,
          plugins: { legend: { display: true, labels: { color: CH.legend, font: { size: 11 } } } },
          scales: {
            x: { ticks: { color: CH.tick, font: { size: 10.5, family: 'Inter', weight: '500' }, autoSkip: true, maxTicksLimit: 8 }, grid: { color: CH.grid } },
            y: { ticks: { color: CH.tick, font: { size: 10.5, family: 'Inter', weight: '500' }, callback: v => '$' + v.toFixed(0) }, grid: { color: CH.grid } }
          }
        }
      });
    }
  }

  // ── Port arrivals chart ───────────────────────────────────
  const portVals = Object.values(c.ports);
  if (chartGate('crude-ports', document.getElementById('crudePorts'), () => { renderCrudeSection().catch(()=>{}); }) && document.getElementById('crudePorts') && portVals.length) {
    if (crudeCharts['crudePorts']) crudeCharts['crudePorts'].destroy();
    crudeCharts['crudePorts'] = new Chart(document.getElementById('crudePorts'), {
      type: 'bar',
      data: {
        labels: portVals.map(p => p.name),
        datasets: [
          { label: 'Crude Arrivals', data: portVals.map(p => p.crude_arrivals || 0), backgroundColor: G },
          { label: 'In Port',        data: portVals.map(p => p.in_port || 0),        backgroundColor: al(G, 0.55) },
          { label: 'Expected',       data: portVals.map(p => p.expected || 0),       backgroundColor: AMB },
        ],
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        plugins: { legend: { display: true, labels: { color: CH.legend, font: { size: 11 } } } },
      }
    });
  }

  // ── Vessel class pie ──────────────────────────────────────
  if (chartGate('crude-vessels', document.getElementById('crudeVessels'), () => { renderCrudeSection().catch(()=>{}); }) && document.getElementById('crudeVessels') && c.tankers.length) {
    const counts = {};
    c.tankers.forEach(v => {
      const cls = (v.vessel_class || v.class || 'Other').toUpperCase();
      counts[cls] = (counts[cls] || 0) + 1;
    });
    if (Object.keys(counts).length) {
      if (crudeCharts['crudeVessels']) crudeCharts['crudeVessels'].destroy();
      const lbls = Object.keys(counts);
      crudeCharts['crudeVessels'] = new Chart(document.getElementById('crudeVessels'), {
        type: 'pie',
        data: {
          labels: lbls,
          datasets: [{ data: lbls.map(k=>counts[k]),
            backgroundColor: [G, al(G,0.55), CH.teal, BLUE, CH.violet, '#9ca3af'] }],
        },
        options: { responsive: true, maintainAspectRatio: false,
          plugins: { legend: { position: 'bottom', labels: { color: CH.legend, font: { size: 11 } } } } }
      });
    }
  }

  // ── Daily table ───────────────────────────────────────────
  const dailyBody = document.getElementById('crude-daily-body');
  if (dailyBody) {
    if (!daily.length) {
      dailyBody.innerHTML = '<tr><td class="tbl-empty-cell" colspan="6">No daily estimate data from PPAC/TankerMap for this period.</td></tr>';
      document.getElementById('crude-daily-container').style.display = 'block';
      document.getElementById('crude-daily-empty').style.display = 'none';
    } else {
      dailyBody.innerHTML = '';
      daily.slice(-10).forEach(d => {
        const tr = document.createElement('tr');
        tr.innerHTML = `<td>${fmtDate(d.date)}</td>`
          + `<td class="num">${d.barrels_per_day ? d.barrels_per_day.toLocaleString() : '-'}</td>`
          + `<td class="num">${d.tanker_arrivals != null ? d.tanker_arrivals : '-'}</td>`
          + `<td class="num">${d.tanker_total_dwt ? d.tanker_total_dwt.toLocaleString() : '-'}</td>`
          + `<td class="num">${d.brent_price != null ? '$'+d.brent_price.toFixed(1) : '-'}</td>`
          + `<td class="num">${d.wti_price   != null ? '$'+d.wti_price.toFixed(1)   : '-'}</td>`;
        dailyBody.appendChild(tr);
      });
      document.getElementById('crude-daily-container').style.display = 'block';
      document.getElementById('crude-daily-empty').style.display = 'none';
    }
  }

  // ── Ports table ───────────────────────────────────────────
  const pbody = document.getElementById('crude-ports-body');
  if (pbody) {
    if (!portVals.length) {
      pbody.innerHTML = '<tr><td class="tbl-empty-cell" colspan="7">No port data from TankerMap.</td></tr>';
    } else {
      pbody.innerHTML = '';
      // Sort: active ports first, then zeros
      const sorted = [...portVals].sort((a, b) => (b.crude_arrivals || 0) - (a.crude_arrivals || 0));
      sorted.forEach(p => {
        const bbls     = Math.round((p.total_crude_dwt||0) * 0.9 * 7.33);
        const isActive = (p.crude_arrivals || 0) > 0 || (p.in_port || 0) > 0;
        const tr       = document.createElement('tr');
        if (!isActive) tr.className = 'is-inactive';
        tr.innerHTML = `<td>${escHtml(p.name)}</td>`
          + `<td class="num">${p.crude_arrivals || 0}</td>`
          + `<td class="num">${p.in_port || 0}</td>`
          + `<td class="num">${p.expected || 0}</td>`
          + `<td class="num">${p.departures || 0}</td>`
          + `<td class="num">${(p.total_crude_dwt||0).toLocaleString()}</td>`
          + `<td class="num">${bbls > 0 ? bbls.toLocaleString() : '-'}</td>`;
        pbody.appendChild(tr);
      });
    }
  }

  // ── Tankers table ─────────────────────────────────────────
  const tankersBody = document.getElementById('crude-tankers-body');
  if (tankersBody) {
    if (!c.tankers.length) {
      tankersBody.innerHTML = '<tr><td class="tbl-empty-cell" colspan="6">No India-bound crude tankers detected in live AIS feed.</td></tr>';
    } else {
      tankersBody.innerHTML = '';
      c.tankers.forEach(v => {
        const tr = document.createElement('tr');
        tr.innerHTML = `<td>${escHtml(v.name || '-')}</td>`
          + `<td>${escHtml(v.vessel_class || v.class || '-')}</td>`
          + `<td class="num">${(v.dwt||0).toLocaleString()}</td>`
          + `<td class="num">${(v.barrels_est||0).toLocaleString()}</td>`
          + `<td>${escHtml(v.origin || '-')}</td>`
          + `<td>${escHtml(v.destination || v.dest || '-')}</td>`;
        tankersBody.appendChild(tr);
      });
    }
  }

  // update fetched_at timestamp
  const tsEl = document.getElementById('crude-fetched-at');
  if (tsEl && c.fetched_at) {
    tsEl.textContent = `Data fetched: ${new Date(c.fetched_at).toLocaleString('en-IN')}`;
  }
}

const CMP_METRICS = [
  { key:'total_usd', label:'Forex reserves', short:'Reserves $', unit:' USD mn', dec:0, pct:true },
  { key:'total_inr', label:'Reserves (₹)',   short:'Reserves ₹', unit:' ₹ cr',   dec:0, pct:true },
  { key:'gold_usd',  label:'Gold reserves',  short:'Gold $',     unit:' USD mn', dec:0, pct:true },
  { key:'gold_inr',  label:'Gold (₹)',       short:'Gold ₹',     unit:' ₹ cr',   dec:0, pct:true },
  { key:'usd_inr',   label:'USD/INR',        short:'USD/INR',    unit:'',        dec:2, pct:'fx' },
  { key:'eur_inr',   label:'EUR/INR',        short:'EUR/INR',    unit:'',        dec:2, pct:'fx' },
  { key:'nifty',     label:'Nifty 50',       short:'Nifty 50',   unit:'',        dec:1, pct:true },
  { key:'sensex',    label:'Sensex',         short:'Sensex',     unit:'',        dec:1, pct:true },
];

const cmpWeeks = () => records.filter(r => CMP_METRICS.some(m => r[m.key] != null));
const cmpDelta = (b, a) => (a != null && b != null) ? b - a : null;
const cmpPct   = (b, a) => (a != null && b != null && a !== 0) ? (b - a) / Math.abs(a) * 100 : null;

/* The Compare tab's one chart: the percent change the table already lists, one
   bar per metric, in the table's own order and with a short name each. No new
   figure is computed here - `pct` is the same cmpPct() the table uses, so the
   two can never disagree. */
function cmpChartRows(){
  const A = (cmpFrom && records.find(r => r.date === cmpFrom)) || null;
  const B = (cmpTo && records.find(r => r.date === cmpTo)) || null;
  if(!A || !B) return [];
  return CMP_METRICS.map(m => ({
    label: m.short, abs: cmpDelta(B[m.key], A[m.key]),
    pct: cmpPct(B[m.key], A[m.key]), unit: m.unit.trim(), dec: m.dec,
  })).filter(r => r.pct != null);
}

function renderCompareChart(){
  const canvas = document.getElementById('cmpChange');
  if(!canvas) return;
  const rows = cmpChartRows();
  if(!rows.length) return;
  if(!chartGate('compare-change', canvas, () => renderCompareChart())) return;
  if(charts['cmpChange']) charts['cmpChange'].destroy();
  charts['cmpChange'] = new Chart(canvas, {
    type: 'bar',
    data: {
      labels: rows.map(r => r.label),
      datasets: [{
        label: 'Change %',
        data: rows.map(r => Number(r.pct.toFixed(2))),
        backgroundColor: rows.map(r => r.pct >= 0 ? G : R),
        borderRadius: 3, borderSkipped: false,
      }],
    },
    options: {
      indexAxis: 'y',
      responsive: true, maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: CH.tbg, titleColor: CH.tt, bodyColor: CH.tb,
          borderColor: CH.up, borderWidth: 1,
          callbacks: {
            label: ctx => {
              const r = rows[ctx.dataIndex];
              const abs = r.abs == null ? '-' : `${r.abs >= 0 ? '+' : '−'}${Math.abs(r.abs).toLocaleString('en-IN', { maximumFractionDigits: r.dec })}${r.unit ? ' ' + r.unit : ''}`;
              return `${r.pct >= 0 ? '+' : ''}${r.pct.toFixed(2)}% · ${abs}`;
            },
          },
        },
      },
      scales: {
        x: {
          ticks: { color: tickC, font: { size: 10.5, family: 'Inter', weight: '500' },
            callback: v => `${v > 0 ? '+' : ''}${v}%` },
          grid: { color: gridC },
        },
        y: { ticks: { color: tickC, font: { size: 11, family: 'Inter', weight: '500' } }, grid: { display: false } },
      },
    },
  });
}

function cmpEnsureDefaults(){
  const weeks = cmpWeeks();
  if(!weeks.length) return;
  if(!cmpFrom || !weeks.some(w => w.date === cmpFrom)) cmpFrom = weeks[Math.max(0, weeks.length - 53)].date;
  if(!cmpTo   || !weeks.some(w => w.date === cmpTo))   cmpTo   = weeks[weeks.length - 1].date;
}

function fillCompareSelects(){
  const f = document.getElementById('cmp-from'), t = document.getElementById('cmp-to');
  if(!f || !t) return;
  const opts = cmpWeeks().map(w => `<option value="${w.date}">${fmtDate(w.date)}</option>`).reverse().join('');
  f.innerHTML = opts; t.innerHTML = opts;
  f.value = cmpFrom; t.value = cmpTo;
}

function renderCompare(){
  const body = document.getElementById('cmp-body'), empty = document.getElementById('cmp-empty');
  const A = (cmpFrom && records.find(r => r.date === cmpFrom)) || null;
  const B = (cmpTo && records.find(r => r.date === cmpTo)) || null;
  if(!A || !B){ if(empty) empty.style.display = ''; if(body) body.hidden = true; return; }
  if(empty) empty.style.display = 'none';
  if(body) body.hidden = false;
  const thF = document.getElementById('cmp-th-from'), thT = document.getElementById('cmp-th-to');
  if(thF) thF.textContent = fmtDate(cmpFrom);
  if(thT) thT.textContent = fmtDate(cmpTo);
  // One-line story: reserves move + rupee move.
  const dRes = cmpDelta(B.total_usd, A.total_usd), pRes = cmpPct(B.total_usd, A.total_usd);
  const dFx  = cmpDelta(B.usd_inr, A.usd_inr);
  let sum = `Between <strong>${fmtDate(cmpFrom)}</strong> and <strong>${fmtDate(cmpTo)}</strong>`;
  if(dRes != null){
    sum += `, forex reserves ${dRes >= 0 ? 'rose' : 'fell'} by <strong>${fmt(Math.abs(dRes))} USD mn</strong>` +
      (pRes != null ? ` (${dRes >= 0 ? '+' : '−'}${Math.abs(pRes).toFixed(2)}%)` : '');
  } else {
    sum += ', reserves were not reported for both weeks';
  }
  if(dFx != null) sum += ` and the rupee ${dFx > 0 ? 'weakened' : dFx < 0 ? 'strengthened' : 'held'} ${fmt(Math.abs(dFx),2)} against the dollar`;
  const sumEl = document.getElementById('cmp-summary');
  if(sumEl) sumEl.innerHTML = sum + '.';
  // Metric cards.
  const grid = document.getElementById('cmp-grid');
  if(grid) grid.innerHTML = CMP_METRICS.map(m => {
    const d = cmpDelta(B[m.key], A[m.key]), p = cmpPct(B[m.key], A[m.key]);
    const dir = d == null ? '' : d >= 0 ? 'up' : 'dn';
    const arrow = d == null ? '' : d >= 0 ? '▲' : '▼';
    const pTxt = p == null ? '' : `<span class="pct">${p >= 0 ? '+' : ''}${p.toFixed(2)}%</span>`;
    let note = '';
    if(d != null && m.pct === 'fx') note = d > 0 ? 'rupee weaker' : d < 0 ? 'rupee stronger' : 'unchanged';
    return `<div class="mc">
      <div class="mc-label">${m.label}</div>
      <div class="mc-val">${fmt(B[m.key], m.dec)}${m.unit}</div>
      <div class="mc-sub">from ${fmt(A[m.key], m.dec)}${m.unit}</div>
      <div class="cmp-delta-big ${dir}">${d == null ? '-' : `${arrow} ${d >= 0 ? '+' : '−'}${fmt(Math.abs(d), m.dec)}${m.unit}`}${pTxt}</div>
      ${note ? `<div class="mc-sub">${note}</div>` : ''}
    </div>`;
  }).join('');
  // Side-by-side table.
  const tb = document.getElementById('cmp-tbody');
  if(tb) tb.innerHTML = CMP_METRICS.map(m => {
    const d = cmpDelta(B[m.key], A[m.key]), p = cmpPct(B[m.key], A[m.key]);
    const cls = d == null ? '' : d >= 0 ? 'up' : 'dn';
    return `<tr>
      <td class="date-cell">${m.label}</td>
      <td>${fmt(A[m.key], m.dec)}</td>
      <td>${fmt(B[m.key], m.dec)}</td>
      <td class="${cls}">${d == null ? '-' : `${d >= 0 ? '+' : '−'}${fmt(Math.abs(d), m.dec)}${m.unit}`}</td>
      <td class="${cls}">${p == null ? '-' : `${p >= 0 ? '+' : ''}${p.toFixed(2)}%`}</td>
    </tr>`;
  }).join('');
  renderCompareChart();
}

function onCompareChange(which){
  const f = document.getElementById('cmp-from'), t = document.getElementById('cmp-to');
  if(!f || !t) return false;
  if(which === 'from') cmpFrom = f.value; else cmpTo = t.value;
  renderCompare(); hashSave();
  return false;
}
function swapCompare(){
  const x = cmpFrom; cmpFrom = cmpTo; cmpTo = x;
  fillCompareSelects(); renderCompare(); hashSave();
  return false;
}
function quickCompare(back){
  const weeks = cmpWeeks();
  if(!weeks.length) return false;
  cmpTo = weeks[weeks.length - 1].date;
  cmpFrom = weeks[Math.max(0, weeks.length - 1 - back)].date;
  fillCompareSelects(); renderCompare(); hashSave();
  return false;
}
function dlCompareCSV(){
  const A = cmpFrom && records.find(r => r.date === cmpFrom), B = cmpTo && records.find(r => r.date === cmpTo);
  if(!A || !B) return;
  const header = 'metric,from_' + cmpFrom + ',to_' + cmpTo + ',change,change_pct';
  const rows = CMP_METRICS.map(m => {
    const d = cmpDelta(B[m.key], A[m.key]), p = cmpPct(B[m.key], A[m.key]);
    return [m.label, A[m.key] == null ? '' : A[m.key], B[m.key] == null ? '' : B[m.key],
      d == null ? '' : d.toFixed(m.dec || 2), p == null ? '' : p.toFixed(2)].join(',');
  });
  const csv = header + '\n' + rows.join('\n');
  const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'rbi-compare-' + cmpFrom + '-to-' + cmpTo + '.csv';
  document.body.appendChild(a); a.click(); document.body.removeChild(a);
  URL.revokeObjectURL(a.href);
}

/* The four markup actions this file owns (the Compare tab's buttons). They
   join the one ACTIONS list in app.js by reference, so each name is written
   once, beside the function it calls - never a second string to look up. */
registerActions({ quickCompare, swapCompare, dlCompareCSV, onCompareChange });
