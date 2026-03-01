const generatePowerRanking = async (rankingList, title, downloadImageFunction) => {
  isOverridePowerRanking = true;
  const { rankings } = await getLeagueData(leagueId);
  const lastWeekRows = rankings.filter(r => r.week == currentWeek - 1 && r.year == selectedYear);
  const lastWeeksRanking = lastWeekRows.length ? {} : null;
  lastWeekRows.forEach(r => {
    lastWeeksRanking[r.manager] = { manager: r.manager, week: r.week, year: r.year, place: r.ranking };
  });

  const response = await chrome.storage.sync.get(['league-' + leagueId]);
  const leagueDict = response['league-' + leagueId] || {};

  let resultString = "<div id='powerRanking'><table>";
  resultString += "<tr><th colspan='5'><h3>" + title + "</h3></th></tr>";
  resultString += "<tr><td class='center'><b>Rank</b></td><td colspan='2' class='center'><b>Team / Record</b></td><td class='center'><b>Trending</b></td><td class='center'><b>Comments</b></td></tr>";
  rankingList.forEach((ranking) => {
    const manager = ranking.manager;
    const record = getTeamRecord(selectedYearLeagueSettings.teams, manager);
    const lwr = (lastWeeksRanking && lastWeeksRanking[manager]) ? lastWeeksRanking[manager] : null;
    resultString += generateHTMLRowForPowerRanking(ranking, record, lwr, leagueDict);
  });
  resultString += "</table></div><style>";
  let circleWidth = 60, circleCount = 0, circleMid = rankingList.length / 2, cicleChild = 3;
  rankingList.forEach(() => {
    const backgroundColor = (circleCount < circleMid) ? "#1D7225;" : "firebrick;";
    resultString += "tr.rank:nth-child(" + cicleChild + ") .ranking { background: " + backgroundColor + " width: " + circleWidth + "px; height: " + circleWidth + "px; line-height: " + circleWidth + "px; }";
    if (circleCount !== circleMid - 1) circleWidth = circleCount < circleMid ? circleWidth - 5 : circleWidth + 5;
    circleCount++;
    cicleChild++;
  });
  resultString += "</style>";
  downloadImageFunction(resultString);
};

const generateHTMLRowForPowerRanking = (ranking, record, lastWeeksRanking, leagueDict) => {
  record = record || { wins: 0, losses: 0, ties: 0, teamName: '', image: '' };
  let delta = (lastWeeksRanking) ? parseInt(ranking.place) - parseInt(lastWeeksRanking.place) : 0;
  let lastWeekPositionString = (lastWeeksRanking) ? 'Last Week: ' + lastWeeksRanking.place : '';
  let managerName = (leagueDict && leagueDict.managerMap && leagueDict.managerMap[ranking.manager]) ? leagueDict.managerMap[ranking.manager] : ranking.manager;
  let resultString = "";
  let teamName = "<div class='manager-name'>" + managerName + "</div>";
  console.log(record);
  if(leagueDict && !leagueDict.hideTeamNames) {
    teamName = "<div class='team-name'>" + record.teamName + "</div><div class='manager-name-under-team'>" + managerName + "</div>";
  }
  if(leagueDict && leagueDict.showTeamPictures) {
    let teamPicture = (leagueDict.managerImageMap[ranking.manager]) ? leagueDict.managerImageMap[ranking.manager]: record.image;
    resultString = "<tr class='rank'> <td><div class='ranking'>" + ranking.place + "</div></td><td class='teamPicture'><img src='" + teamPicture + "'></img></td><td>" + teamName + "<div class='team-record'>" + record.wins + '-' + record.losses + '-' + record.ties + "</div></td><td class='center'><div class='delta-div'><div class='" + getDeltaSymbolClass(delta) + "'></div><div class='delta " + getDeltaClass(delta) + "'>" + getDeltaString(delta) + "</div></div><div class='last-weeks-position'>" + lastWeekPositionString + "</div></td><td class='center'>" + ranking.description + "</td></tr>";
  } else {
    resultString = "<tr class='rank'> <td><div class='ranking'>" + ranking.place + "</div></td><td class='teamPicture' style='width:25px'></td><td style='width:20%;'>" + teamName + "<div class='team-record'>" + record.wins + '-' + record.losses + '-' + record.ties + "</div></td><td class='center'><div class='delta-div'><div class='" + getDeltaSymbolClass(delta) + "'></div><div class='delta " + getDeltaClass(delta) + "'>" + getDeltaString(delta) + "</div></div><div class='last-weeks-position'>" + lastWeekPositionString + "</div></td><td class='center' style='width: 50%';>" + ranking.description + "</td></tr>";
  }
  return resultString;
}

const getDeltaSymbolClass = (delta) => {
  if(delta < 0) {
    return "up";
  } else if(delta > 0) {
    return "down";
  } else {
    return "no-change";
  }
}

const getDeltaClass = (delta) => {
  if(delta < 0) {
    return "delta-up";
  } else if(delta > 0) {
    return "delta-down";
  } else {
    return "";
  }
}

const getDeltaString = (delta) => {
  if(delta === 0) {
    return "---";
  } else if (delta < 0){
    return -delta;
  } else {
    return delta;
  }
}
