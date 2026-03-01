'use strict';

const safeMatchupPeriodCount = (ls) => ls?.scheduleSettings?.matchupPeriodCount ?? null;

const getMostPointsGame = async (leagueId, callback) => {
  const { matchups } = await getLeagueData(leagueId);
  const sorted = [...matchups].sort((a, b) => parseFloat(b.score || 0) - parseFloat(a.score || 0));
  callback(sorted.length ? sorted[0] : null);
};

const getMostPointsSeason = async (leagueId, leagueSettings, callback) => {
  const { matchups } = await getLeagueData(leagueId);
  if (!matchups.length) { callback(null); return; }
  const scoreMap = new Map();
  matchups.forEach(row => {
    const ls = leagueSettings[row.year];
    const periodCount = safeMatchupPeriodCount(ls);
    if (periodCount == null || row.week >= periodCount + 1) return;
    const key = row.manager + '++-++' + row.year;
    const old = scoreMap.get(key) || { score: 0, numGames: 0 };
    scoreMap.set(key, {
      score: old.score + parseFloat(row.score || 0),
      numGames: old.numGames + 1
    });
  });
  let maxEntry = { score: -Infinity };
  let hasCompletedSeason = false;
  for (const [k, v] of scoreMap) {
    const tempYear = k.split('++-++')[1];
    const periodCount = safeMatchupPeriodCount(leagueSettings[tempYear]);
    if (periodCount != null && v.numGames === periodCount) {
      hasCompletedSeason = true;
      if (v.score > maxEntry.score) {
        maxEntry = { score: v.score, manager: k.split('++-++')[0], year: tempYear };
      }
    }
  }
  callback(hasCompletedSeason ? maxEntry : null);
};

const getMostPointsMatchup = async (leagueId, callback) => {
  const { matchups } = await getLeagueData(leagueId);
  const sorted = [...matchups].sort((a, b) => parseFloat(b.matchupTotal || 0) - parseFloat(a.matchupTotal || 0));
  callback(matchups.length ? sorted[0] : null);
};

const getTop10HighestScoringWeeks = async (leagueId, callback) => {
  const { matchups } = await getLeagueData(leagueId);
  const sorted = [...matchups].sort((a, b) => parseFloat(b.score || 0) - parseFloat(a.score || 0));
  callback(sorted.slice(0, 10));
};

const getFewestPointsGame = async (leagueId, callback) => {
  const { matchups } = await getLeagueData(leagueId);
  const aboveZero = matchups.filter(m => parseFloat(m.score || 0) > 0);
  const sorted = [...aboveZero].sort((a, b) => parseFloat(a.score || 0) - parseFloat(b.score || 0));
  callback(sorted.length ? sorted[0] : null);
};

const getMostPointsAllowedSeason = async (leagueId, leagueSettings, callback) => {
  const { matchups } = await getLeagueData(leagueId);
  if (!matchups.length) { callback(null); return; }
  const scoreMap = new Map();
  matchups.forEach(row => {
    const ls = leagueSettings[row.year];
    const periodCount = safeMatchupPeriodCount(ls);
    if (periodCount == null || row.week >= periodCount + 1) return;
    const key = row.vs + '-' + row.year;
    const old = scoreMap.get(key) || { vs: row.vs, year: row.year, totalPoints: 0, numGames: 0 };
    scoreMap.set(key, {
      vs: row.vs,
      year: row.year,
      totalPoints: old.totalPoints + parseFloat(row.score || 0),
      numGames: old.numGames + 1
    });
  });
  let maxEntry = { totalPoints: -Infinity };
  let hasCompletedSeason = false;
  for (const [, v] of scoreMap) {
    const periodCount = safeMatchupPeriodCount(leagueSettings[v.year]);
    if (periodCount != null && v.numGames === periodCount) {
      hasCompletedSeason = true;
      if (v.totalPoints > maxEntry.totalPoints) maxEntry = v;
    }
  }
  callback(hasCompletedSeason ? maxEntry : null);
};

