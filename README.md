# RUMBLE Region Bot 2.1.0

The bot monitors regional totals while running. It calculates players outside rooms as total online minus players in rooms. When that remainder is odd for at least thirty seconds, confirmed by a newer API observation, it sends one possible-queue alert to channel `1578699927733665843`. The bot needs View Channel and Send Messages permissions there. `/rumbleplayers` includes the observed durations of these signals.

This is an estimate based on totals. Players outside rooms may be idle in the Gym. It cannot identify a player or their queue type. Website updates can delay alerts beyond thirty seconds. The timer resets when the outside-room count changes or source data becomes too old. Timers live in memory and restart with the bot. Monitoring uses the existing one-minute API cache.

Run `/rumbleplayers` for all regions or `/rumbleplayers region:EU` for one region. Results show **Total online** and **In rooms**, including matches and Parks.

The bot reads [Supercopia's public region API](https://rumble-region-stats-default-rtdb.firebaseio.com/status.json), which is linked in the disclaimer on [Blanky's Grafana dashboard](https://grafana.blanky.dev/public-dashboards/5b0b8707dce942ae88ebedf777a04fa4). Counts are displayed as supplied by that API. The source timestamp is checked, and readings older than ten minutes produce an outdated-data message. Commands and background queue monitoring share a sixty-second cache, and concurrent requests share one fetch.

The bot works with RUMBLE closed. Your Discord bot process still needs to be running on your PC or a host.

## Upgrade and run

Keep your existing `.env` with `DISCORD_BOT_TOKEN` and `DISCORD_GUILD_ID`. The bot uses these two settings. Start PowerShell in the bot folder, stop the old process with Ctrl+C, then run:

```powershell
npm.cmd ci
npm.cmd start
```

For an existing installation with dependencies installed, `npm.cmd start` is enough. The old `RUMBLE_COUNTS_FILE` setting is ignored. The old collector can be removed from RUMBLE's Mods folder when the game is closed. The collector sources in the workspace belong to the earlier release; the 2.0.0 ZIP contains the website-based bot.

For first-time setup, create a Discord application, install it to your server with `bot` and `applications.commands` scopes, and copy `.env.example` to `.env`. Enter the token and server ID locally, then run the commands above. Node.js 22.12 or newer is required.

## Validation

Run `npm.cmd test` for the API parser, display, cache, failure handling and region picker checks. A successful live API check confirms data access. Discord command execution requires the running bot and its configured server.
