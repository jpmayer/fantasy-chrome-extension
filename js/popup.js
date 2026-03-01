let dbName = '';
let leagueLocalStorage = {};
let leagueDBNames = null;
let leagueName = '';
let leagueNameMap = null;
let leagueInfo = {};
let leagueSettings = {};
let selectedYearLeagueSettings = {};
let leagueId = null;

const currentPeriod = document.getElementById('periodId');
const updateDatabase = document.getElementById('update-database');
const deleteDatabase = document.getElementById('delete-database');
const downloadCsvBtn = document.getElementById('download-csv');
const loadingDiv = document.getElementById('loading-div');
const nameDisplay = document.getElementById('league-name');

let lastSync = null;
let firstYear = null;
let currentYear = (new Date()).getUTCFullYear();
const CALENDAR_YEAR = (new Date()).getUTCFullYear();  // always include current season
let selectedYear = null;
let currentWeek = null;
let lastDate = '';
let noOwnerCount = 0;
let totalHistoryUpdates = 0;
let historyUpdatesCompleted = 0;
let members = [];
let memberMap = {};
let settingsMap = {};
const defaultPositions = { 1: 'QB', 2: 'RB', 3: 'WR', 4: 'TE', 5: 'K', 16: 'D/ST' }
const positions = { QB: "0.0", RB: "2.0", 'RB/WR': '2.0', WR: "4.0", "WR/TE": "4.0", TE: "6.0", DST: "16.0", 'D/ST': "16.0", K: "17.0" }
const SKIP_POSITION_IDS = [5, 16]; // K, D/ST - exclude from draft/transaction stats
const positionsByESPNValue = { "0.0": "QB", "2.0": "RB", "4.0": "WR", "6.0": "TE", "16.0": "D/ST", "17.0": "K" }

let periodIndex = {};
let boxscoreCache = {}; // cache by "year-periodId" to avoid refetching same week for multiple matchups

const debugLog = (msg, data) => {
  const el = document.getElementById('debug-log');
  if (!el) return;
  const ts = new Date().toLocaleTimeString();
  const line = data !== undefined ? `[${ts}] ${msg} ${JSON.stringify(data)}` : `[${ts}] ${msg}`;
  el.textContent = (el.textContent ? el.textContent + '\n' : '') + line;
  el.scrollTop = el.scrollHeight;
};

// Debug log toggle - defaults to hidden
const debugToggle = document.getElementById('debug-toggle');
const debugLogEl = document.getElementById('debug-log');
if (debugToggle && debugLogEl) {
  debugToggle.addEventListener('click', () => {
    const isHidden = debugLogEl.classList.toggle('hidden');
    debugToggle.textContent = isHidden ? 'Show debug log' : 'Hide debug log';
  });
}

// Fetch from extension context with cookies - bypasses CORS preflight for custom headers (e.g. x-fantasy-filter).
// Use for players_wl with filterActive:null to get full player pool.
// opts: { silent404 } - if true, don't log 404 errors (e.g. communication endpoint missing for some leagues)
const fetchFromExtensionContext = async (url, extraHeaders, debugLogFn, opts = {}) => {
  const log = debugLogFn || (() => {});
  const cookieUrls = ['https://lm-api-reads.fantasy.espn.com', 'https://fantasy.espn.com'];
  const seen = new Set();
  let cookieStr = '';
  for (const base of cookieUrls) {
    try {
      const cookies = await chrome.cookies.getAll({ url: base + '/' });
      for (const c of cookies || []) {
        if (c.name && !seen.has(c.name)) {
          seen.add(c.name);
          cookieStr += (cookieStr ? '; ' : '') + c.name + '=' + (c.value || '');
        }
      }
    } catch (_) { /* ignore */ }
  }
  const headers = { ...extraHeaders };
  if (cookieStr) headers['Cookie'] = cookieStr;
  try {
    const res = await fetch(url, { headers, credentials: 'omit' });
    const text = await res.text();
    if (!res.ok) throw new Error('HTTP ' + res.status + (text ? ': ' + text.substring(0, 100) : ''));
    const trimmed = String(text).trim();
    if (!trimmed) return null;
    return JSON.parse(trimmed);
  } catch (err) {
    if (!(opts.silent404 && (err?.message || '').includes('404'))) log('Extension-context fetch failed', err?.message || err);
    throw err;
  }
};

// Fetch via content script (ESPN tab context) so cookies are sent - required for private leagues
const fetchViaContentScript = async (tabId, url, headers) => {
  const response = await new Promise((resolve, reject) => {
    chrome.tabs.sendMessage(tabId, { action: 'fetchEspn', url, headers }, (resp) => {
      if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
      else resolve(resp || {});
    });
  });
  const { ok, text = '', error } = response;
  if (error) throw new Error(error);
  if (!ok) {
    const preview = String(text).trim().substring(0, 150);
    throw new Error('ESPN API error. ' + (preview ? 'Preview: ' + preview : ''));
  }
  const trimmed = String(text).trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch (e) {
    const preview = trimmed.substring(0, 150);
    throw new Error('ESPN returned non-JSON. Preview: ' + (preview || '(empty)'));
  }
};

// Build playerId -> { fullName, defaultPositionId } for draft/transaction resolution
// Uses season-level players_wl endpoint. Try extension-context fetch with x-fantasy-filter
// first (full player pool, bypasses CORS preflight); fall back to content script (partial).
const buildPlayerMapForYear = async (tabId, leagueId, year, playerIds, debugLogFn) => {
  const log = debugLogFn || (() => {});
  const map = {};
  const url = `https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/seasons/${year}/players?scoringPeriodId=0&view=players_wl`;
  const parsePlayers = (data) => {
    const players = Array.isArray(data) ? data : (data?.players || []);
    players.forEach(p => {
      if (p?.id != null) {
        const fullName = ((p.firstName || '') + ' ' + (p.lastName || '')).trim();
        map[p.id] = { fullName: fullName || 'Unknown', defaultPositionId: p.defaultPositionId };
      }
    });
  };
  try {
    // Prefer extension-context fetch with filterActive:null for full player pool (no CORS preflight)
    const filterHeader = { 'x-fantasy-filter': JSON.stringify({ filterActive: null }) };
    const data = await fetchFromExtensionContext(url, filterHeader, log);
    parsePlayers(data);
  } catch (_) {
    // Fall back to content script (partial list, no custom header to avoid CORS)
    try {
      const data = await fetchViaContentScript(tabId, url);
      parsePlayers(data);
    } catch (err) {
      log('Player map fetch failed for year ' + year, err?.message || err);
    }
  }
  return map;
};

const fetchDraftPicksRaw = async (tabId, leagueId, year, debugLogFn) => {
  const log = debugLogFn || (() => {});
  const url = year < 2018
    ? `https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/leagueHistory/${leagueId}?seasonId=${year}&view=mDraftDetail`
    : `https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/seasons/${year}/segments/0/leagues/${leagueId}?view=mDraftDetail`;
  try {
    const data = await fetchViaContentScript(tabId, url);
    const yearData = (year < 2018 && Array.isArray(data)) ? data[0] : data;
    const draftDetail = yearData?.draftDetail;
    if (!draftDetail?.drafted || !Array.isArray(draftDetail.picks)) return [];
    return draftDetail.picks;
  } catch (err) {
    log('Draft fetch failed for year ' + year, err?.message || err);
    return [];
  }
};

