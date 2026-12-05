// This tracks a regional pattern, not an individual player's queue entry.
export function createQueueMonitor({ now = Date.now } = {}) {
  const states = new Map();
  function observe(stats) {
    const time = now();
    if (!stats || time - stats.timestamp > 120000 || stats.timestamp > time + 60000) {
      states.clear();
      return;
    }
    const active = new Set();
    for (const row of stats.regions) {
      if (!Number.isSafeInteger(row.players) || !Number.isSafeInteger(row.inRooms) || row.inRooms < 0) continue;
      const outsideRooms = row.players - row.inRooms;
      if (!Number.isSafeInteger(outsideRooms) || outsideRooms < 0 || outsideRooms % 2 !== 1) continue;
      active.add(row.code);
      const previous = states.get(row.code);
      // Count changes or a gap in source updates start a new observation.
      if (!previous || previous.outsideRooms !== outsideRooms || stats.timestamp < previous.timestamp ||
          stats.timestamp - previous.timestamp > 120000) {
        states.set(row.code, { players: row.players, outsideRooms, since: time, timestamp: stats.timestamp, firstSample: stats.timestamp, alerted: false });
      } else {
        previous.timestamp = stats.timestamp;
        previous.players = row.players;
      }
    }
    for (const code of states.keys()) if (!active.has(code)) states.delete(code);
  }
  function waiting() {
    return [...states].filter(([, state]) => now() - state.timestamp <= 120000)
      .map(([code, state]) => ({ code, players: state.players, outsideRooms: state.outsideRooms, seconds: Math.floor((now() - state.since) / 1000) }));
  }
  function alerts() {
    return waiting().filter(({ code, seconds }) => {
      const state = states.get(code);
      return seconds >= 30 && !state.alerted && state.timestamp > state.firstSample;
    });
  }
  function markAlerted(code) {
    const state = states.get(code);
    if (state) state.alerted = true;
  }
  return { observe, waiting, alerts, markAlerted };
}

export function describeWait({ code, seconds }) {
  return `**${code.toUpperCase()}** · Possible unmatched player · observed for **${seconds}s**`;
}
