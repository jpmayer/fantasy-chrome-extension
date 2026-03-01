'use strict';

const LEAGUE_DATA_KEY = (leagueId) => `league-${leagueId}-data`;

async function getLeagueData(leagueId) {
  const key = LEAGUE_DATA_KEY(leagueId);
  const result = await chrome.storage.local.get(key);
  const data = result[key] || {};
  return {
    matchups: data.matchups || [],
    history: data.history || [],
    rankings: data.rankings || [],
    drafts: data.drafts || [],
    transactions: data.transactions || []
  };
}

async function initLeagueStorage(leagueId) {
  const key = LEAGUE_DATA_KEY(leagueId);
  const result = await chrome.storage.local.get(key);
  const existing = result[key] || {};
  const data = {
    matchups: existing.matchups || [],
    history: existing.history || [],
    rankings: existing.rankings || [],
    drafts: existing.drafts || [],
    transactions: existing.transactions || []
  };
  await chrome.storage.local.set({ [key]: data });
  return data;
}

async function saveLeagueData(leagueId, data) {
  const key = LEAGUE_DATA_KEY(leagueId);
  await chrome.storage.local.set({ [key]: data });
}

async function saveMatchups(leagueId, matchups) {
  const { history, rankings, drafts, transactions } = await getLeagueData(leagueId);
  await saveLeagueData(leagueId, { matchups, history, rankings, drafts, transactions });
}

async function saveHistory(leagueId, history) {
  const { matchups, rankings, drafts, transactions } = await getLeagueData(leagueId);
  await saveLeagueData(leagueId, { matchups, history, rankings, drafts, transactions });
}

async function saveRankings(leagueId, rankings) {
  const { matchups, history, drafts, transactions } = await getLeagueData(leagueId);
  await saveLeagueData(leagueId, { matchups, history, rankings, drafts, transactions });
}

async function appendMatchups(leagueId, newMatchups) {
  const data = await getLeagueData(leagueId);
  data.matchups = data.matchups.concat(newMatchups);
  await saveLeagueData(leagueId, data);
}

async function appendHistory(leagueId, newHistory) {
  const data = await getLeagueData(leagueId);
  data.history = data.history.concat(newHistory);
  await saveLeagueData(leagueId, data);
}

const historyDedupeKey = (h) => [h.player, h.manager ?? '', h.week, h.year].join('|');

// Batch append matchups and history in one storage read+write (faster than separate appends)
async function appendMatchupsAndHistory(leagueId, newMatchups, newHistory) {
  const data = await getLeagueData(leagueId);
  data.matchups = data.matchups.concat(newMatchups);
  const existingKeys = new Set((data.history || []).map(historyDedupeKey));
  const dedupedHistory = (newHistory || []).filter(h => {
    const k = historyDedupeKey(h);
    if (existingKeys.has(k)) return false;
    existingKeys.add(k);
    return true;
  });
  data.history = data.history.concat(dedupedHistory);
  await saveLeagueData(leagueId, data);
}

const draftDedupeKey = (d) => [d.playerId, d.manager ?? '', d.year].join('|');
const transactionDedupeKey = (t) => [t.playerId, t.manager ?? '', t.year, t.week, t.type, t.topicId ?? ''].join('|');

async function appendDrafts(leagueId, newDrafts) {
  const data = await getLeagueData(leagueId);
  const existingKeys = new Set((data.drafts || []).map(draftDedupeKey));
  const deduped = (newDrafts || []).filter(d => {
    const k = draftDedupeKey(d);
    if (existingKeys.has(k)) return false;
    existingKeys.add(k);
    return true;
  });
  data.drafts = data.drafts.concat(deduped);
  await saveLeagueData(leagueId, data);
}

async function appendTransactions(leagueId, newTransactions) {
  const data = await getLeagueData(leagueId);
  const existingKeys = new Set((data.transactions || []).map(transactionDedupeKey));
  const deduped = (newTransactions || []).filter(t => {
    const k = transactionDedupeKey(t);
    if (existingKeys.has(k)) return false;
    existingKeys.add(k);
    return true;
  });
  data.transactions = data.transactions.concat(deduped);
  await saveLeagueData(leagueId, data);
}

// When re-fetching trades with topicId, remove legacy rows (no topicId) for same logical trade
const tradeRowLogicalKey = (t) => [t.playerId, t.manager ?? '', t.year, t.week, t.type].join('|');

async function appendDraftsAndTransactions(leagueId, newDrafts, newTransactions) {
  const data = await getLeagueData(leagueId);
  const draftKeys = new Set((data.drafts || []).map(draftDedupeKey));
  const dedupedDrafts = (newDrafts || []).filter(d => {
    const k = draftDedupeKey(d);
    if (draftKeys.has(k)) return false;
    draftKeys.add(k);
    return true;
  });
  const newWithTopicId = new Set((newTransactions || []).filter(t => t.topicId).map(tradeRowLogicalKey));
  if (newWithTopicId.size) {
    data.transactions = (data.transactions || []).filter(t => {
      const logical = tradeRowLogicalKey(t);
      if (!t.topicId && newWithTopicId.has(logical)) return false;
      return true;
    });
  }
  const transKeys = new Set((data.transactions || []).map(transactionDedupeKey));
  const dedupedTrans = (newTransactions || []).filter(t => {
    const k = transactionDedupeKey(t);
    if (transKeys.has(k)) return false;
    transKeys.add(k);
    return true;
  });
  data.drafts = data.drafts.concat(dedupedDrafts);
  data.transactions = data.transactions.concat(dedupedTrans);
  await saveLeagueData(leagueId, data);
}

async function appendRankings(leagueId, newRankings) {
  const data = await getLeagueData(leagueId);
  data.rankings = data.rankings.concat(newRankings);
  await saveLeagueData(leagueId, data);
}

async function clearLeagueData(leagueId) {
  const key = LEAGUE_DATA_KEY(leagueId);
  await chrome.storage.local.remove(key);
}