const fetchTransactionItemsRaw = async (tabId, leagueId, year, finalScoringPeriod, debugLogFn) => {
  const log = debugLogFn || (() => {});
  const items = [];
  const baseUrl = year < 2018
    ? `https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/leagueHistory/${leagueId}?seasonId=${year}`
    : `https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/seasons/${year}/segments/0/leagues/${leagueId}`;
  const sep = baseUrl.includes('?') ? '&' : '?';
  // ESPN mTransactions2 types: FREEAGENT, WAIVER, TRADE_ACCEPT, TRADE_UPHOLD, etc. (not plain "TRADE")
  const VALID_TX_TYPES = ['FREEAGENT', 'WAIVER', 'WAIVER_ERROR', 'TRADE', 'TRADE_ACCEPT', 'TRADE_UPHOLD', 'TRADE_PROPOSAL', 'TRADE_DECLINE', 'TRADE_VETO'];
  const TRADE_TX_TYPES = new Set(['TRADE', 'TRADE_ACCEPT', 'TRADE_UPHOLD']);
  const seenTxTypes = new Set();
  let loggedTradeSample = false;
  const txFilter = { transactions: { filterType: { value: ['FREEAGENT', 'WAIVER', 'TRADE_ACCEPT', 'TRADE_UPHOLD'] } } };
  const txHeaders = { 'x-fantasy-filter': JSON.stringify(txFilter) };
  for (let week = 1; week <= finalScoringPeriod; week++) {
    try {
      const url = baseUrl + sep + `view=mTransactions2&scoringPeriodId=${week}`;
      const data = await fetchViaContentScript(tabId, url, txHeaders);
      const yearData = (year < 2018 && Array.isArray(data)) ? data[0] : data;
      const transactions = yearData?.transactions || [];
      for (const tx of transactions) {
        const txType = (tx.type || '').toUpperCase();
        if (txType) seenTxTypes.add(txType);
        if (txType && !VALID_TX_TYPES.includes(txType)) continue;
        const isTrade = TRADE_TX_TYPES.has(txType);
        if (isTrade && !loggedTradeSample) {
          const itemCount = (tx.items || []).length;
          const tradeTxSample = {
            year,
            week,
            txKeys: tx ? Object.keys(tx) : [],
            teamId: tx.teamId,
            type: tx.type,
            id: tx.id,
            relatedTransactionId: tx.relatedTransactionId,
            status: tx.status,
            itemCount,
            items: (tx.items || []).map((it, i) => ({
              i,
              playerId: it.playerId,
              type: it.type,
              fromTeamId: it.fromTeamId,
              toTeamId: it.toTeamId,
              itemKeys: it ? Object.keys(it) : []
            }))
          };
          log('mTransactions2 TRADE sample (raw)', tradeTxSample);
          if (itemCount > 0) log('mTransactions2 TRADE has items!', { year, week, itemCount });
          loggedTradeSample = true;
        }
        for (const item of (tx.items || [])) {
          if (item.playerId == null) continue;
          const itemType = (item.type || '').toUpperCase();
          // ADD/DROP for waivers/free agency; for trades accept ADD, DROP, TRADED, or any item
          if (itemType === 'ADD' || itemType === 'DROP' || isTrade) {
            items.push({ teamId: tx.teamId, playerId: item.playerId, week, type: itemType || (isTrade ? 'TRADED' : 'ADD'), txType });
          }
        }
      }
      if (week < finalScoringPeriod) await new Promise(r => setTimeout(r, 150));
    } catch (err) {
      log('Transaction fetch failed for year ' + year + ' week ' + week, err?.message || err);
    }
  }
  if (seenTxTypes.size) log('mTransactions2 types seen for ' + year, [...seenTxTypes].sort());
  return items;
};

// Trades live in the activity feed (kona_league_communication), not mTransactions2.
// Message type 244 = TRADED. Requires x-fantasy-filter so we use extension-context fetch.
const fetchTradeActivityFromCommunication = async (tabId, leagueId, year, debugLogFn) => {
  const log = debugLogFn || (() => {});
  if (year < 2019) return [];  // activity feed is 2019+
  const items = [];
  const baseUrl = `https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/seasons/${year}/segments/0/leagues/${leagueId}/communication`;
  const url = baseUrl + '?view=kona_league_communication';
  const filter = {
    topics: {
      filterType: { value: ['ACTIVITY_TRANSACTIONS'] },
      filterIncludeMessageTypeIds: { value: [244] },
      limit: 100
    }
  };
  const headers = { 'x-fantasy-filter': JSON.stringify(filter) };
  let data;
  try {
    data = await fetchFromExtensionContext(url, headers, log, { silent404: true });
  } catch (extErr) {
    if (tabId && !(extErr?.message || '').includes('404')) {
      try {
        data = await fetchViaContentScript(tabId, url, headers);
      } catch (csErr) {
        log('Trade activity fetch failed for year ' + year, extErr?.message || extErr);
        return [];
      }
    } else {
      return [];
    }
  }
  const topics = data?.topics || [];
  if (topics.length > 0) {
    const sample = topics[0];
    const sampleMsgs = (sample?.messages || []).slice(0, 3).map(m => ({
      messageTypeId: m?.messageTypeId,
      from: m?.from,
      for: m?.for,
      to: m?.to,
      targetId: m?.targetId,
      keys: m ? Object.keys(m) : []
    }));
    log('Trade API sample topic', {
      topicId: sample?.id,
      topicKeys: sample ? Object.keys(sample) : [],
      context: sample?.context,
      scoringPeriodId: sample?.scoringPeriodId,
      msgCount: (sample?.messages || []).length,
      sampleMsgs
    });
  }
  topics.forEach((topic, topicIdx) => {
    const week = topic?.context?.scoringPeriodId ?? topic?.scoringPeriodId ?? 1;
    const topicId = topic?.id ?? `t${year}-${topicIdx}`;
    for (const msg of topic?.messages || []) {
      if (msg?.messageTypeId === 244 && msg?.targetId != null) {
        const teamId = msg.from ?? msg.for ?? msg.to;
        if (teamId != null) {
          items.push({ teamId, playerId: msg.targetId, week, type: 'TRADED', txType: 'TRADE', topicId });
        }
      }
    }
  });
  if (items.length) log('Trade activity ' + year, { count: items.length, topics: topics.length });
  return items;
};

const parseDraftPicksIntoRows = (picks, year, ownerMap, memberMap, playerMap) => {
  const rows = [];
  for (const pick of picks) {
    const playerId = pick.playerId;
    const teamId = pick.teamId;
    const ownerId = memberMap[teamId];
    const manager = canonicalizeManagerForStorage(ownerMap[ownerId] || ownerId || '');
    const info = playerMap[playerId];
    if (!info || SKIP_POSITION_IDS.includes(info.defaultPositionId)) continue;
    const playerPosition = defaultPositions[info.defaultPositionId] || '';
    if (!playerPosition) continue;
    const player = info.fullName || ('Unknown (' + playerId + ')');
    rows.push({
      manager,
      year,
      player,
      playerId,
      playerPosition: playerPosition || 'UNK',
      roundId: pick.roundId,
      roundPickNumber: pick.roundPickNumber,
      bidAmount: pick.bidAmount ?? null,
      keeper: !!pick.keeper,
      teamId
    });
  }
  return rows;
};

