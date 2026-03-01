'use strict';

async function loadTeamDropdown(leagueId, leagueDict, selectEl) {
  if (!selectEl || !leagueId) return;
  const managerList = await new Promise(r => getManagers(leagueId, r));
  if (!managerList.length) {
    selectEl.innerHTML = '<option value="">No managers found</option>';
    return;
  }
  const canonicalToRaw = {};
  managerList.forEach(rawManager => {
    const displayName = getManagerDisplayName(rawManager, leagueDict);
    const canonicalKey = getCanonicalManagerKey(displayName);
    if (!canonicalToRaw[canonicalKey]) {
      canonicalToRaw[canonicalKey] = { raw: [], displayName: getCanonicalManagerDisplayName(displayName) };
    }
    canonicalToRaw[canonicalKey].raw.push(rawManager);
  });
  const options = Object.entries(canonicalToRaw)
    .map(([key, { displayName }]) => ({ key, displayName }))
    .sort((a, b) => a.displayName.localeCompare(b.displayName));
  selectEl.innerHTML = '<option value="">Select a team...</option>' +
    options.map(o => `<option value="${(o.key || '').replace(/"/g, '&quot;')}">${o.displayName}</option>`).join('');
  selectEl._canonicalToRaw = canonicalToRaw;
}

async function renderTeamDashboard(leagueId, selectedManager, leagueSettingsMap, ownerIdToName, leagueLocalStorage, containerEl) {
  if (!containerEl || !leagueId || !selectedManager) {
    containerEl.innerHTML = '<p class="team-dashboard-empty">Select a team to view performance.</p>';
    return;
  }
  const selectEl = document.getElementById('team-select');
  const canonicalToRaw = selectEl?._canonicalToRaw || {};
  const entry = canonicalToRaw[selectedManager];
  const rawManagers = entry ? entry.raw : [selectedManager];
  const leagueDict = await getLeagueDict(leagueId, leagueLocalStorage, ownerIdToName);
  containerEl.innerHTML = '<p class="team-dashboard-loading">Loading...</p>';

  const yearList = Object.keys(leagueSettingsMap || {})
    .map(Number)
    .filter(y => !isNaN(y) && leagueSettingsMap[y])
    .sort((a, b) => a - b);

  const champResults = await Promise.all(
    yearList.map(y => new Promise(res => getChampion(leagueId, y, leagueSettingsMap[y], c => res(c))))
  );
  const championships = champResults.filter(c => c && rawManagers.includes(c.manager)).length;

  const [records, pointsData, placements, allManagers, leagueData, mostDrafted, mostAdded, mostDropped] = await Promise.all([
    mergeRecords(leagueId, rawManagers),
    mergePoints(leagueId, rawManagers),
    new Promise(r => getManagerPlacementByYear(leagueId, rawManagers, leagueSettingsMap, r)),
    new Promise(r => getManagers(leagueId, r)),
    getLeagueData(leagueId),
    getMostDraftedByTeam(leagueId, rawManagers, 10),
    getMostAddedByTeam(leagueId, rawManagers, 10),
    getMostDroppedByTeam(leagueId, rawManagers, 10)
  ]);

  const topPlayers = getTopPlayersForTeam(leagueData.history, rawManagers, 10);

  const h2hRows = [];
  const otherManagers = [...new Set(allManagers)].filter(m => !rawManagers.includes(m));
  for (const vs of otherManagers) {
    const h2h = await new Promise(res =>
      getHeadToHeadRecord(leagueId, rawManagers, vs, res)
    );
    const vsDisplay = getManagerDisplayName(vs, leagueDict);
    if (h2h.wins + h2h.losses + h2h.ties > 0) {
      h2hRows.push({
        opponent: vsDisplay,
        wins: h2h.wins,
        losses: h2h.losses,
        ties: h2h.ties,
        winPct: h2h.winPct
      });
    }
  }
  h2hRows.sort((a, b) => b.wins - a.wins || b.winPct - a.winPct);

  const wins = records.wins;
  const losses = records.losses;
  const ties = records.ties;
  const pfPerGame = pointsData.numGames > 0 ? pointsData.total / pointsData.numGames : 0;

  let html = '<div class="team-dashboard">';
  html += '<section class="kpi-section">';
  html += `<div class="kpi-card"><span class="kpi-value">${championships}</span><span class="kpi-label">Championships</span></div>`;
  html += `<div class="kpi-card"><span class="kpi-value">${wins}-${losses}${ties ? '-' + ties : ''}</span><span class="kpi-label">W-L${ties ? '-T' : ''}</span></div>`;
  html += `<div class="kpi-card"><span class="kpi-value">${formatNum(pfPerGame)}</span><span class="kpi-label">PF/G</span></div>`;
  html += '</section>';

  html += '<section class="h2h-section"><h4>Head-to-Head</h4>';
  if (h2hRows.length === 0) {
    html += '<p class="team-dashboard-empty">No head-to-head data.</p>';
  } else {
    html += '<table class="h2h-table"><tr class="leader-header"><th>Opponent</th><th>W</th><th>L</th><th>T</th><th>Win%</th></tr>';
    h2hRows.forEach((row, i) => {
      const rowClass = i % 2 === 0 ? 'odd' : 'even';
      html += `<tr class="${rowClass}"><td>${row.opponent}</td><td class="center">${row.wins}</td><td class="center">${row.losses}</td><td class="center">${row.ties}</td><td class="center">${row.winPct.toFixed(1)}%</td></tr>`;
    });
    html += '</table>';
  }
  html += '</section>';

  html += '<section class="placement-section"><h4>Season Placement</h4>';
  if (placements.length === 0) {
    html += '<p class="team-dashboard-empty">No placement data.</p>';
  } else {
    const maxPlace = Math.max(...placements.map(p => p.place));
    const suffix = (n) => { const d = n % 10; if (d === 1 && n !== 11) return 'st'; if (d === 2 && n !== 12) return 'nd'; if (d === 3 && n !== 13) return 'rd'; return 'th'; };
    html += '<div class="placement-chart-vertical">';
    html += '<div class="placement-y-axis"><span class="placement-y-top">1</span><span class="placement-y-bottom">' + maxPlace + '</span></div>';
    html += '<div class="placement-bars-container">';
    placements.forEach(p => {
      const pct = maxPlace > 0 ? ((maxPlace - p.place + 1) / maxPlace * 100) : 0;
      html += `<div class="placement-bar-col" title="${p.year}: ${p.place}${suffix(p.place)}"><span class="placement-place-label">${p.place}${suffix(p.place)}</span><div class="placement-bar-wrap"><div class="placement-bar" style="height:${pct}%"></div></div><span class="placement-label">${p.year}</span></div>`;
    });
    html += '</div></div>';
  }
  html += '</section>';

  html += '<section class="top-players-section"><h4>Top 10 Players (Most Games)</h4>';
  if (topPlayers.length === 0) {
    html += '<p class="team-dashboard-empty">No player history available. Run Update to fetch boxscore data (2019+ seasons).</p>';
  } else {
    html += '<table class="top-players-table"><tr class="leader-header"><th>Player</th><th>Pos</th><th>Games</th><th>Points</th></tr>';
    topPlayers.forEach((row, i) => {
      const rowClass = i % 2 === 0 ? 'odd' : 'even';
      html += `<tr class="${rowClass}"><td>${row.player}</td><td class="center">${row.position || '—'}</td><td class="center">${row.games}</td><td class="center">${formatNum(row.points)}</td></tr>`;
    });
    html += '</table>';
  }
  html += '</section>';

  const renderCountTable = (rows, emptyMsg, colLabel) => {
    if (!rows.length) return `<p class="team-dashboard-empty">${emptyMsg}</p>`;
    let t = '<table class="top-players-table"><tr class="leader-header"><th>Player</th><th class="center">' + colLabel + '</th></tr>';
    rows.forEach((row, i) => {
      const rowClass = i % 2 === 0 ? 'odd' : 'even';
      t += `<tr class="${rowClass}"><td>${row.player}</td><td class="center">${row.count}</td></tr>`;
    });
    return t + '</table>';
  };
  html += '<section class="top-players-section"><h4>Most Drafted</h4>';
  html += renderCountTable(mostDrafted, 'No draft data. Run Update to fetch draft history.', 'Times Drafted');
  html += '</section>';
  html += '<section class="top-players-section"><h4>Most Added</h4>';
  html += renderCountTable(mostAdded, 'No transaction data. Run Update to fetch adds/drops (2019+).', 'Times Added');
  html += '</section>';
  html += '<section class="top-players-section"><h4>Most Dropped</h4>';
  html += renderCountTable(mostDropped, 'No transaction data. Run Update to fetch adds/drops (2019+).', 'Times Dropped');
  html += '</section></div>';

  containerEl.innerHTML = html;
}

