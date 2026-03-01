# Trade Data Research

This document describes the ESPN Fantasy API data flow for trades and how the extension processes it.

## Data Sources

### 1. mTransactions2 (legacy / add-drop only)

- **Endpoint:** `view=mTransactions2&scoringPeriodId={week}` on the league URL
- **Returns:** `transactions[]` with `type` (FREEAGENT, WAIVER, TRADE_ACCEPT, TRADE_UPHOLD, etc.)
- **Trade items:** Each transaction has `items[]` with `playerId`, `type` (ADD, DROP, TRADED)
- **Reality:** Per conversation notes, mTransactions2 often does **not** return trade-type transactions—only FREEAGENT and WAIVER. So trades are primarily sourced from the communication feed.

### 2. kona_league_communication (activity feed)

- **Endpoint:** `/{leagueId}/communication?view=kona_league_communication`
- **Requires:** `x-fantasy-filter` header (triggers CORS preflight, so we use extension-context fetch with cookies)
- **Availability:** 2019+ only; 404 "Communication Group does not exist" for leagues without activity feed
- **Filter used:**
  ```json
  {
    "topics": {
      "filterType": { "value": ["ACTIVITY_TRANSACTIONS"] },
      "filterIncludeMessageTypeIds": { "value": [244] },
      "limit": 100
    }
  }
  ```

## Message Types (ACTIVITY_MAP from espn-api)

| ID  | Action       | Message field for team |
|-----|--------------|--------------------------|
| 178 | FA ADDED     | `to`                     |
| 179 | DROPPED      | `to`                     |
| 180 | WAIVER ADDED | `to`                     |
| 181 | DROPPED      | `to`                     |
| 239 | DROPPED      | `for`                    |
| 244 | **TRADED**   | **`from`**               |

For TRADED (244): `msg.from` = team ID that traded the player away. `msg.targetId` = playerId.

## Topic / Message Structure

Each **topic** = one trade (or one add/drop activity). A topic has:

- `id` – unique topic ID (use for grouping trades)
- `context` – may include `scoringPeriodId` (week)
- `scoringPeriodId` – fallback for week
- `messages[]` – each message is one player action
  - `messageTypeId` – 244 for TRADED
  - `from` – team ID (integer, e.g. 1, 2, 3) that gave up the player
  - `targetId` – playerId
  - `for`, `to` – used for other message types

**Example (2-team trade):**
- Topic A: 4 messages
  - msg1: from=1, targetId=101 (Team 1 gave up Player 101)
  - msg2: from=1, targetId=102 (Team 1 gave up Player 102)
  - msg3: from=2, targetId=201 (Team 2 gave up Player 201)
  - msg4: from=2, targetId=202 (Team 2 gave up Player 202)

## ID Mapping

- **teamId** (from `msg.from`): ESPN roster/team ID (1, 2, 3, …)
- **memberMap**: `teamId → primaryOwner` (owner UUID)
- **ownerMap**: `ownerId → display name` (from `parseTeams`)
- **Flow:** `msg.from` → `memberMap[teamId]` → `ownerId` → `ownerMap[ownerId]` → manager display name

If `memberMap[teamId]` is undefined, the trade row is skipped. This can happen if the communication API uses a different ID scheme than the teams in that year's data.

## Storage Schema (transactions)

```js
{
  manager,      // canonical display name
  year,
  week,
  player,
  playerId,
  playerPosition,
  type,         // 'TRADED', 'ADD', 'DROP'
  transactionType,  // 'TRADE', 'TRADE_ACCEPT', etc.
  teamId,
  topicId       // from topic.id - groups messages into one trade
}
```

## Display Logic (getTradesForDisplay)

1. Filter to trade transaction types (TRADE, TRADE_ACCEPT, TRADE_UPHOLD)
2. Group by:
   - With `topicId`: `(year, week, topicId, manager)` – one row per manager per trade
   - Without `topicId`: `(year, week, manager)` – fallback (can merge multiple trades)
3. For TRADED-only groups: "Gave Up" = this manager's traded players; "Got" = other managers' traded players in the **same topic** (same trade)
4. Sort by year desc, week desc

## Debug Logging

When you run **Update** and then **Load Trades**, the debug log shows:

- **Trade API sample topic** – raw structure of first topic (keys, sample messages)
- **Trade activity {year}** – count of items and topics
- **parseTransactionItemsIntoRows skipped** – if trades were dropped (team ID not in memberMap, or player not in playerMap)
- **getTradesForDisplay input** – transaction counts, topicId usage, sample rows
- **getTradesForDisplay output** – row count and sample

## Common Issues

1. **Multiple trades merged:** Old data without `topicId` groups by (year, week, manager). Re-run Update to fetch with topicId.
2. **"Got" column empty:** Trade partners must be in the same topic. If topicId is missing or wrong, matching fails.
3. **Trades missing entirely:** Communication endpoint 404 (league has no activity feed), or teamId not in memberMap (ID mismatch), or player filtered out (K/D/ST skipped).
4. **Wrong manager:** memberMap uses `teams[].id` → `primaryOwner`. If `msg.from` is something other than team ID, mapping breaks.