const parseTransactionItemsIntoRows = (items, year, ownerMap, memberMap, playerMap, debugLogFn) => {
  const log = debugLogFn || (() => {});
  const rows = [];
  let skippedTeam = 0, skippedPlayer = 0;
  for (const it of items) {
    const ownerId = memberMap[it.teamId];
    if (ownerId == null && it.teamId != null) {
      skippedTeam++;
      continue;
    }
    const manager = canonicalizeManagerForStorage(ownerMap[ownerId] || ownerId || '');
    const info = playerMap[it.playerId];
    if (!info || SKIP_POSITION_IDS.includes(info.defaultPositionId)) {
      skippedPlayer++;
      continue;
    }
    const playerPosition = defaultPositions[info.defaultPositionId] || '';
    if (!playerPosition) continue;
    const player = info.fullName || ('Unknown (' + it.playerId + ')');
    rows.push({
      manager,
      year,
      week: it.week,
      player,
      playerId: it.playerId,
      playerPosition: playerPosition || 'UNK',
      type: it.type,
      transactionType: it.txType,
      teamId: it.teamId,
      topicId: it.topicId ?? null
    });
  }
  if (skippedTeam || skippedPlayer) {
    log('parseTransactionItemsIntoRows skipped', { skippedTeam, skippedPlayer, total: items.length, memberMapKeys: Object.keys(memberMap || {}).length });
  }
  return rows;
};

// Fetch league settings via content script (required for private leagues)
// Returns { leagueSettingsMap, ownerIdToName } - ownerIdToName maps UUIDs to display names
const getLeagueSettingsViaContentScript = async (tabId, yearList, leagueId, debugLogFn) => {
  const leagueSettingsMap = {};
  const ownerIdToName = {};
  const log = debugLogFn || (() => {});
  await Promise.all(yearList.map(async (year) => {
    try {
      let url;
      if (year === currentYear) {
        url = `https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/seasons/${year}/segments/0/leagues/${leagueId}?view=mLiveScoring&view=mMatchupScore&view=mRoster&view=mSettings&view=mStandings&view=mStatus&view=mTeam&view=modular&view=mNav`;
      } else if (year < 2018) {
        url = `https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/leagueHistory/${leagueId}?view=mLiveScoring&view=mMatchupScore&view=mRoster&view=mSettings&view=mStandings&view=mStatus&view=mTeam&view=modular&view=mNav&seasonId=${year}`;
      } else {
        url = `https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/seasons/${year}/segments/0/leagues/${leagueId}?view=mSettings&view=mTeam&view=modular&view=mNav`;
      }
      const data = await fetchViaContentScript(tabId, url);
      const yearData = (year < 2018 && Array.isArray(data)) ? data[0] : data;
      leagueSettingsMap[year] = yearData?.settings || null;
      (yearData?.members || []).forEach(m => {
        if (m?.id) ownerIdToName[m.id] = (m.firstName || '') + ' ' + (m.lastName || '');
      });
    } catch (err) {
      const is404 = (err?.message || '').includes('Not Found') || (err?.message || '').includes('404');
      if (is404) {
        log('Record Book: year ' + year + ' not found (skipped)');
        leagueSettingsMap[year] = null;
      } else {
        throw err;
      }
    }
  }));
  return { leagueSettingsMap, ownerIdToName };
};

//get initial options - league id and name, lastSync and former saved options
chrome.storage.sync.get(['leagueDBNames','leagueNameMap'], (data) => {
  leagueDBNames = (data.leagueDBNames) ? data.leagueDBNames : [];
  leagueNameMap = (data.leagueNameMap) ? data.leagueNameMap : {};

  chrome.tabs.query({'active': true, 'lastFocusedWindow': true}, (tabs) => {
    try {
      leagueId = tabs[0].url.split('leagueId=')[1].split('&')[0];
    } catch (e) {
      nameDisplay.innerHTML = 'Open your ESPN league page first';
      return;
    }
    if (!leagueId) {
      nameDisplay.innerHTML = 'Open your ESPN league page first';
      return;
    }

    const dbName = 'league-' + leagueId;
    chrome.storage.sync.get([dbName], (data) => {
      if(data[dbName]) {
        currentPeriod.value = data[dbName].currentPeriod || 1;
      }

      currentPeriod.onchange = (e) => {
        onPeriodChange(tabs);
        leagueLocalStorage.currentPeriod = currentPeriod.value || 1;
        let saveState = {};
        saveState[dbName] = leagueLocalStorage;
        chrome.storage.sync.set(saveState, () => {
          console.log("updated periodId")
        });
      }
      onPeriodChange(tabs);
    });
  });
});

const onPeriodChange = (tabs) => {
  currentWeek = currentPeriod.value || 1;
  const urlSeasonMatch = tabs[0]?.url?.match(/seasonId=(\d{4})/);
  const urlSeason = urlSeasonMatch ? parseInt(urlSeasonMatch[1]) : null;

  chrome.scripting.executeScript({
    target: { tabId: tabs[0].id },
    func: () => {
      const select = document.querySelector('.dropdown__select, select[class*="dropdown"], [class*="season"] select, [class*="Season"] select, .InputSelect select');
      if (!select) return { firstYear: null, currentYear: null };
      const options = Array.from(select.options || select.querySelectorAll('option'));
      const years = options.map(o => parseInt(o.value)).filter(y => !isNaN(y));
      const firstYear = years.length ? Math.min(...years) : null;
      const currentYear = select.value ? parseInt(select.value) : (years.length ? Math.max(...years) : null);
      return { firstYear, currentYear };
    }
  }).then((results) => {
    const data = results && results[0] ? results[0].result : null;
    if (data && data.firstYear) {
      firstYear = parseInt(data.firstYear);
      if (firstYear < 2007) {
        alert("League history limited to after 2006 due to API constraints");
        firstYear = 2007;
      }
      firstYear = Math.min(firstYear, currentYear);
    } else {
      firstYear = urlSeason || Math.max(2007, currentYear - 20);
    }
    selectedYear = (data && data.currentYear) ? parseInt(data.currentYear) : (urlSeason || currentYear);
    retrieveLeagueDetails(tabs);
  }).catch(() => {
    firstYear = urlSeason || Math.max(2007, currentYear - 20);
    selectedYear = urlSeason || currentYear;
    retrieveLeagueDetails(tabs);
  });
}

const retrieveLeagueDetails = async (tabs) => {
  try {
    const url = selectedYear < 2018
      ? `https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/leagueHistory/${leagueId}?view=mLiveScoring&view=mMatchupScore&view=mRoster&view=mSettings&view=mStandings&view=mStatus&view=mTeam&view=modular&view=mNav&seasonId=${selectedYear}`
      : `https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/seasons/${selectedYear}/segments/0/leagues/${leagueId}?view=mSettings&view=mTeam&view=modular&view=mNav`;
    try {
      await chrome.scripting.executeScript({ target: { tabId: tabs[0].id }, files: ['js/espn-fetch.js'] });
    } catch (injErr) {
      throw new Error('Could not inject into ESPN page. Make sure you\'re on fantasy.espn.com (league page with leagueId= in URL).');
    }
    const response = await new Promise((resolve, reject) => {
      chrome.tabs.sendMessage(tabs[0].id, { action: 'fetchEspn', url }, (resp) => {
        if (chrome.runtime.lastError) {
          reject(new Error('Could not reach ESPN page. Make sure you\'re on your league page (URL has leagueId=) and refresh the page, then try again.'));
        } else {
          resolve(resp || {});
        }
      });
    });
    const { ok, text = '', error } = response;
    if (error) throw new Error(error);
    if (!ok || (!text.trim().startsWith('{') && !text.trim().startsWith('['))) {
      throw new Error('ESPN returned an unexpected response. Make sure you\'re on your league\'s page (URL contains leagueId=), not just the fantasy home.');
    }
    const data = JSON.parse(text);
    selectedYearLeagueSettings = (selectedYear < 2018) ? data[0] : data;
  } catch (e) {
    alert('Failed to load league details: ' + (e.message || e));
    return;
  }
  members = selectedYearLeagueSettings.members;
  leagueName = selectedYearLeagueSettings.settings.name;
  owners = selectedYearLeagueSettings.members;
  nameDisplay.innerHTML = leagueName;
  dbName = 'league-' + leagueId;

  await initLeagueStorage(leagueId);

  if (leagueDBNames.indexOf(dbName) === -1) {
    leagueDBNames = leagueDBNames.length === 0 ? [dbName] : [...leagueDBNames, dbName];
    leagueNameMap[dbName] = leagueName;
  }

  chrome.storage.sync.get([dbName], async (data) => {
    if (data[dbName]) {
      lastSync = data[dbName].lastSync;
      leagueLocalStorage = data[dbName];
    }
    debugLog('popup load', { dbName, lastSync, hasLeagueData: !!data[dbName] });
    const { matchups } = await getLeagueData(leagueId);
    if (matchups && matchups.length > 0) {
      loadRecordBook(true);
      loadHistory(true);
    }
  });
}

