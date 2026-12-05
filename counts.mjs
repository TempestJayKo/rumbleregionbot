export const statsUrl = 'https://rumble-region-stats-default-rtdb.firebaseio.com/status.json';
const defaultCodes = ['asia', 'au', 'cae', 'eu', 'in', 'jp', 'kr', 'ru', 'rue', 'sa', 'us', 'usw', 'za'];
const isCode = (code) => /^[a-z0-9-]{1,12}$/.test(code);
const isCount = (value) => Number.isSafeInteger(value) && value >= 0;
const staleAfterMs = 10 * 60 * 1000;

export function parseStats(data, now = Date.now()) {
  if (!data || typeof data.timestamp !== 'string' || !data.regions || Array.isArray(data.regions) || typeof data.regions !== 'object') {
    throw new Error('Invalid region feed.');
  }
  const timestamp = Date.parse(data.timestamp);
  const entries = Object.entries(data.regions);
  if (!Number.isFinite(timestamp) || timestamp > now + 60000 || entries.length === 0 || entries.length > 64) {
    throw new Error('Invalid region feed timestamp or roster.');
  }
  const regions = entries.map(([code, values]) => {
    if (!isCode(code) || !values || !isCount(values.players) || !isCount(values.inRooms) ||
        values.inRooms > values.players) throw new Error('Invalid region counts.');
    if (values.rooms !== undefined && !isCount(values.rooms)) throw new Error('Invalid room count.');
    return { code, players: values.players, inRooms: values.inRooms, rooms: values.rooms ?? null };
  });
  for (const field of ['players', 'inRooms']) {
    if (!isCount(regions.reduce((sum, row) => sum + row[field], 0))) throw new Error('Invalid total.');
  }
  return { timestamp, regions: regions.sort((a, b) => a.code.localeCompare(b.code)) };
}

export function createRegionSource({ fetchImpl = fetch, now = Date.now, cacheMs = 60000 } = {}) {
  let cached, fetchedAt, pending;
  async function load() {
    const response = await fetchImpl(statsUrl, { signal: AbortSignal.timeout(15000), headers: { Accept: 'application/json' } });
    if (!response.ok) throw new Error('Region feed request failed.');
    const content = await response.text();
    if (content.length > 65536) throw new Error('Region feed is too large.');
    const value = parseStats(JSON.parse(content), now());
    cached = value;
    fetchedAt = now();
    return value;
  }
  async function getStats() {
    if (cached && now() - fetchedAt < cacheMs) return cached;
    if (!pending) pending = load().finally(() => { pending = null; });
    return pending;
  }
  function choices(input) {
    const codes = cached ? cached.regions.map((row) => row.code) : defaultCodes;
    const prefix = input.trim().toLowerCase();
    return codes.filter((code) => code.startsWith(prefix)).slice(0, 25)
      .map((code) => ({ name: code.toUpperCase(), value: code }));
  }
  async function readCounts(region = null) {
    if (region !== null && (typeof region !== 'string' || !isCode(region))) {
      return { status: 'unknown', description: 'Choose a valid RUMBLE region.' };
    }
    let stats;
    try { stats = await getStats(); }
    catch { return { status: 'error', description: 'The player-count website is unavailable. Try again shortly.' }; }
    if (now() - stats.timestamp > staleAfterMs) {
      return { status: 'error', description: `The website’s latest reading is outdated (<t:${Math.floor(stats.timestamp / 1000)}:R>). Try again later.` };
    }
    const regions = region === null ? stats.regions : stats.regions.filter((row) => row.code === region);
    if (regions.length === 0) return { status: 'unknown', description: `The website did not report the **${region.toUpperCase()}** region.` };
    const counts = (online, rooms) => `Total online **${online}** · In rooms **${rooms}**`;
    const description = [
      ...(region === null ? [`**All regions** · ${counts(regions.reduce((sum, row) => sum + row.players, 0), regions.reduce((sum, row) => sum + row.inRooms, 0))}`, ''] : []),
      ...regions.map((row) => `**${row.code.toUpperCase()}** · ${counts(row.players, row.inRooms)}`),
    ].join('\n');
    return { status: 'ready', description };
  }
  return { getStats, choices, readCounts };
}
