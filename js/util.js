'use strict';

async function fetchLeagueApi(url) {
  const res = await fetch(url, { credentials: 'include' });
  if (!res.ok) throw new Error('API request failed: ' + res.status);
  const text = await res.text();
  if (!text.trim().startsWith('{') && !text.trim().startsWith('[')) {
    throw new Error('ESPN returned an unexpected response. Make sure you\'re logged into ESPN Fantasy.');
  }
  return JSON.parse(text);
}

async function getLeagueSettings(yearList, leagueId) {
  const leagueSettingsMap = {};
  await Promise.all(yearList.map(async (year) => {
    let url;
    if (year === currentYear) {
      url = `https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/seasons/${year}/segments/0/leagues/${leagueId}?view=mLiveScoring&view=mMatchupScore&view=mRoster&view=mSettings&view=mStandings&view=mStatus&view=mTeam&view=modular&view=mNav`;
    } else if (year < 2018) {
      url = `https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/leagueHistory/${leagueId}?view=mLiveScoring&view=mMatchupScore&view=mRoster&view=mSettings&view=mStandings&view=mStatus&view=mTeam&view=modular&view=mNav&seasonId=${year}`;
    } else {
      url = `https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/seasons/${year}/segments/0/leagues/${leagueId}?view=mSettings&view=mTeam&view=modular&view=mNav`;
    }
    const data = await fetchLeagueApi(url);
    leagueSettingsMap[year] = (year < 2018) ? data[0].settings : data.settings;
  }));
  return leagueSettingsMap;
}

const getPowerRankingWeekNameDisplay = (currentWeek, finalRegSeasonGame, champGame) => {
  if (currentWeek == 1) return 'Preseason';
  if (currentWeek <= (finalRegSeasonGame + 1)) return 'Week ' + (currentWeek - 1);
  const titles = { 3: 'Round of 32', 2: 'Round of 16', 1: 'Quarterfinals', 0: 'Semifinal' };
  return titles[champGame - currentWeek] || 'Championship';
};

async function getSacko(leagueId, year, leagueSettings, callback) {
  const response = await chrome.storage.sync.get(['league-' + leagueId]);
  const leagueDict = response['league-' + leagueId];
  const sackoMap = (leagueDict && leagueDict.sackoMap) ? leagueDict.sackoMap : {};
  if (sackoMap[year]) {
    callback({ manager: sackoMap[year], count: 0, score: 0, gamesPlayed: 17 });
    return;
  }
  const { matchups } = await getLeagueData(leagueId);
  const regSeason = matchups.filter(m => m.year === year && m.week <= leagueSettings.scheduleSettings.matchupPeriodCount);
  const ownerMap = {};
  regSeason.forEach(row => {
    let count = row.winLoss === 1 ? 1 : (row.winLoss === 3 ? 0.5 : 0);
    if (row.manager in ownerMap) {
      ownerMap[row.manager].count += count;
      ownerMap[row.manager].score += parseFloat(row.score);
      ownerMap[row.manager].gamesPlayed += 1;
    } else {
      ownerMap[row.manager] = { manager: row.manager, count, score: parseFloat(row.score), gamesPlayed: 1 };
    }
  });
  let sacko = { count: 9999, score: 9999, gamesPlayed: 13, manager: 'Sacko' };
  for (const owner in ownerMap) {
    if (ownerMap[owner].gamesPlayed === leagueSettings.scheduleSettings.matchupPeriodCount &&
        (ownerMap[owner].count < sacko.count || (ownerMap[owner].count === sacko.count && ownerMap[owner].score < sacko.score))) {
      sacko = ownerMap[owner];
    }
  }
  callback(sacko);
}

async function getChampion(leagueId, year, leagueSettings, callback) {
  const { matchups } = await getLeagueData(leagueId);
  const matchupPeriods = Object.keys(leagueSettings.scheduleSettings.matchupPeriods);
  const champWeek = matchupPeriods[matchupPeriods.length - 1];
  const yearNum = Number(year);
  const champ = matchups.find(m =>
    (m.year == year || m.year == yearNum) &&
    m.week == champWeek && m.winLoss === 1 && !m.isThirdPlaceGame && m.isChampionship
  );
  callback(champ || null);
}

async function didAppearInPlayoffs(leagueId, manager, year, leagueSettings, callback) {
  const { matchups } = await getLeagueData(leagueId);
  const playoffCount = leagueSettings.scheduleSettings.matchupPeriodCount;
  const found = matchups.some(m => m.manager === manager && m.year === year && m.week > playoffCount && !m.isLosersBacketGame);
  callback(found ? 1 : 0);
}