// Strip ESPN league-manager asterisk so "Erik Wood*" and "Erik Wood" stay merged
const stripOwnerAsterisk = (name) => {
  if (!name || typeof name !== 'string') return name;
  return name.trim().replace(/\s*\*+\s*/g, ' ').replace(/\s+/g, ' ').trim();
};

const getOwnerName = (id) => {
  for(var i = 0; i < members.length; i++) {
    if(members[i].id === id) {
      return stripOwnerAsterisk(members[i].firstName + ' ' + members[i].lastName);
    }
  }
  return id;
}

// Year-based owner overrides: use different display owner for specific team after a given year
// Configure in Options > Manager Options > Year-based name overrides
let parseTeams = (teamArray, year, leagueLocalStorage) => {
  const overrides = (leagueLocalStorage?.ownerOverridesByYear || []).filter(o => year >= o.fromYear);
  const tempOwnerMap = {};
  teamArray.forEach((team) => {
    let owner = getOwnerName(team.primaryOwner);
    for (const o of overrides) {
      if (owner === o.fromOwner || (typeof owner === 'string' && owner.trim().toLowerCase() === o.fromOwner.trim().toLowerCase())) {
        owner = o.toOwner;
        break;
      }
    }
    tempOwnerMap[team.primaryOwner] = owner;
  });
  return tempOwnerMap;
}

isValidPostSeasonMatchup = (periodId, champWeek) => {
  let tempIndex = periodIndex[periodId]; // weeks times the number of games a week (fails because of BYE weeks in playoffs)
  const matchupsTillFinal = champWeek - periodId;
  if(leagueLocalStorage.trackLosers) {
    return true;
  } else if(leagueLocalStorage.track3rdPlaceGame && matchupsTillFinal === 0) {
    return tempIndex < 2;
  } return tempIndex < Math.pow(2, matchupsTillFinal);
}

// Prefetch all boxscores for a year in parallel so we don't fetch sequentially per matchup
const prefetchBoxscoresForYear = async (tabId, pointerYear, week, scheduleItems, currentLeagueSettings) => {
  if (pointerYear <= 2018) return;
  const matchupPeriods = Object.keys(currentLeagueSettings.scheduleSettings.matchupPeriods);
  const periodIds = new Set([week?.matchupPeriodId, ...(scheduleItems || []).map(s => s?.matchupPeriodId)].filter(Boolean));
  const toFetch = [...periodIds].filter(pid => {
    const cacheKey = `${pointerYear}-${pid}`;
    if (boxscoreCache[cacheKey]) return false;
    return pid <= currentLeagueSettings.scheduleSettings.matchupPeriodCount || isValidPostSeasonMatchup(pid, matchupPeriods[matchupPeriods.length - 1]);
  });
  if (toFetch.length === 0) return;
  loadingDiv.innerHTML = 'Fetching ' + toFetch.length + ' weeks for ' + pointerYear + '...';
  await Promise.all(toFetch.map(async (periodId) => {
    const cacheKey = `${pointerYear}-${periodId}`;
    try {
      const boxscoreUrl = `https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/seasons/${pointerYear}/segments/0/leagues/${leagueId}?view=mMatchup&view=mMatchupScore&scoringPeriodId=${periodId}`;
      const headers = { 'x-fantasy-filter': JSON.stringify({ schedule: { filterMatchupPeriodIds: { value: [periodId] } } }) };
      const weekDetails = await fetchViaContentScript(tabId, boxscoreUrl, headers);
      if (weekDetails) boxscoreCache[cacheKey] = weekDetails;
    } catch (e) { console.warn('Prefetch failed for period', periodId, e); }
  }));
};

// Fix-up isThirdPlaceGame before append: detect 3rd place game from full batch (immune to schedule order)
const fixThirdPlaceGameInBatch = (matchupsBatch, leagueSettings, storedYear) => {
  if (!matchupsBatch.length || !leagueSettings?.scheduleSettings) return;
  const periodCount = leagueSettings.scheduleSettings.matchupPeriodCount;
  const matchupPeriods = Object.keys(leagueSettings.scheduleSettings.matchupPeriods || {});
  const champWeek = matchupPeriods[matchupPeriods.length - 1];
  if (periodCount == null || champWeek == null) return;
  const semifinalWeek = periodCount + 1;
  const semifinalLosers = matchupsBatch
    .filter(m => m.year == storedYear && m.week == semifinalWeek && m.winLoss === 2)
    .map(m => m.manager);
  const loserSet = new Set(semifinalLosers);
  matchupsBatch.forEach(row => {
    if (row.year == storedYear && row.week == champWeek && loserSet.has(row.manager) && loserSet.has(row.vs)) {
      row.isThirdPlaceGame = true;
      row.isChampionship = false;
    }
  });
};