const getFewestPointsAllowedSeason = async (leagueId, leagueSettings, callback) => {
  const { matchups } = await getLeagueData(leagueId);
  if (!matchups.length) { callback(null); return; }
  const scoreMap = new Map();
  matchups.forEach(row => {
    const ls = leagueSettings[row.year];
    const periodCount = safeMatchupPeriodCount(ls);
    if (periodCount == null || row.week >= periodCount + 1) return;
    const key = row.vs + '-' + row.year;
    const old = scoreMap.get(key) || { vs: row.vs, year: row.year, totalPoints: 0, numGames: 0 };
    scoreMap.set(key, {
      vs: row.vs,
      year: row.year,
      totalPoints: old.totalPoints + parseFloat(row.score || 0),
      numGames: old.numGames + 1
    });
  });
  let minEntry = { totalPoints: 9999 };
  let hasCompletedSeason = false;
  for (const [, v] of scoreMap) {
    const periodCount = safeMatchupPeriodCount(leagueSettings[v.year]);
    if (periodCount != null && v.numGames === periodCount) {
      hasCompletedSeason = true;
      if (v.totalPoints < minEntry.totalPoints) {
        minEntry = { ...v, totalPoints: v.totalPoints };
      }
    }
  }
  callback(hasCompletedSeason ? minEntry : { totalPoints: 'N/A', numGames: 'N/A', vs: 'N/A', year: 'N/A' });
};

const getSmallestMarginMatchup = async (leagueId, callback) => {
  const { matchups } = await getLeagueData(leagueId);
  const wins = matchups.filter(m => m.winLoss === 1 && m.pointDiff != 0);
  const sorted = [...wins].sort((a, b) => Math.abs(parseFloat(a.pointDiff || 0)) - Math.abs(parseFloat(b.pointDiff || 0)));
  callback(sorted.length ? sorted[0] : null);
};

const getBiggestBlowoutMatchup = async (leagueId, callback) => {
  const { matchups } = await getLeagueData(leagueId);
  const wins = matchups.filter(m => m.winLoss === 1);
  const sorted = [...wins].sort((a, b) => parseFloat(b.pointDiff || 0) - parseFloat(a.pointDiff || 0));
  callback(sorted.length ? sorted[0] : null);
};