async function getPoints(leagueId, manager, callback) {
  const { matchups } = await getLeagueData(leagueId);
  const managerMatchups = matchups.filter(m => m.manager === manager);
  const scoreSum = managerMatchups.reduce((s, m) => s + parseFloat(m.score || 0), 0);
  const pointDiffSum = managerMatchups.reduce((s, m) => s + parseFloat(m.pointDiff || 0), 0);
  const paSum = managerMatchups.reduce((s, m) => s + (parseFloat(m.matchupTotal || 0) - parseFloat(m.score || 0)), 0);
  const seasonsPlayed = new Set(managerMatchups.map(m => m.year)).size;
  const numGame = managerMatchups.length;
  callback({
    total: scoreSum,
    pointDiff: pointDiffSum,
    pointsPer: numGame > 0 ? scoreSum / numGame : 0,
    pointsAgainst: paSum,
    seasonsPlayed
  });
}

async function getManagers(leagueId, callback) {
  const { matchups } = await getLeagueData(leagueId);
  const managerList = [...new Set(matchups.map(m => m.manager))];
  callback(managerList);
}

async function getManagersForYear(leagueId, year, callback) {
  const { matchups } = await getLeagueData(leagueId);
  const managerList = [...new Set(matchups.filter(m => m.year === year).map(m => m.manager))];
  callback(managerList);
}

async function getRecord(leagueId, manager, callback) {
  const { matchups } = await getLeagueData(leagueId);
  const managerMatchups = matchups.filter(m => m.manager === manager).sort((a, b) => (a.year - b.year) || (a.week - b.week));
  let wins = 0, losses = 0, ties = 0;
  managerMatchups.forEach(g => {
    if (g.winLoss === 1) wins++; else if (g.winLoss === 2) losses++; else ties++;
  });
  const total = wins + losses + ties;
  const winPercentage = total === 0 ? 0 : ((wins + 0.5 * ties) * 100 / total);
  callback({ manager, wins, losses, ties, winPercentage });
}

async function getRecords(leagueId, managerList, callback) {
  const records = [];
  for (let i = 0; i < managerList.length; i++) {
    await new Promise(resolve => getRecord(leagueId, managerList[i], (record) => {
      records.push(record);
      resolve();
    }));
  }
  records.sort((a, b) => b.winPercentage - a.winPercentage);
  callback(records);
}

async function getSackos(leagueId, yearsActive, leagueSettingsMap, callback) {
  const sackos = [];
  for (const year of yearsActive) {
    await new Promise(r => getSacko(leagueId, year, leagueSettingsMap[year], s => { sackos.push(s); r(); }));
  }
  callback(sackos);
}

async function getChampionships(leagueId, yearsActive, leagueSettingsMap, callback) {
  const champions = [];
  for (const year of yearsActive) {
    await new Promise(r => getChampion(leagueId, year, leagueSettingsMap[year], c => { champions.push(c); r(); }));
  }
  callback(champions);
}

async function getAllManagersPlayoffAppearences(leagueId, managerList, yearsActive, leagueSettingsMap, callback) {
  const playoffApps = {};
  managerList.forEach(m => { playoffApps[m] = 0; });
  for (const manager of managerList) {
    for (const year of yearsActive) {
      await new Promise(r => didAppearInPlayoffs(leagueId, manager, year, leagueSettingsMap[year], (n) => {
        playoffApps[manager] += n;
        r();
      }));
    }
  }
  callback(playoffApps);
}

async function getAllManagersPoints(leagueId, managerList, callback) {
  const pointsScored = {};
  for (const manager of managerList) {
    await new Promise(r => getPoints(leagueId, manager, p => { pointsScored[manager] = p; r(); }));
  }
  callback(pointsScored);
}