const addMatchupBoxscoreToDB = async (tabId, matchup, index, periodId, pointerYear, seasonId, ownerLookup, hasNextMatchup, scheduleItems, currentLeagueSettings, matchupsBatch = [], historyBatch = []) => {
  const matchupPeriods = Object.keys(currentLeagueSettings.scheduleSettings.matchupPeriods);
  periodIndex[periodId] = (typeof periodIndex[periodId] === 'undefined') ? 0 : periodIndex[periodId] + 1;
  if (matchup.home && matchup.away) {
    if (periodId <= currentLeagueSettings.scheduleSettings.matchupPeriodCount || isValidPostSeasonMatchup(periodId, matchupPeriods[matchupPeriods.length - 1])) {
      let historyEntries = [];
      if (pointerYear > 2018) {
        try {
          const cacheKey = `${pointerYear}-${periodId}`;
          let weekDetails = boxscoreCache[cacheKey];
          if (!weekDetails) {
            const boxscoreUrl = `https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/seasons/${pointerYear}/segments/0/leagues/${leagueId}?view=mMatchup&view=mMatchupScore&scoringPeriodId=${periodId}`;
            const headers = { 'x-fantasy-filter': JSON.stringify({ schedule: { filterMatchupPeriodIds: { value: [periodId] } } }) };
            weekDetails = await fetchViaContentScript(tabId, boxscoreUrl, headers);
            if (weekDetails) boxscoreCache[cacheKey] = weekDetails;
          }
          const thisMatchup = weekDetails?.schedule?.find(s => s.id === matchup.id);
          if (thisMatchup) {
            const storedYear = Number(seasonId) || pointerYear;
            totalHistoryUpdates += (thisMatchup.home?.rosterForMatchupPeriod?.entries?.length || 0) + (thisMatchup.away?.rosterForMatchupPeriod?.entries?.length || 0);
            const addEntries = (roster, teamId) => {
              (roster || []).forEach(ent => {
                const player = ent?.playerPoolEntry?.player;
                const playerScore = ent?.playerPoolEntry?.appliedStatTotal;
                if (player && playerScore !== '--') {
                  historyEntries.push({
                    manager: canonicalizeManagerForStorage(ownerLookup[memberMap[teamId]] || memberMap[teamId]),
                    week: periodId,
                    year: storedYear,
                    player: (player.firstName || '') + ' ' + (player.lastName || ''),
                    playerPosition: defaultPositions[player.defaultPositionId],
                    score: playerScore
                  });
                }
              });
            };
            addEntries(thisMatchup.away?.rosterForMatchupPeriod?.entries, thisMatchup.away?.teamId);
            addEntries(thisMatchup.home?.rosterForMatchupPeriod?.entries, thisMatchup.home?.teamId);
          }
        } catch (e) { console.warn('Boxscore fetch failed:', e); }
      }

      const homeManager = canonicalizeManagerForStorage(ownerLookup[memberMap[matchup.home.teamId]] || memberMap[matchup.home.teamId]);
      const awayManager = canonicalizeManagerForStorage(ownerLookup[memberMap[matchup.away.teamId]] || memberMap[matchup.away.teamId]);
      const homeScore = matchup.home.pointsByScoringPeriod?.[periodId] || 0;
      const awayScore = matchup.away.pointsByScoringPeriod?.[periodId] || 0;
      let awayOutcome = 3, homeOutcome = 3;
      if (matchup.winner === 'AWAY') { awayOutcome = 1; homeOutcome = 2; }
      else if (matchup.winner === 'HOME') { awayOutcome = 2; homeOutcome = 1; }
      const champWeek = matchupPeriods[matchupPeriods.length - 1];
      const isChampionshipWeek = periodId == champWeek;
      let isThirdPlaceGame = false;
      if (isChampionshipWeek) {
        const semifinalWeek = currentLeagueSettings.scheduleSettings.matchupPeriodCount + 1;
        const semifinalLosers = matchupsBatch
          .filter(m => m.week == semifinalWeek && m.winLoss === 2)
          .map(m => m.manager);
        const bothLostInSemis = semifinalLosers.includes(homeManager) && semifinalLosers.includes(awayManager);
        isThirdPlaceGame = bothLostInSemis;
      }
      const isChampionship = isChampionshipWeek && !isThirdPlaceGame;
      const isLosersBacketGame = false;
      const homeTeamBonus = 2;

      const storedYear = Number(seasonId) || pointerYear;
      const matchupRows = [
        { manager: homeManager, week: periodId, year: storedYear, vs: awayManager, isHomeGame: true, winLoss: homeOutcome, score: homeScore + homeTeamBonus, matchupTotal: awayScore + homeScore + homeTeamBonus, pointDiff: (homeScore + homeTeamBonus) - awayScore, isThirdPlaceGame, isChampionship, isLosersBacketGame },
        { manager: awayManager, week: periodId, year: storedYear, vs: homeManager, isHomeGame: false, winLoss: awayOutcome, score: awayScore, matchupTotal: awayScore + homeScore + homeTeamBonus, pointDiff: awayScore - (homeScore + homeTeamBonus), isThirdPlaceGame, isChampionship, isLosersBacketGame }
      ];
      matchupsBatch.push(...matchupRows);
      if (historyEntries.length) {
        const batchKeys = new Set(historyBatch.map(h => [h.player, h.manager ?? '', h.week, h.year].join('|')));
        const deduped = historyEntries.filter(h => {
          const k = [h.player, h.manager ?? '', h.week, h.year].join('|');
          if (batchKeys.has(k)) return false;
          batchKeys.add(k);
          return true;
        });
        historyBatch.push(...deduped);
      }

      loadingDiv.innerHTML = 'Uploading Matchup ' + periodId + ', Year ' + pointerYear;
      historyUpdatesCompleted += historyEntries.length;
      if (scheduleItems.length > 0) {
        const next = scheduleItems.shift();
        await addMatchupBoxscoreToDB(tabId, next, index + 1, next.matchupPeriodId, pointerYear, seasonId, ownerLookup, scheduleItems.length > 0, scheduleItems, currentLeagueSettings, matchupsBatch, historyBatch);
      } else {
        try {
          fixThirdPlaceGameInBatch(matchupsBatch, currentLeagueSettings, Number(seasonId) || pointerYear);
          await appendMatchupsAndHistory(leagueId, matchupsBatch, historyBatch);
        } catch (storageErr) {
          debugLog('Update: storage failed', storageErr?.message || storageErr);
          console.warn('Storage failed for year', pointerYear, storageErr);
        }
        lastSync = lastDate;
        leagueLocalStorage.lastSync = lastSync;
        chrome.storage.sync.set({ [dbName]: leagueLocalStorage });
      }
    } else if (scheduleItems.length > 0) {
      const next = scheduleItems.shift();
      await addMatchupBoxscoreToDB(tabId, next, index + 1, next.matchupPeriodId, pointerYear, seasonId, ownerLookup, scheduleItems.length > 0, scheduleItems, currentLeagueSettings, matchupsBatch, historyBatch);
    } else {
      try {
        fixThirdPlaceGameInBatch(matchupsBatch, currentLeagueSettings, Number(seasonId) || pointerYear);
        await appendMatchupsAndHistory(leagueId, matchupsBatch, historyBatch);
      } catch (storageErr) {
        debugLog('Update: storage failed', storageErr?.message || storageErr);
        console.warn('Storage failed for year', pointerYear, storageErr);
      }
      lastSync = lastDate;
      leagueLocalStorage.lastSync = lastSync;
      chrome.storage.sync.set({ [dbName]: leagueLocalStorage });
    }
  } else if (scheduleItems.length > 0) {
    const next = scheduleItems.shift();
    await addMatchupBoxscoreToDB(tabId, next, index + 1, next.matchupPeriodId, pointerYear, seasonId, ownerLookup, scheduleItems.length > 0, scheduleItems, currentLeagueSettings, matchupsBatch, historyBatch);
  } else {
    try {
      fixThirdPlaceGameInBatch(matchupsBatch, currentLeagueSettings, Number(seasonId) || pointerYear);
      await appendMatchupsAndHistory(leagueId, matchupsBatch, historyBatch);
    } catch (storageErr) {
      debugLog('Update: storage failed', storageErr?.message || storageErr);
      console.warn('Storage failed for year', pointerYear, storageErr);
    }
    lastSync = lastDate;
    leagueLocalStorage.lastSync = lastSync;
    chrome.storage.sync.set({ [dbName]: leagueLocalStorage });
  }
};

const isEndOfDatabaseUpdates = (lastDate, pointerYear, periodId, isChampionship, isThirdPlaceGame, hasNextMatchup) => {
  if (lastDate === (pointerYear + '-' + periodId)) {
    // check if the last date in the queue is the current pointer date
    if (isChampionship && (!leagueLocalStorage.trackLosers && !leagueLocalStorage.track3rdPlaceGame)) {
      // if championship week, in a league not counting losers bracket or 3rd place games
      // return immediately because we only process one matchup record for the date
      return true;
    } else if (leagueLocalStorage.trackLosers && !hasNextMatchup) {
      // if tracking losers, return when we are on the last matchup of the week
      return true;
    } else if (leagueLocalStorage.track3rdPlaceGame && isThirdPlaceGame) {
      // if tracking 3rd place but not other loser and it is third place game, return true
      return true;
    } else if (!hasNextMatchup) {
      // if not the championship game and not tracking any losers, then return when there
      // are no matchups left to process for the week
      return true;
    }
  } return false;
}

// Refresh Record Book and History tables after Update (runs in background)
const refreshAllTables = () => {
  loadRecordBook(true);
  loadHistory(true);
};

