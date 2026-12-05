import { ApplicationCommandOptionType, Client, Events, GatewayIntentBits, Routes } from 'discord.js';
import { createRegionSource } from './counts.mjs';
import { createQueueMonitor, describeWait } from './queue-monitor.mjs';

const token = process.env.DISCORD_BOT_TOKEN?.trim();
const guildId = process.env.DISCORD_GUILD_ID?.trim();
if (!token || !/^\d{17,20}$/.test(guildId ?? '')) {
  console.error('Set DISCORD_BOT_TOKEN and DISCORD_GUILD_ID in .env.');
  process.exit(1);
}

const client = new Client({ intents: [GatewayIntentBits.Guilds] });
const shutdown = new AbortController();
const source = createRegionSource();
const monitor = createQueueMonitor();
const alertChannelId = '1578699927733665843';
let monitorTimer;
let monitoring = false;

async function checkQueues() {
  if (monitoring || shutdown.signal.aborted) return;
  monitoring = true;
  try {
    monitor.observe(await source.getStats());
    const alerts = monitor.alerts();
    if (alerts.length === 0) return;
    const channel = await client.channels.fetch(alertChannelId);
    if (!channel?.isSendable() || channel.guildId !== guildId) throw new Error('Alert channel unavailable');
    for (const alert of alerts) {
      if (shutdown.signal.aborted) break;
      // Mark before sending to avoid duplicate alerts after ambiguous send failures.
      monitor.markAlerted(alert.code);
      await channel.send({
        content: `${describeWait(alert)}. The region has **${alert.players} online**, with **${alert.outsideRooms} outside rooms**. This is an estimate from regional totals.`,
        allowedMentions: { parse: [] },
      });
    }
  } catch {
    console.error('Could not refresh queue estimates or send a queue alert. Check the feed and channel permissions.');
  } finally {
    monitoring = false;
  }
}
const command = {
  name: 'rumbleplayers',
  description: 'Show current RUMBLE player counts from the public stats website',
  options: [{
    type: ApplicationCommandOptionType.String,
    name: 'region',
    description: 'Choose one region or leave blank to show all regions',
    autocomplete: true,
  }],
};

client.once(Events.ClientReady, async (ready) => {
  try {
    await ready.rest.post(Routes.applicationGuildCommands(ready.application.id, guildId), { body: command });
    console.log(`/${command.name} is ready for server ${guildId}.`);
    void checkQueues();
    monitorTimer = setInterval(() => { void checkQueues(); }, 5000);
  } catch (error) {
    console.error(`Command registration failed (code ${error.code ?? 'unknown'}). Check the server ID and bot installation.`);
    client.destroy();
    process.exitCode = 1;
  }
});

client.on(Events.InteractionCreate, async (interaction) => {
  if (interaction.commandName !== command.name || interaction.guildId !== guildId) return;
  try {
    if (interaction.isAutocomplete()) {
      await interaction.respond(source.choices(interaction.options.getFocused()));
      return;
    }
    if (!interaction.isChatInputCommand()) return;
    await interaction.deferReply();
    const region = interaction.options.getString('region')?.trim().toLowerCase() ?? null;
    const result = await source.readCounts(region);
    if (result.status === 'ready') {
      monitor.observe(await source.getStats());
      const waits = monitor.waiting().filter((entry) => region === null || entry.code === region);
      result.description += '\n\n**Possible queue activity**\n' +
        (waits.length ? waits.map(describeWait).join('\n') : 'No odd number of players outside rooms observed.');
    }
    const needsFile = result.status === 'ready' && result.description.length > 4096;
    await interaction.editReply({
      content: needsFile ? 'See the attached regional counts.' :
        result.status === 'ready' ? null : result.description,
      embeds: result.status === 'ready' && !needsFile ? [{
        title: 'RUMBLE players by region',
        description: result.description,
        color: 0xa8512f,
      }] : [],
      files: needsFile ? [{ attachment: Buffer.from(result.description), name: 'rumble-player-counts.txt' }] : [],
      allowedMentions: { parse: [] },
    });
  } catch (error) {
    if (!shutdown.signal.aborted) console.error(`Could not reply to /rumbleplayers (code ${error.code ?? 'unknown'}).`);
  }
});

client.on(Events.Error, () => console.error('Discord connection error.'));
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    shutdown.abort();
    clearInterval(monitorTimer);
    client.destroy();
  });
}
try {
  await client.login(token);
} catch {
  console.error('Discord login failed. Check the bot token and network connection.');
  client.destroy();
  process.exitCode = 1;
}