async function getMostDraftedByTeam(leagueId, rawManagers, limit = 10) {
  const { drafts } = await getLeagueData(leagueId);
  if (!drafts?.length || !rawManagers?.length) return [];
  const list = Array.isArray(rawManagers) ? rawManagers : [rawManagers];
  const byPlayer = {};
  drafts
    .filter(d => list.includes(d.manager))
    .forEach(d => {
      const key = (d.player || '').trim() || 'Unknown';
      byPlayer[key] = (byPlayer[key] || 0) + 1;
    });
  return Object.entries(byPlayer)
    .map(([player, count]) => ({ player, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, limit);
}

async function getMostAddedByTeam(leagueId, rawManagers, limit = 10) {
  const { transactions } = await getLeagueData(leagueId);
  if (!transactions?.length || !rawManagers?.length) return [];
  const list = Array.isArray(rawManagers) ? rawManagers : [rawManagers];
  const byPlayer = {};
  transactions
    .filter(t => list.includes(t.manager) && (t.type || '').toUpperCase() === 'ADD')
    .forEach(t => {
      const key = (t.player || '').trim() || 'Unknown';
      byPlayer[key] = (byPlayer[key] || 0) + 1;
    });
  return Object.entries(byPlayer)
    .map(([player, count]) => ({ player, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, limit);
}

async function getMostDroppedByTeam(leagueId, rawManagers, limit = 10) {
  const { transactions } = await getLeagueData(leagueId);
  if (!transactions?.length || !rawManagers?.length) return [];
  const list = Array.isArray(rawManagers) ? rawManagers : [rawManagers];
  const byPlayer = {};
  transactions
    .filter(t => list.includes(t.manager) && (t.type || '').toUpperCase() === 'DROP')
    .forEach(t => {
      const key = (t.player || '').trim() || 'Unknown';
      byPlayer[key] = (byPlayer[key] || 0) + 1;
    });
  return Object.entries(byPlayer)
    .map(([player, count]) => ({ player, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, limit);
}

// Trades: filter transactions where transactionType is trade-related, group by year/week/manager, sorted most recent first
// ESPN uses TRADE_ACCEPT, TRADE_UPHOLD (not plain TRADE). Handles ADD/DROP and TRADED item types.
const TRADE_TX_TYPES = new Set(['TRADE', 'TRADE_ACCEPT', 'TRADE_UPHOLD']);
async function getTradesForDisplay(leagueId, debugLogFn) {
  const log = debugLogFn || (() => {});
  const { transactions } = await getLeagueData(leagueId);
  if (!transactions?.length) return [];
  const tradeItems = transactions.filter(t => TRADE_TX_TYPES.has((t.transactionType || '').toUpperCase()));
  if (!tradeItems.length) return [];
  const withTopicId = tradeItems.filter(t => t.topicId).length;
  log('getTradesForDisplay input', { totalTransactions: transactions.length, tradeItems: tradeItems.length, withTopicId, sample: tradeItems.slice(0, 3).map(t => ({ manager: t.manager, player: t.player, year: t.year, week: t.week, topicId: t.topicId, type: t.type })) });
  // Use topicId when present so each trade is a separate row (same manager, same week, different trades)
  const groupKey = (t) => t.topicId
    ? `${t.year}-${t.week}-${t.topicId}-${(t.manager || '').trim()}`
    : `${t.year}-${t.week}-${(t.manager || '').trim()}`;
  const topicKey = (t) => t.topicId ? `${t.year}-${t.week}-${t.topicId}` : `${t.year}-${t.week}`;
  const groups = new Map();
  const groupMeta = new Map(); // key -> { topicKey }
  for (const t of tradeItems) {
    const key = groupKey(t);
    if (!groups.has(key)) {
      groups.set(key, { year: t.year, week: t.week, manager: t.manager || 'Unknown', added: [], dropped: [], traded: [], topicId: t.topicId ?? null });
      groupMeta.set(key, { topicKey: topicKey(t) });
    }
    const g = groups.get(key);
    const label = `${(t.player || 'Unknown').trim()} (${t.playerPosition || '?'})`;
    const typeUp = (t.type || '').toUpperCase();
    if (typeUp === 'ADD') g.added.push(label);
    else if (typeUp === 'DROP') g.dropped.push(label);
    else if (typeUp === 'TRADED') g.traded.push(label);
    else g.traded.push(label);  // unknown trade item type = player traded away
  }
  // For TRADED-only trades: "gave up" = traded away; "got" = other managers' TRADED players in same trade (same topicId when present)
  const byTopic = new Map();
  for (const [key, g] of groups) {
    const tk = groupMeta.get(key).topicKey;
    if (!byTopic.has(tk)) byTopic.set(tk, []);
    byTopic.get(tk).push(g);
  }
  for (const topicGroups of byTopic.values()) {
    for (const g of topicGroups) {
      if (g.traded.length && g.added.length === 0 && g.dropped.length === 0) {
        g.dropped = g.traded;
        const others = topicGroups.filter(x => x !== g);
        g.added = others.flatMap(x => x.traded);
      }
    }
  }
  const rows = Array.from(groups.values());
  rows.sort((a, b) => {
    if (a.year !== b.year) return b.year - a.year;
    return b.week - a.week;
  });
  log('getTradesForDisplay output', { rowCount: rows.length, sample: rows.slice(0, 2).map(r => ({ year: r.year, week: r.week, manager: r.manager, gaveUp: r.dropped?.length, got: r.added?.length })) });
  return rows;
}

async function getHeadToHeadRecord(leagueId, manager, vsManager, callback) {
  const subjectList = Array.isArray(manager) ? manager : [manager];
  const { matchups } = await getLeagueData(leagueId);
  const h2h = matchups.filter(m =>
    subjectList.includes(m.manager) && m.vs === vsManager
  );
  let wins = 0, losses = 0, ties = 0;
  h2h.forEach(g => {
    if (g.winLoss === 1) wins++;
    else if (g.winLoss === 2) losses++;
    else ties++;
  });
  const total = wins + losses + ties;
  const winPct = total === 0 ? 0 : ((wins + 0.5 * ties) * 100 / total);
  callback({ wins, losses, ties, winPct });
}

async function getManagerPlacementByYear(leagueId, manager, leagueSettingsMap, callback) {
  const subjectList = Array.isArray(manager) ? manager : [manager];
  const { matchups } = await getLeagueData(leagueId);
  const yearList = Object.keys(leagueSettingsMap || {}).map(Number).filter(y => !isNaN(y) && leagueSettingsMap[y]);
  const placements = [];
  for (const year of yearList) {
    const settings = leagueSettingsMap[year];
    if (!settings) continue;
    const periodCount = settings?.scheduleSettings?.matchupPeriodCount ?? null;
    if (periodCount == null) continue;
    const yearMatch = (y) => (y == year || y == Number(year));
    const regSeason = matchups.filter(m =>
      yearMatch(m.year) && m.week <= periodCount && subjectList.includes(m.manager)
    );
    if (!regSeason.length) continue;
    const matchupPeriods = Object.keys(settings.scheduleSettings?.matchupPeriods || {});
    const champWeek = matchupPeriods[matchupPeriods.length - 1];
    const champMatchup = matchups.find(m =>
      yearMatch(m.year) && m.week == champWeek && m.isChampionship && !m.isThirdPlaceGame
    );
    const subjectInChamp = champMatchup && (subjectList.includes(champMatchup.manager) || subjectList.includes(champMatchup.vs));
    if (subjectInChamp) {
      const isWinner = (champMatchup.manager && subjectList.includes(champMatchup.manager) && champMatchup.winLoss === 1) ||
        (champMatchup.vs && subjectList.includes(champMatchup.vs) && champMatchup.winLoss === 2);
      const place = isWinner ? 1 : 2;
      placements.push({ year, place, isPlayoff: true });
      continue;
    }
    const regSeasonAll = matchups.filter(m => yearMatch(m.year) && m.week <= periodCount);
    const ownerMap = {};
    regSeasonAll.forEach(row => {
      const count = row.winLoss === 1 ? 1 : (row.winLoss === 3 ? 0.5 : 0);
      if (!(row.manager in ownerMap)) {
        ownerMap[row.manager] = { wins: 0, score: 0 };
      }
      ownerMap[row.manager].wins += count;
      ownerMap[row.manager].score += parseFloat(row.score || 0);
    });
    const sorted = Object.entries(ownerMap)
      .map(([m, o]) => ({ manager: m, wins: o.wins, score: o.score }))
      .sort((a, b) => (b.wins - a.wins) || (b.score - a.score));
    const subjectWins = regSeason.reduce((s, r) => s + (r.winLoss === 1 ? 1 : r.winLoss === 3 ? 0.5 : 0), 0);
    const subjectScore = regSeason.reduce((s, r) => s + parseFloat(r.score || 0), 0);
    let rank = 1;
    for (const r of sorted) {
      if (subjectList.includes(r.manager)) break;
      if (r.wins > subjectWins || (r.wins === subjectWins && r.score > subjectScore)) rank++;
    }
    const inPlayoffs = matchups.some(m =>
      yearMatch(m.year) && m.week > periodCount && !m.isLosersBacketGame && subjectList.includes(m.manager)
    );
    if (inPlayoffs && !subjectInChamp) {
      let thirdPlaceGame = matchups.find(m =>
        yearMatch(m.year) && m.week == champWeek && m.isThirdPlaceGame
      );
      if (!thirdPlaceGame) {
        const semifinalWeek = periodCount + 1;
        const semifinalLosers = matchups
          .filter(m => yearMatch(m.year) && m.week == semifinalWeek && !m.isLosersBacketGame && m.winLoss === 2)
          .map(m => m.manager);
        thirdPlaceGame = matchups.find(m =>
          yearMatch(m.year) && m.week == champWeek &&
          semifinalLosers.includes(m.manager) && semifinalLosers.includes(m.vs)
        );
      }
      let place = 4;
      if (thirdPlaceGame) {
        const wonThirdPlace = (thirdPlaceGame.manager && subjectList.includes(thirdPlaceGame.manager) && thirdPlaceGame.winLoss === 1) ||
          (thirdPlaceGame.vs && subjectList.includes(thirdPlaceGame.vs) && thirdPlaceGame.winLoss === 2);
        place = wonThirdPlace ? 3 : 4;
      } else {
        const semifinalWeek = periodCount + 1;
        const semis = matchups.filter(m => yearMatch(m.year) && m.week == semifinalWeek && !m.isLosersBacketGame);
        const lostInSemis = semis.some(s => subjectList.includes(s.manager) && s.winLoss === 2);
        place = lostInSemis ? 4 : 3;
      }
      placements.push({ year, place, isPlayoff: true });
    } else {
      placements.push({ year, place: rank, isPlayoff: false });
    }
  }
  placements.sort((a, b) => a.year - b.year);
  callback(placements);
}

const yearRangeGenerator = (start, end) => [...Array(1 + end - start).keys()].map(v => start + v);

const getSackoNumber = (manager, sackos) => sackos.filter(s => s.manager === manager).length;

const getChampionshipNumber = (manager, championships) => championships.filter(c => c && c.manager === manager).length;

const mergeDataIntoRecords = (records, sackos, champions, playoffApps, points) => {
  records.forEach(record => {
    record.sackos = getSackoNumber(record.manager, sackos);
    record.championships = getChampionshipNumber(record.manager, champions);
    record.playoffApps = playoffApps[record.manager];
    record.pointsScored = points[record.manager].total;
    record.pointsPer = points[record.manager].pointsPer;
    record.pointDiff = points[record.manager].pointDiff;
  });
  return records;
};

const getManagerDisplayName = (manager, leagueDict) => {
  if (!manager) return manager;
  const managerMap = leagueDict?.managerMap || {};
  const ownerIdToName = leagueDict?.ownerIdToName || {};
  let displayName = managerMap[manager] || null;
  if (!displayName) {
    const id = typeof manager === 'string' ? manager.replace(/[{}]/g, '') : manager;
    if (ownerIdToName[manager] || ownerIdToName[id]) displayName = ownerIdToName[manager] || ownerIdToName[id];
    else if (typeof manager === 'string' && /^[0-9a-fA-F-]{36}$/.test(id)) displayName = 'Unknown';
    else displayName = manager;
  }
  return getCanonicalManagerDisplayName(displayName);
};

const MANAGER_ALIASES = {
  'jonathon marsh': 'Jon Marsh',
  'jonathan marsh': 'Jon Marsh',
  'neal raj ghuman': 'Matt Marsh'
};

// Strip ESPN league-manager asterisk and similar suffixes so "Erik Wood*" and "Erik Wood" merge
const normalizeManagerForCanonical = (name) => {
  if (!name || typeof name !== 'string') return name;
  return name.trim().replace(/\s*\*+\s*/g, ' ').replace(/\s+/g, ' ').trim();
};

const getCanonicalManagerKey = (displayName) => {
  if (!displayName || typeof displayName !== 'string') return displayName;
  const normalized = normalizeManagerForCanonical(displayName);
  const key = normalized.toLowerCase();
  return MANAGER_ALIASES[key] ? MANAGER_ALIASES[key].toLowerCase() : key;
};

const toTitleCase = (str) => {
  if (!str || typeof str !== 'string') return str;
  return str.trim().toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
};

const getCanonicalManagerDisplayName = (displayName) => {
  if (!displayName || typeof displayName !== 'string') return displayName;
  const normalized = normalizeManagerForCanonical(displayName);
  const key = normalized.toLowerCase();
  const resolved = MANAGER_ALIASES[key] || normalized;
  return toTitleCase(resolved);
};

const canonicalizeManagerForStorage = (name) => {
  if (!name || typeof name !== 'string') return name;
  const id = String(name).replace(/[{}]/g, '');
  if (/^[0-9a-fA-F-]{36}$/.test(id)) return name;
  return getCanonicalManagerDisplayName(name);
};

const formatNum = (n) => {
  if (n == null || n === '' || isNaN(n)) return '—';
  const num = Number(n);
  const str = num % 1 === 0 ? String(Math.round(num)) : parseFloat(n).toFixed(1);
  return str.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
};

async function getAllTimeTeamPerformance(leagueId, leagueSettingsMap, ownerIdToName, leagueLocalStorage, callback) {
  const response = await chrome.storage.sync.get(['league-' + leagueId]);
  const syncData = response['league-' + leagueId] || {};
  const leagueDict = { ...(leagueLocalStorage || {}), ...syncData, ownerIdToName: ownerIdToName || {} };
  const managerList = await new Promise(r => getManagers(leagueId, r));
  if (!managerList.length) {
    callback(generateTeamPerformanceHTML([], leagueDict));
    return;
  }
  const yearList = Object.keys(leagueSettingsMap || {})
    .map(Number)
    .filter(y => !isNaN(y) && leagueSettingsMap[y]);
  const [records, champions, sackos, points, { matchups }] = await Promise.all([
    new Promise(r => getRecords(leagueId, managerList, r)),
    new Promise(r => getChampionships(leagueId, yearList, leagueSettingsMap, r)),
    new Promise(r => getSackos(leagueId, yearList, leagueSettingsMap, r)),
    new Promise(r => getAllManagersPoints(leagueId, managerList, r)),
    getLeagueData(leagueId)
  ]);
  const champCount = (m) => champions.filter(c => c && c.manager === m).length;
  const sackoCount = (m) => sackos.filter(s => s && s.manager === m).length;
  const canonicalToRaw = {};
  managerList.forEach(rawManager => {
    const displayName = getManagerDisplayName(rawManager, leagueDict);
    const canonicalKey = getCanonicalManagerKey(displayName);
    if (!canonicalToRaw[canonicalKey]) canonicalToRaw[canonicalKey] = { raw: [], displayName: getCanonicalManagerDisplayName(displayName) };
    canonicalToRaw[canonicalKey].raw.push(rawManager);
  });
  const rows = [];
  for (const canonicalKey of Object.keys(canonicalToRaw).sort((a, b) => canonicalToRaw[a].displayName.localeCompare(canonicalToRaw[b].displayName))) {
    const { raw: rawManagers, displayName: canonicalDisplayName } = canonicalToRaw[canonicalKey];
    const mergedRecords = rawManagers.map(m => records.find(r => r.manager === m)).filter(Boolean);
    const wins = mergedRecords.reduce((s, r) => s + (r?.wins || 0), 0);
    const losses = mergedRecords.reduce((s, r) => s + (r?.losses || 0), 0);
    const championships = rawManagers.reduce((s, m) => s + champCount(m), 0);
    const lastPlace = rawManagers.reduce((s, m) => s + sackoCount(m), 0);
    const pf = rawManagers.reduce((s, m) => s + ((points[m] || {}).total || 0), 0);
    const pa = rawManagers.reduce((s, m) => s + ((points[m] || {}).pointsAgainst || 0), 0);
    const numGames = matchups.filter(m => rawManagers.includes(m.manager)).length || 1;
    rows.push({
      manager: rawManagers.length > 1 ? canonicalDisplayName : rawManagers[0],
      championships,
      lastPlace,
      wins,
      losses,
      pf,
      pa,
      pfPerGame: numGames > 0 ? pf / numGames : 0,
      paPerGame: numGames > 0 ? pa / numGames : 0
    });
  }
  rows.sort((a, b) => (b.championships - a.championships) || (b.wins - a.wins));
  callback(generateTeamPerformanceHTML(rows, leagueDict));
}

function generateTeamPerformanceHTML(rows, leagueDict) {
  const name = (m) => getManagerDisplayName(m, leagueDict);
  let html = "<div id='teamPerformance'><table><tr><th colspan='10'><h3>All Time Team Performance</h3></th></tr>";
  html += "<tr class='leader-header'><td><b>#</b></td><td><b>Manager</b></td><td><b>&#127942;</b></td><td><b>Sacko</b></td><td><b>W</b></td><td><b>L</b></td><td><b>PF</b></td><td><b>PA</b></td><td><b>PF/G</b></td><td><b>PA/G</b></td></tr>";
  const formatInt = (n) => (n == null || n === '' || isNaN(n)) ? '—' : String(Math.round(Number(n))).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  rows.forEach((row, i) => {
    const rowClass = i % 2 === 0 ? 'odd' : 'even';
    html += `<tr class='${rowClass}'><td class='center'>${i + 1}</td><td>${name(row.manager)}</td><td class='center'>${row.championships}</td><td class='center'>${row.lastPlace}</td><td class='center'>${row.wins}</td><td class='center'>${row.losses}</td><td class='center'>${formatInt(row.pf)}</td><td class='center'>${formatInt(row.pa)}</td><td class='center'>${formatNum(row.pfPerGame)}</td><td class='center'>${formatNum(row.paPerGame)}</td></tr>`;
  });
  html += '</table></div>';
  return html;
}

const getAllTimeLeaderBoard = (recordArray, leagueSettings, callback) => {
  chrome.storage.sync.get(['league-' + leagueId], (response) => {
    const leagueDict = response['league-' + leagueId] || {};
    let thresholdReached = leagueDict.hideAverageLine;
    const lastPlaceName = (leagueDict.lastPlaceName) ? leagueDict.lastPlaceName : 'Sackos';
    let resultString = "<div id='winLeaders'><table class='win-leader-table' cellspacing='2'>";
    resultString += "<tr><th colspan='12'><h3>All Time Leader Board</h3></th></tr>";
    resultString += `<tr class='leader-header'><td><b></b></td><td><b>Holder</b></td><td><b>Wins</b></td><td><b>Losses</b></td><td><b>Ties</b></td><td><b>Win %</b></td><td><b>Points</b></td><td><b>PPG</b></td><td><b>Diff</b></td><td><b>Titles</b></td><td><b>${lastPlaceName}</b></td><td><b>Pl App</b></td></tr>`;
    for (let i = 0; i < recordArray.length; i++) {
      let trophyString = '', sackoString = '';
      let managerName = (leagueDict.managerMap && leagueDict.managerMap[recordArray[i].manager]) ? leagueDict.managerMap[recordArray[i].manager] : recordArray[i].manager;
      let pointDiff = (recordArray[i].pointDiff > 0) ? "+" + recordArray[i].pointDiff.toFixed(1) : recordArray[i].pointDiff.toFixed(1);
      if (recordArray[i].sackos > 0) {
        sackoString = leagueDict.areIconsCollapsed && recordArray[i].sackos > 1
          ? '<svg aria-hidden="true" data-prefix="fas" data-icon="poo" height="12px" class="svg-inline--fa fa-poo fa-w-16" role="img" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><path fill="#8b4513" d="M451.4 369.1C468.7 356 480 335.4 480 312c0-39.8-32.2-72-72-72h-14.1c13.4-11.7 22.1-28.8 22.1-48 0-35.3-28.7-64-64-64h-5.9c3.6-10.1 5.9-20.7 5.9-32 0-53-43-96-96-96-5.2 0-10.2.7-15.1 1.5C250.3 14.6 256 30.6 256 48c0 44.2-35.8 80-80 80h-16c-35.3 0-64 28.7-64 64 0 19.2 8.7 36.3 22.1 48H104c-39.8 0-72 32.2-72 72 0 23.4 11.3 44 28.6 57.1C26.3 374.6 0 404.1 0 440c0 39.8 32.2 72 72 72h368c39.8 0 72-32.2 72-72 0-35.9-26.3-65.4-60.6-70.9zM192 256c17.7 0 32 14.3 32 32s-14.3 32-32 32-32-14.3-32-32 14.3-32 32-32zm159.5 139C341 422.9 293 448 256 448s-85-25.1-95.5-53c-2-5.3 2-11 7.8-11h175.4c5.8 0 9.8 5.7 7.8 11zM320 320c-17.7 0-32-14.3-32-32s14.3-32 32-32 32 14.3 32 32-14.3 32-32 32z"></path></svg><span class="icon-number" style="left: 2px;">x' + recordArray[i].sackos + "</span>"
          : '<svg aria-hidden="true" data-prefix="fas" data-icon="poo" height="12px" class="svg-inline--fa fa-poo fa-w-16" role="img" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><path fill="#8b4513" d="M451.4 369.1C468.7 356 480 335.4 480 312c0-39.8-32.2-72-72-72h-14.1c13.4-11.7 22.1-28.8 22.1-48 0-35.3-28.7-64-64-64h-5.9c3.6-10.1 5.9-20.7 5.9-32 0-53-43-96-96-96-5.2 0-10.2.7-15.1 1.5C250.3 14.6 256 30.6 256 48c0 44.2-35.8 80-80 80h-16c-35.3 0-64 28.7-64 64 0 19.2 8.7 36.3 22.1 48H104c-39.8 0-72 32.2-72 72 0 23.4 11.3 44 28.6 57.1C26.3 374.6 0 404.1 0 440c0 39.8 32.2 72 72 72h368c39.8 0 72-32.2 72-72 0-35.9-26.3-65.4-60.6-70.9zM192 256c17.7 0 32 14.3 32 32s-14.3 32-32 32-32-14.3-32-32 14.3-32 32-32zm159.5 139C341 422.9 293 448 256 448s-85-25.1-95.5-53c-2-5.3 2-11 7.8-11h175.4c5.8 0 9.8 5.7 7.8 11zM320 320c-17.7 0-32-14.3-32-32s14.3-32 32-32 32 14.3 32 32-14.3 32-32 32z"></path></svg>'.repeat(recordArray[i].sackos);
      }
      if (recordArray[i].championships > 0) {
        trophyString = leagueDict.areIconsCollapsed && recordArray[i].championships > 1
          ? '<svg aria-hidden="true" data-prefix="fas" data-icon="trophy" height="12px" width="12px" class="svg-inline--fa fa-trophy fa-w-18" role="img" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 576 512"><path fill="#d0b107" d="M552 64H448V24c0-13.3-10.7-24-24-24H152c-13.3 0-24 10.7-24 24v40H24C10.7 64 0 74.7 0 88v56c0 35.7 22.5 72.4 61.9 100.7 31.5 22.7 69.8 37.1 110 41.7C203.3 338.5 240 360 240 360v72h-48c-35.3 0-64 20.7-64 56v12c0 6.6 5.4 12 12 12h296c6.6 0 12-5.4 12-12v-12c0-35.3-28.7-56-64-56h-48v-72s36.7-21.5 68.1-73.6c40.3-4.6 78.6-19 110-41.7 39.3-28.3 61.9-65 61.9-100.7V88c0-13.3-10.7-24-24-24zM99.3 192.8C74.9 175.2 64 155.6 64 144v-16h64.2c1 32.6 5.8 61.2 12.8 86.2-15.1-5.2-29.2-12.4-41.7-21.4zM512 144c0 16.1-17.7 36.1-35.3 48.8-12.5 9-26.7 16.2-41.8 21.4 7-25 11.8-53.6 12.8-86.2H512v16z"></path></svg><span class="icon-number">x' + recordArray[i].championships + "</span>"
          : '<svg aria-hidden="true" data-prefix="fas" data-icon="trophy" height="12px" width="12px" class="svg-inline--fa fa-trophy fa-w-18" role="img" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 576 512"><path fill="#d0b107" d="M552 64H448V24c0-13.3-10.7-24-24-24H152c-13.3 0-24 10.7-24 24v40H24C10.7 64 0 74.7 0 88v56c0 35.7 22.5 72.4 61.9 100.7 31.5 22.7 69.8 37.1 110 41.7C203.3 338.5 240 360 240 360v72h-48c-35.3 0-64 20.7-64 56v12c0 6.6 5.4 12 12 12h296c6.6 0 12-5.4 12-12v-12c0-35.3-28.7-56-64-56h-48v-72s36.7-21.5 68.1-73.6c40.3-4.6 78.6-19 110-41.7 39.3-28.3 61.9-65 61.9-100.7V88c0-13.3-10.7-24-24-24zM99.3 192.8C74.9 175.2 64 155.6 64 144v-16h64.2c1 32.6 5.8 61.2 12.8 86.2-15.1-5.2-29.2-12.4-41.7-21.4zM512 144c0 16.1-17.7 36.1-35.3 48.8-12.5 9-26.7 16.2-41.8 21.4 7-25 11.8-53.6 12.8-86.2H512v16z"></path></svg>'.repeat(recordArray[i].championships);
      }
      if (recordArray[i].winPercentage < 50 && !thresholdReached) {
        const lineName = (leagueDict.averageLineName) ? leagueDict.averageLineName : 'The Threshold of Mediocrity';
        resultString += `<tr class='acunaRow' title='The Threshold to Measure How Good Your Team Truly is.'> <td colspan='12' class='acuna'><b>${lineName}</b></td></tr>`;
        thresholdReached = true;
      }
      resultString += "<tr class='row'> <td class='place'>" + (i + 1) + ". </td><td>" + managerName + "</td><td>" + recordArray[i].wins + "</td><td>" + recordArray[i].losses + "</td><td>" + recordArray[i].ties + "</td><td>" + recordArray[i].winPercentage.toFixed(1) + "%</td><td>" + recordArray[i].pointsScored.toFixed(1) + "</td><td>" + recordArray[i].pointsPer.toFixed(1) + "</td><td>" + pointDiff + "</td><td>" + trophyString + "</td><td>" + sackoString + "</td><td>" + recordArray[i].playoffApps + "</td></tr>";
    }
    resultString += "</table></div>";
    callback(resultString);
  });
};