createTables = async () => {
  const debugEl = document.getElementById('debug-log');
  if (debugEl) debugEl.textContent = '';
  debugLog('createTables start', { leagueId, lastSync, firstYear, dbName });
  const effectiveFirstYear = (firstYear != null && !isNaN(firstYear))
    ? Math.min(parseInt(firstYear, 10), currentYear)
    : Math.max(2007, currentYear - 20);
  let yearPointer = (lastSync) ? parseInt(lastSync.split("-")[0], 10) : effectiveFirstYear;
  let weekPointer = (lastSync) ? parseInt(lastSync.split("-")[1], 10) : 1;
  let initialRun = true;
  try {
    const [tab] = await chrome.tabs.query({ url: '*://fantasy.espn.com/*' });
    if (!tab) {
      alert('Keep your ESPN league tab open while updating.');
      enableButtons();
      return;
    }
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['js/espn-fetch.js'] });
    const tabId = tab.id;
    boxscoreCache = {};
    const updateEndYear = Math.max(currentYear || CALENDAR_YEAR, CALENDAR_YEAR);
    for (; yearPointer <= updateEndYear; yearPointer++) {
      periodIndex = {};
      const useFullUrl = yearPointer === currentYear || yearPointer === currentYear - 1;
      const mainUrl = useFullUrl
        ? `https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/seasons/${yearPointer}/segments/0/leagues/${leagueId}?view=mLiveScoring&view=mMatchupScore&view=mRoster&view=mSettings&view=mStandings&view=mStatus&view=mTeam&view=modular&view=mNav`
        : yearPointer < 2018
          ? `https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/leagueHistory/${leagueId}?view=mLiveScoring&view=mMatchupScore&view=mRoster&view=mSettings&view=mStandings&view=mStatus&view=mTeam&view=modular&view=mNav&seasonId=${yearPointer}`
          : `https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/seasons/${yearPointer}/segments/0/leagues/${leagueId}?view=mSettings&view=mTeam&view=modular&view=mNav`;
      let mainData;
      try {
        mainData = await fetchViaContentScript(tabId, mainUrl);
      } catch (err) {
        if (err.message && (err.message.includes('Not Found') || err.message.includes('404'))) {
          console.warn('Year', yearPointer, 'not found (404) - skipping');
          continue;
        }
        throw err;
      }
      if (!mainData) {
        console.warn('ESPN returned empty for year', yearPointer, '- skipping');
        continue;
      }
      const yearData = (yearPointer < 2018) ? mainData[0] : mainData;
      leagueSettings = yearData?.settings;
      settingsMap[yearPointer] = leagueSettings;
      if (!leagueSettings) {
        alert("Private League. API request denied.");
        enableButtons();
        return;
      }
      const teamInfo = yearData.teams || [];
      members = yearData.members || members;
      const ownerMap = parseTeams(teamInfo, yearPointer, leagueLocalStorage);
      memberMap = {};
      teamInfo.forEach(t => { memberMap[t.id] = t.primaryOwner; });
      const seasonId = yearData.seasonId;
      const finalScoringPeriod = yearData.status?.finalScoringPeriod ?? ((leagueSettings?.scheduleSettings?.matchupPeriodCount || 14) + 4);
      const fetchTrans = yearPointer >= 2019 ? fetchTransactionItemsRaw(tabId, leagueId, yearPointer, finalScoringPeriod, debugLog) : Promise.resolve([]);
      const fetchTrades = yearPointer >= 2019 ? fetchTradeActivityFromCommunication(tabId, leagueId, yearPointer, debugLog) : Promise.resolve([]);
      const [draftPicks, transItems, tradeItems] = await Promise.all([
        fetchDraftPicksRaw(tabId, leagueId, yearPointer, debugLog),
        fetchTrans,
        fetchTrades
      ]);
      const mergedTransItems = [...transItems, ...tradeItems];
      const allPlayerIds = [...new Set([
        ...draftPicks.map(p => p.playerId),
        ...mergedTransItems.map(t => t.playerId)
      ])].filter(Boolean);
      const playerMap = await buildPlayerMapForYear(tabId, leagueId, yearPointer, allPlayerIds, debugLog);
      const draftRows = parseDraftPicksIntoRows(draftPicks, yearPointer, ownerMap, memberMap, playerMap);
      const transRows = parseTransactionItemsIntoRows(mergedTransItems, yearPointer, ownerMap, memberMap, playerMap, debugLog);
      if (draftPicks.length || mergedTransItems.length || draftRows.length || transRows.length) {
        debugLog('Draft/trans ' + yearPointer, { picks: draftPicks.length, transItems: mergedTransItems.length, trades: tradeItems.length, playerMapSize: Object.keys(playerMap).length, draftRows: draftRows.length, transRows: transRows.length });
      }
      if (draftRows.length || transRows.length) {
        await appendDraftsAndTransactions(leagueId, draftRows, transRows);
      }
      const extractSchedule = (data) => {
        if (!data) return [];
        const arr = data.schedule || data.scheduleItems || [];
        return Array.isArray(arr) ? arr.filter(Boolean) : (arr && typeof arr === 'object' ? Object.values(arr).filter(Boolean) : []);
      };
      let scheduleItems;
      if (useFullUrl) {
        scheduleItems = extractSchedule(mainData);
      } else if (yearPointer < 2018) {
        scheduleItems = extractSchedule(yearData);
      } else {
        scheduleItems = [];
      }
      if (!scheduleItems.length) {
        try {
          const schedUrl = `https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/leagueHistory/${leagueId}?seasonId=${yearPointer}&view=mMatchup&view=mMatchupScore`;
          const schedData = await fetchViaContentScript(tabId, schedUrl);
          const sched = Array.isArray(schedData) ? schedData[0] : schedData;
          scheduleItems = extractSchedule(sched);
        } catch (schedErr) {
          debugLog('Schedule fetch failed for year ' + yearPointer, schedErr?.message || schedErr);
        }
      }
      if (!scheduleItems.length && yearPointer >= currentYear - 1) {
        try {
          const altUrl = `https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/seasons/${yearPointer}/segments/0/leagues/${leagueId}?view=mMatchup&view=mMatchupScore`;
          const altData = await fetchViaContentScript(tabId, altUrl);
          scheduleItems = extractSchedule(altData);
        } catch (altErr) {
          debugLog('Alt schedule fetch failed for year ' + yearPointer, altErr?.message || altErr);
        }
      }
      let week = scheduleItems.shift();
      if (!week) {
        debugLog('Update: year ' + yearPointer + ' - no schedule, skipping');
        continue;
      }
      if (initialRun) {
        while (week && weekPointer !== week.matchupPeriodId) week = scheduleItems.shift();
        if (!week) continue;
        if (lastSync && currentYear == yearPointer && (currentWeek || 1) == weekPointer) {
          debugLog('already up to date');
          alert("Database Update Complete");
          refreshAllTables();
          enableButtons();
          return;
        }
      } else if (lastSync && currentYear == yearPointer && (currentWeek || 1) == weekPointer) {
        const matchupPeriods = Object.keys(settingsMap[yearPointer - 1]?.scheduleSettings?.matchupPeriods || {});
        lastDate = (weekPointer === 1) ? "" + (yearPointer - 1) + "-" + matchupPeriods[matchupPeriods.length - 1] : "" + yearPointer + "-" + (weekPointer - 1);
        refreshAllTables();
        enableButtons();
        return;
      }
      initialRun = false;
      lastDate = yearPointer + '-' + weekPointer;
      totalHistoryUpdates = 0;
      historyUpdatesCompleted = 0;
      debugLog('Update: year ' + yearPointer);
      await prefetchBoxscoresForYear(tabId, yearPointer, week, scheduleItems, leagueSettings);
      await addMatchupBoxscoreToDB(tabId, week, 0, weekPointer, yearPointer, seasonId, ownerMap, scheduleItems.length > 0, scheduleItems, leagueSettings);
    }
    alert('Database Update Complete');
    refreshAllTables();
    enableButtons();
  } catch (e) {
    debugLog('createTables ERROR', e?.message || String(e));
    alert("Update failed: " + (e.message || e));
    enableButtons();
  }
};