function getTopPlayersForTeam(history, rawManagers, limit = 10) {
  if (!history || !history.length || !rawManagers?.length) return [];
  const byPlayer = {};
  history
    .filter(h => rawManagers.includes(h.manager))
    .forEach(h => {
      const key = (h.player || '').trim() || 'Unknown';
      if (!byPlayer[key]) {
        byPlayer[key] = { player: key, position: h.playerPosition, games: 0, points: 0 };
      }
      byPlayer[key].games += 1;
      byPlayer[key].points += parseFloat(h.score) || 0;
    });
  return Object.values(byPlayer)
    .sort((a, b) => b.games - a.games || b.points - a.points)
    .slice(0, limit);
}

async function getLeagueDict(leagueId, leagueLocalStorage, ownerIdToName) {
  const response = await chrome.storage.sync.get(['league-' + leagueId]);
  const syncData = response['league-' + leagueId] || {};
  return { ...(leagueLocalStorage || {}), ...syncData, ownerIdToName: ownerIdToName || {} };
}

async function mergeRecords(leagueId, rawManagers) {
  let wins = 0, losses = 0, ties = 0;
  for (const m of rawManagers) {
    const r = await new Promise(res => getRecord(leagueId, m, res));
    wins += r.wins;
    losses += r.losses;
    ties += r.ties;
  }
  return { wins, losses, ties };
}

async function mergePoints(leagueId, rawManagers) {
  let total = 0;
  const { matchups } = await getLeagueData(leagueId);
  const numGames = matchups.filter(m => rawManagers.includes(m.manager)).length;
  for (const m of rawManagers) {
    const p = await new Promise(res => getPoints(leagueId, m, res));
    total += p.total;
  }
  return { total, numGames };
}