const dedupeMatchupsByManagerYearWeek = (matchups) => {
  const seen = new Set();
  return matchups.filter(m => {
    const key = String(m.manager) + '|' + m.year + '|' + m.week;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

const getLongestWinStreak = async (leagueId, callback) => {
  const { matchups } = await getLeagueData(leagueId);
  if (!matchups.length) { callback(null); return; }
  const deduped = dedupeMatchupsByManagerYearWeek(matchups);
  const sorted = [...deduped].sort((a, b) => (String(a.manager).localeCompare(String(b.manager))) || (a.year - b.year) || (a.week - b.week));
  let topWinStreak = [];
  let currWinStreak = [];
  let allWinStreaks = { manager: '', years: '', games: [] };
  let isWinning = -1;
  let currManager = sorted[0].manager;
  for (const row of sorted) {
    if (currManager !== row.manager) {
      currWinStreak = [];
      isWinning = -1;
      currManager = row.manager;
    }
    if (row.winLoss === 1) {
      if (isWinning === 1) currWinStreak.push(row);
      else { currWinStreak = [row]; isWinning = 1; }
    } else if (row.winLoss === 2) {
      isWinning = 0;
      currWinStreak = [];
    } else {
      isWinning = 2;
      currWinStreak = [];
    }
    if (currWinStreak.length >= topWinStreak.length) {
      if (currWinStreak.length > topWinStreak.length) {
        topWinStreak = currWinStreak;
        allWinStreaks.games = topWinStreak;
      }
    }
  }
  if (allWinStreaks.games.length) {
    allWinStreaks.years = allWinStreaks.games[0].year + '-' + allWinStreaks.games[allWinStreaks.games.length - 1].year;
    allWinStreaks.manager = allWinStreaks.games[0].manager;
  }
  callback(allWinStreaks);
};

const getLongestLosingStreak = async (leagueId, callback) => {
  const { matchups } = await getLeagueData(leagueId);
  if (!matchups.length) { callback(null); return; }
  const deduped = dedupeMatchupsByManagerYearWeek(matchups);
  const sorted = [...deduped].sort((a, b) => (String(a.manager).localeCompare(String(b.manager))) || (a.year - b.year) || (a.week - b.week));
  let topLoseStreak = [];
  let currLoseStreak = [];
  let allLoseStreaks = { manager: '', years: '', games: [] };
  let isLosing = -1;
  let currManager = sorted[0].manager;
  for (const row of sorted) {
    if (currManager !== row.manager) {
      currLoseStreak = [];
      isLosing = -1;
      currManager = row.manager;
    }
    if (row.winLoss === 2) {
      if (isLosing === 1) currLoseStreak.push(row);
      else { currLoseStreak = [row]; isLosing = 1; }
    } else if (row.winLoss === 1) {
      isLosing = 0;
      currLoseStreak = [];
    } else {
      isLosing = 2;
      currLoseStreak = [];
    }
    if (currLoseStreak.length >= topLoseStreak.length) {
      if (currLoseStreak.length > topLoseStreak.length) {
        topLoseStreak = currLoseStreak;
        allLoseStreaks.games = topLoseStreak;
      }
    }
  }
  if (allLoseStreaks.games.length) {
    allLoseStreaks.years = allLoseStreaks.games[0].year + '-' + allLoseStreaks.games[allLoseStreaks.games.length - 1].year;
    allLoseStreaks.manager = allLoseStreaks.games[0].manager;
  }
  callback(allLoseStreaks);
};

const mapPositionAndTypeToKey = (position, type) => {
  const s = (typeof positionsByESPNValue !== 'undefined' && positionsByESPNValue) ? positionsByESPNValue[position] : '';
  return s ? (type === 'game' ? s + 'G' : s + 'S') : '';
};

const getMostPointsPlayerGame = async (leagueId, playerPosition, leagueDict, callback) => {
  const { history } = await getLeagueData(leagueId);
  const pos = positionsByESPNValue?.[playerPosition];
  const filtered = pos ? history.filter(h => h.playerPosition === pos && h.score != null && h.score !== 'undefined') : [];
  const sorted = [...filtered].sort((a, b) => parseFloat(b.score) - parseFloat(a.score));
  const dbRecord = sorted.length ? sorted[0] : null;
  const localKey = mapPositionAndTypeToKey(playerPosition, 'game').replace('/', '');
  const localStorageRecord = leagueDict[localKey];
  if (localStorageRecord && parseFloat(localStorageRecord.score) > (dbRecord ? parseFloat(dbRecord.score) : 0)) {
    callback({ score: localStorageRecord.score, player: localStorageRecord.name, year: localStorageRecord.date });
  } else {
    callback(dbRecord);
  }
};

const getMostPointsPlayerSeason = async (leagueId, playerPosition, leagueSettings, leagueDict, callback) => {
  const { history } = await getLeagueData(leagueId);
  const pos = positionsByESPNValue?.[playerPosition];
  const filtered = pos ? history.filter(h => h.playerPosition === pos && h.score != null && h.score !== 'undefined') : [];
  if (!filtered.length) { callback(null); return; }
  const scoreMap = new Map();
  filtered.forEach(row => {
    const periodCount = safeMatchupPeriodCount(leagueSettings[row.year]);
    if (periodCount == null || row.week >= periodCount + 1) return;
    const key = row.player + '++-++' + row.year;
    scoreMap.set(key, (scoreMap.get(key) || 0) + parseFloat(row.score));
  });
  let maxEntry = { score: 0 };
  for (const [k, v] of scoreMap) {
    if (v > maxEntry.score) {
      maxEntry = { score: v, player: k.split('++-++')[0], year: k.split('++-++')[1] };
    }
  }
  const localKey = mapPositionAndTypeToKey(playerPosition, 'season').replace('/', '');
  const localStorageRecord = leagueDict[localKey];
  if (localStorageRecord && parseFloat(localStorageRecord.score) > maxEntry.score) {
    callback({ score: localStorageRecord.score, player: localStorageRecord.name, year: localStorageRecord.date });
  } else {
    callback(maxEntry);
  }
};

const mergeDataIntoRecordBook = async (leagueId, playerPositions, leagueSettings, leagueLocalStorage, ownerIdToName, callback) => {
  const response = await chrome.storage.sync.get(['league-' + leagueId]);
  const syncData = response['league-' + leagueId] || {};
  const leagueDict = { ...(leagueLocalStorage || {}), ...syncData, ownerIdToName: ownerIdToName || {} };
  const records = {};
  records.mostPointsGame = await new Promise(r => getMostPointsGame(leagueId, r));
  records.mostPointsSeason = await new Promise(r => getMostPointsSeason(leagueId, leagueSettings, r));
  records.mostPointsMatchup = await new Promise(r => getMostPointsMatchup(leagueId, r));
  records.fewestPointsGame = await new Promise(r => getFewestPointsGame(leagueId, r));
  records.smallestMarginMatchup = await new Promise(r => getSmallestMarginMatchup(leagueId, r));
  records.biggestBlowoutMatchup = await new Promise(r => getBiggestBlowoutMatchup(leagueId, r));
  records.mostPointsAllowedSeason = await new Promise(r => getMostPointsAllowedSeason(leagueId, leagueSettings, r));
  records.fewestPointsAllowedSeason = await new Promise(r => getFewestPointsAllowedSeason(leagueId, leagueSettings, r));
  records.winStreak = await new Promise(r => getLongestWinStreak(leagueId, r));
  records.loseStreak = await new Promise(r => getLongestLosingStreak(leagueId, r));
  records.top10HighestScoringWeeks = await new Promise(r => getTop10HighestScoringWeeks(leagueId, r));
  const displayPosKeys = ['QB', 'RB', 'WR', 'TE'];
  const posToEspan = { QB: '0.0', RB: '2.0', WR: '4.0', TE: '6.0', DST: '16.0', K: '17.0' };
  for (const pos of displayPosKeys) {
    const espanVal = playerPositions[pos] || playerPositions[pos === 'DST' ? 'D/ST' : pos];
    if (!espanVal) continue;
    records['mostPointsPlayerGame-' + pos] = await new Promise(r => getMostPointsPlayerGame(leagueId, espanVal, leagueDict, r));
    records['mostPointsPlayerSeason-' + pos] = await new Promise(r => getMostPointsPlayerSeason(leagueId, espanVal, leagueSettings, leagueDict, r));
  }
  callback(generateRecordBookHTML(records, leagueDict));
};

const fmtNum = (n) => {
  if (n == null || n === '' || isNaN(n) || n === 'N/A') return n;
  const num = Number(n);
  const str = num % 1 === 0 ? String(num) : num.toFixed(2);
  return str.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
};

const roundScore = (score) => {
  if (score === 'N/A') return score;
  if (score == null || isNaN(score)) return score;
  return fmtNum(score);
};

const _name = (leagueDict) => (m) => getManagerDisplayName(m, leagueDict);

const formatName = (s) => {
  if (!s || typeof s !== 'string') return s;
  return s.trim().toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
};

const weeklySuffix = (r) => (r && (r.week != null || r.year != null)) ? ' (' + [r.week, r.year].filter(Boolean).join(', ') + ')' : '';
const seasonSuffix = (year) => (year != null) ? ' (' + year + ')' : '';

const generateRecordBookHTML = (records, leagueDict) => {
  const name = _name(leagueDict);
  let mostMatchupString = records.mostPointsMatchup
    ? name(records.mostPointsMatchup.manager) + ' (' + roundScore(records.mostPointsMatchup.score) + ') vs ' + name(records.mostPointsMatchup.vs) + ' (' + roundScore(parseFloat(records.mostPointsMatchup.matchupTotal - records.mostPointsMatchup.score)) + ')' + weeklySuffix(records.mostPointsMatchup)
    : '';
  let smallestMarginString = records.smallestMarginMatchup
    ? name(records.smallestMarginMatchup.manager) + ' (' + roundScore(records.smallestMarginMatchup.score) + ') vs ' + name(records.smallestMarginMatchup.vs) + ' (' + roundScore(parseFloat(records.smallestMarginMatchup.matchupTotal - records.smallestMarginMatchup.score)) + ')' + weeklySuffix(records.smallestMarginMatchup)
    : '';
  let biggestBlowoutString = records.biggestBlowoutMatchup
    ? name(records.biggestBlowoutMatchup.manager) + ' (' + roundScore(records.biggestBlowoutMatchup.score) + ') vs ' + name(records.biggestBlowoutMatchup.vs) + ' (' + roundScore(parseFloat(records.biggestBlowoutMatchup.matchupTotal - records.biggestBlowoutMatchup.score)) + ')' + weeklySuffix(records.biggestBlowoutMatchup)
    : '';

  let resultString = "<div id='recordBook'><table><tr><th colspan='3'><h3>League Record Book</h3></th></tr>";
  resultString += "<tr><td class='column1'><b>Category</b></td><td class='column2'><b>Record</b></td><td class='column3'><b>Holder</b></td></tr>";
  if (records.mostPointsGame) resultString += "<tr><td class='recordType odd'>Most Points (Game)</td><td class='center odd'>" + roundScore(records.mostPointsGame.score) + "</td><td class='center odd'>" + name(records.mostPointsGame.manager) + weeklySuffix(records.mostPointsGame) + "</td></tr>";
  if (records.mostPointsSeason) resultString += "<tr><td class='recordType even'>Most Points (Season)</td><td class='center even'>" + roundScore(records.mostPointsSeason.score) + "</td><td class='center even'>" + name(records.mostPointsSeason.manager) + seasonSuffix(records.mostPointsSeason.year) + "</td></tr>";
  if (records.mostPointsMatchup) resultString += "<tr><td class='recordType odd'>Most Points (Matchup)</td><td class='center odd'>" + roundScore(records.mostPointsMatchup.matchupTotal) + "</td><td class='center odd'>" + mostMatchupString + "</td></tr>";
  if (records.fewestPointsGame) resultString += "<tr><td class='recordType even'>Lowest Week</td><td class='center even'>" + roundScore(records.fewestPointsGame.score) + "</td><td class='center even'>" + name(records.fewestPointsGame.manager) + weeklySuffix(records.fewestPointsGame) + "</td></tr>";
  if (records.smallestMarginMatchup) resultString += "<tr><td class='recordType odd'>Smallest Margin of Victory (M)</td><td class='center odd'>" + roundScore(records.smallestMarginMatchup.pointDiff) + "</td><td class='center odd'>" + smallestMarginString + "</td></tr>";
  if (records.biggestBlowoutMatchup) resultString += "<tr><td class='recordType even'>Biggest Blowout (M)</td><td class='center even'>" + roundScore(records.biggestBlowoutMatchup.pointDiff) + "</td><td class='center even'>" + biggestBlowoutString + "</td></tr>";
  if (records.mostPointsAllowedSeason) resultString += "<tr><td class='recordType odd'>Most Points Allowed (S)</td><td class='center odd'>" + roundScore(records.mostPointsAllowedSeason.totalPoints) + "</td><td class='center odd'>" + name(records.mostPointsAllowedSeason.vs) + seasonSuffix(records.mostPointsAllowedSeason.year) + "</td></tr>";
  if (records.fewestPointsAllowedSeason) resultString += "<tr><td class='recordType even'>Fewest Points Allowed (S)</td><td class='center even'>" + roundScore(records.fewestPointsAllowedSeason.totalPoints) + "</td><td class='center even'>" + name(records.fewestPointsAllowedSeason.vs) + seasonSuffix(records.fewestPointsAllowedSeason.year) + "</td></tr>";
  if (records.winStreak && records.winStreak.games) resultString += "<tr><td class='recordType odd'>Longest Win Streak</td><td class='center odd'>" + records.winStreak.games.length + "</td><td class='center odd'>" + name(records.winStreak.manager) + "</td></tr>";
  if (records.loseStreak && records.loseStreak.games) resultString += "<tr><td class='recordType even'>Longest Losing Streak</td><td class='center even'>" + records.loseStreak.games.length + "</td><td class='center even'>" + name(records.loseStreak.manager) + "</td></tr>";
  if (leagueDict && !leagueDict.hidePlayerRecords) {
    const posList = ['QB', 'RB', 'WR', 'TE'];
    for (const pos of posList) {
      const displayName = pos;
      const gameKey = 'mostPointsPlayerGame-' + pos;
      const seasonKey = 'mostPointsPlayerSeason-' + pos;
      if (records[gameKey]) resultString += "<tr><td class='recordType odd'>Most Points-" + displayName + " (G)</td><td class='center odd'>" + roundScore(records[gameKey].score) + "</td><td class='center odd'>" + formatName(records[gameKey].player) + weeklySuffix(records[gameKey]) + "</td></tr>";
      if (records[seasonKey]) resultString += "<tr><td class='recordType even'>Most Points-" + displayName + " (S)</td><td class='center even'>" + roundScore(records[seasonKey].score) + "</td><td class='center even'>" + formatName(records[seasonKey].player) + seasonSuffix(records[seasonKey].year) + "</td></tr>";
    }
  }
  resultString += '</table>';

  if (records.top10HighestScoringWeeks && records.top10HighestScoringWeeks.length) {
    resultString += "<table class='top10-weeks'><tr><th colspan='3'><h3>Top 10 Highest Scoring Weeks</h3></th></tr>";
    resultString += "<tr><td class='column1'><b>Manager</b></td><td class='column2'><b>Week/Year</b></td><td class='column3'><b>Points</b></td></tr>";
    records.top10HighestScoringWeeks.forEach((row, i) => {
      const rowClass = i % 2 === 0 ? 'odd' : 'even';
      const weekYearStr = (row.week != null || row.year != null) ? [row.week, row.year].filter(Boolean).join(', ') : '-';
      resultString += "<tr><td class='recordType " + rowClass + "'>" + name(row.manager) + "</td><td class='center " + rowClass + "'>" + weekYearStr + "</td><td class='center " + rowClass + "'>" + roundScore(row.score) + "</td></tr>";
    });
    resultString += '</table>';
  }

  resultString += '</div>';
  return resultString;
};