disableButtons = () => {
  let buttons = document.getElementsByTagName('button');
  for(var b = 0; b < buttons.length; b++) {
    buttons[b].setAttribute('disabled','disabled');
  }
  loadingDiv.innerHTML = 'Updating...';
  loadingDiv.style.display = 'inline-block';
}

enableButtons = () => {
  let buttons = document.getElementsByTagName('button');
  for(var b = 0; b < buttons.length; b++) {
    buttons[b].removeAttribute('disabled');
  }
  loadingDiv.style.display = 'none';
}

updateDatabase.onclick = async () => {
  alert("Warning: Do not close the extension popup while database is updating.");
  noOwnerCount = 0;
  disableButtons();
  try {
    if (lastSync === null) {
      if (leagueDBNames.indexOf(dbName) === -1) {
        leagueDBNames = leagueDBNames.length === 0 ? [dbName] : [...leagueDBNames, dbName];
        leagueNameMap[dbName] = leagueName;
      }
      await clearLeagueData(leagueId);
      await initLeagueStorage(leagueId);
      chrome.storage.sync.set({ leagueDBNames, leagueNameMap });
    }
    await createTables();
  } catch (e) {
    alert("Update failed: " + (e.message || e));
    enableButtons();
  }
};

function escapeCsv(val) {
  if (val == null) return '';
  const s = String(val);
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}

function toCsv(headers, rows) {
  return [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
}

function matchupsToCsv(matchups) {
  const headers = ['year', 'week', 'manager', 'vs', 'score', 'matchupTotal', 'pointDiff', 'winLoss', 'isHomeGame', 'isChampionship'];
  const winLossLabel = (w) => (w === 1 ? 'W' : w === 2 ? 'L' : 'T');
  const rows = matchups.map(m => [
    m.year,
    m.week,
    escapeCsv(m.manager),
    escapeCsv(m.vs),
    m.score,
    m.matchupTotal,
    m.pointDiff,
    winLossLabel(m.winLoss),
    m.isHomeGame,
    !!m.isChampionship
  ]);
  return toCsv(headers, rows);
}

function historyToCsv(history) {
  const headers = ['year', 'week', 'manager', 'player', 'playerPosition', 'score'];
  const rows = history.map(h => [h.year, h.week, escapeCsv(h.manager), escapeCsv(h.player), h.playerPosition || '', h.score].map(v => escapeCsv(v)));
  return toCsv(headers, rows);
}

function draftsToCsv(drafts) {
  const headers = ['year', 'manager', 'player', 'playerId', 'playerPosition', 'roundId', 'roundPickNumber', 'bidAmount', 'keeper', 'teamId'];
  const rows = drafts.map(d => [
    d.year,
    escapeCsv(d.manager),
    escapeCsv(d.player),
    d.playerId,
    d.playerPosition || '',
    d.roundId,
    d.roundPickNumber,
    d.bidAmount ?? '',
    !!d.keeper,
    d.teamId ?? ''
  ].map(v => escapeCsv(v)));
  return toCsv(headers, rows);
}

function transactionsToCsv(transactions) {
  const headers = ['year', 'week', 'manager', 'player', 'playerId', 'playerPosition', 'type', 'transactionType', 'teamId'];
  const rows = transactions.map(t => [
    t.year,
    t.week,
    escapeCsv(t.manager),
    escapeCsv(t.player),
    t.playerId,
    t.playerPosition || '',
    t.type || '',
    t.transactionType || '',
    t.teamId ?? ''
  ].map(v => escapeCsv(v)));
  return toCsv(headers, rows);
}

function rankingsToCsv(rankings) {
  const headers = ['year', 'week', 'manager', 'place', 'description'];
  const rows = rankings.map(r => [
    r.year,
    r.week,
    escapeCsv(r.manager),
    r.place ?? r.ranking ?? '',
    escapeCsv(r.description ?? '')
  ]);
  return toCsv(headers, rows);
}

function triggerDownload(content, filename) {
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

downloadCsvBtn.onclick = async () => {
  if (!leagueId) {
    alert('Open your ESPN league page first.');
    return;
  }
  try {
    const { matchups, history, drafts, transactions, rankings } = await getLeagueData(leagueId);
    const leagueName = (leagueNameMap && leagueNameMap['league-' + leagueId]) ? leagueNameMap['league-' + leagueId].replace(/[^a-zA-Z0-9]/g, '_') : leagueId;
    const prefix = leagueName + '_';
    const files = [];
    if (matchups?.length) files.push({ csv: matchupsToCsv(matchups), name: prefix + 'matchups.csv' });
    if (history?.length) files.push({ csv: historyToCsv(history), name: prefix + 'history.csv' });
    if (drafts?.length) files.push({ csv: draftsToCsv(drafts), name: prefix + 'drafts.csv' });
    if (transactions?.length) files.push({ csv: transactionsToCsv(transactions), name: prefix + 'transactions.csv' });
    if (rankings?.length) files.push({ csv: rankingsToCsv(rankings), name: prefix + 'rankings.csv' });
    if (files.length === 0) {
      alert('No data to export. Run Update first.');
      return;
    }
    for (let i = 0; i < files.length; i++) {
      if (i > 0) await new Promise(r => setTimeout(r, 200));
      triggerDownload(files[i].csv, files[i].name);
    }
  } catch (e) {
    alert('Export failed: ' + (e?.message || e));
  }
};

deleteDatabase.onclick = async () => {
  const shouldDelete = confirm('Are you sure you want to delete the data from your database?');
  if (!shouldDelete) return;
  const shouldDeleteRankings = confirm('Would you like to clear all league data (matchups, history, rankings)? \n(Cancel will keep rankings but delete matchups and history)');
  try {
    const data = await getLeagueData(leagueId);
    if (shouldDeleteRankings) {
      await clearLeagueData(leagueId);
    } else {
      await saveLeagueData(leagueId, { matchups: [], history: [], rankings: data.rankings });
    }
    leagueLocalStorage.lastSync = null;
    lastSync = null;
    chrome.storage.sync.set({ [dbName]: leagueLocalStorage });
    alert('Database deletion complete');
  } catch (e) {
    alert('Database deletion failed. Please try again');
  }
};

const loadRecordBook = async (suppressAlerts = false) => {
  const tableEl = document.getElementById('record-book-table');
  if (!tableEl || !leagueId) return;
  const debugEl = document.getElementById('debug-log');
  if (debugEl) debugEl.textContent = '';
  try {
    tableEl.innerHTML = '<p class="tab-loading">Loading...</p>';
    debugLog('Record Book: start', { firstYear, currentYear });
    const startYear = (firstYear != null && !isNaN(firstYear)) ? Math.min(parseInt(firstYear, 10), currentYear) : Math.max(2007, currentYear - 20);
    const endYear = Math.max(parseInt(currentYear, 10) || CALENDAR_YEAR, CALENDAR_YEAR);
    const yearList = yearRangeGenerator(startYear, endYear);
    if (yearList.length === 0) {
      if (!suppressAlerts) alert('Could not determine year range. Open your ESPN league page and try again.');
      return;
    }
    const [tab] = await chrome.tabs.query({ url: '*://fantasy.espn.com/*' });
    if (!tab) {
      if (!suppressAlerts) alert('Keep your ESPN league tab open to load Record Book (required for private leagues).');
      return;
    }
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['js/espn-fetch.js'] });
    const { leagueSettingsMap, ownerIdToName } = await getLeagueSettingsViaContentScript(tab.id, yearList, leagueId, debugLog);
    debugLog('Record Book: settings loaded', { years: Object.keys(leagueSettingsMap).filter(y => leagueSettingsMap[y]).length });
    const onReady = (result) => {
      tableEl.innerHTML = result;
      debugLog('Record Book: done');
    };
    await mergeDataIntoRecordBook(leagueId, positions, leagueSettingsMap, leagueLocalStorage, ownerIdToName, onReady);
  } catch (e) {
    debugLog('Record Book: error', { msg: e?.message || String(e) });
    if (!suppressAlerts) alert('Record Book failed: ' + (e?.message || e));
    console.error('Record Book error', e);
  }
};

// Tab switching - load content when switching to a tab (if empty)
document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const tabId = btn.getAttribute('data-tab');
    document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
    document.querySelectorAll('.tab-content').forEach((c) => c.classList.remove('active'));
    btn.classList.add('active');
    const content = document.getElementById(tabId + '-tab');
    if (content) content.classList.add('active');
    if (tabId === 'record-book') {
      const rb = document.getElementById('record-book-table');
      if (rb && !rb.innerHTML.trim()) loadRecordBook(true);
    } else if (tabId === 'history') {
      const ht = document.getElementById('history-table');
      if (ht && !ht.innerHTML.trim()) loadHistory(true);
    } else if (tabId === 'team-performance') {
      loadTeamPerformanceTab(true);
    }
  });
});

const loadHistory = async (suppressAlerts = false) => {
  const tableEl = document.getElementById('history-table');
  if (!tableEl || !leagueId) return;
  const debugEl = document.getElementById('debug-log');
  if (debugEl) debugEl.textContent = '';
  try {
    tableEl.innerHTML = '<p class="tab-loading">Loading...</p>';
    debugLog('History: start', { firstYear, currentYear });
    const startYear = (firstYear != null && !isNaN(firstYear)) ? Math.min(parseInt(firstYear, 10), currentYear) : Math.max(2007, currentYear - 20);
    const endYear = Math.max(parseInt(currentYear, 10) || CALENDAR_YEAR, CALENDAR_YEAR);
    const yearList = yearRangeGenerator(startYear, endYear);
    if (yearList.length === 0) {
      if (!suppressAlerts) alert('Could not determine year range. Open your ESPN league page and try again.');
      return;
    }
    const [tab] = await chrome.tabs.query({ url: '*://fantasy.espn.com/*' });
    if (!tab) {
      if (!suppressAlerts) alert('Keep your ESPN league tab open to load History (required for private leagues).');
      return;
    }
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['js/espn-fetch.js'] });
    const { leagueSettingsMap, ownerIdToName } = await getLeagueSettingsViaContentScript(tab.id, yearList, leagueId, debugLog);
    debugLog('History: settings loaded', { years: Object.keys(leagueSettingsMap).filter(y => leagueSettingsMap[y]).length });
    const onReady = (result) => {
      tableEl.innerHTML = result;
      debugLog('History: done');
    };
    await getAllTimeTeamPerformance(leagueId, leagueSettingsMap, ownerIdToName, leagueLocalStorage, onReady);
  } catch (e) {
    debugLog('History: error', { msg: e?.message || String(e) });
    if (!suppressAlerts) alert('History failed: ' + (e?.message || e));
    console.error('History error', e);
  }
};

let teamPerformanceTabLoaded = false;
let cachedLeagueSettingsMap = null;
let cachedOwnerIdToName = null;

const loadTeamPerformanceTab = async (suppressAlerts = false) => {
  const dashboardEl = document.getElementById('team-dashboard');
  const selectEl = document.getElementById('team-select');
  if (!dashboardEl || !selectEl || !leagueId) return;
  const debugEl = document.getElementById('debug-log');
  if (debugEl) debugEl.textContent = '';
  try {
    const startYear = (firstYear != null && !isNaN(firstYear)) ? Math.min(parseInt(firstYear, 10), currentYear) : Math.max(2007, currentYear - 20);
    const endYear = Math.max(parseInt(currentYear, 10) || CALENDAR_YEAR, CALENDAR_YEAR);
    const yearList = yearRangeGenerator(startYear, endYear);
    if (yearList.length === 0) {
      if (!suppressAlerts) alert('Could not determine year range. Open your ESPN league page and try again.');
      return;
    }
    const [tab] = await chrome.tabs.query({ url: '*://fantasy.espn.com/*' });
    if (!tab) {
      if (!suppressAlerts) alert('Keep your ESPN league tab open to load Team Performance (required for private leagues).');
      return;
    }
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['js/espn-fetch.js'] });
    const { leagueSettingsMap, ownerIdToName } = await getLeagueSettingsViaContentScript(tab.id, yearList, leagueId, debugLog);
    cachedLeagueSettingsMap = leagueSettingsMap;
    cachedOwnerIdToName = ownerIdToName;
    debugLog('Team Performance: settings loaded', { years: Object.keys(leagueSettingsMap).filter(y => leagueSettingsMap[y]).length });
    const response = await chrome.storage.sync.get(['league-' + leagueId]);
    const syncData = response['league-' + leagueId] || {};
    const leagueDict = { ...(leagueLocalStorage || {}), ...syncData, ownerIdToName: ownerIdToName || {} };
    await loadTeamDropdown(leagueId, leagueDict, selectEl);
    teamPerformanceTabLoaded = true;
    let selected = selectEl.value;
    // Auto-select first team if none selected
    if (!selected && selectEl.options.length > 1) {
      selectEl.selectedIndex = 1;
      selected = selectEl.options[1].value;
    }
    if (selected) {
      await renderTeamDashboard(leagueId, selected, leagueSettingsMap, ownerIdToName, leagueLocalStorage, dashboardEl);
    } else {
      dashboardEl.innerHTML = '<p class="team-dashboard-empty">Select a team to view performance.</p>';
    }
    debugLog('Team Performance: dropdown loaded');
  } catch (e) {
    debugLog('Team Performance: error', { msg: e?.message || String(e) });
    if (!suppressAlerts) alert('Team Performance failed: ' + (e?.message || e));
    console.error('Team Performance error', e);
  }
};

const teamSelectEl = document.getElementById('team-select');
if (teamSelectEl) {
  teamSelectEl.addEventListener('change', async () => {
    const selected = teamSelectEl.value;
    const dashboardEl = document.getElementById('team-dashboard');
    if (!dashboardEl || !leagueId || !teamPerformanceTabLoaded) return;
    let leagueSettingsMap = cachedLeagueSettingsMap;
    let ownerIdToName = cachedOwnerIdToName;
    if (!leagueSettingsMap) {
      const startYear = (firstYear != null && !isNaN(firstYear)) ? Math.min(parseInt(firstYear, 10), currentYear) : Math.max(2007, currentYear - 20);
      const endYear = Math.max(parseInt(currentYear, 10) || CALENDAR_YEAR, CALENDAR_YEAR);
      const yearList = yearRangeGenerator(startYear, endYear);
      const [tab] = await chrome.tabs.query({ url: '*://fantasy.espn.com/*' });
      if (!tab) return;
      const result = await getLeagueSettingsViaContentScript(tab.id, yearList, leagueId, debugLog);
      leagueSettingsMap = result.leagueSettingsMap;
      ownerIdToName = result.ownerIdToName;
    }
    await renderTeamDashboard(leagueId, selected, leagueSettingsMap, ownerIdToName, leagueLocalStorage, dashboardEl);
  });
}
