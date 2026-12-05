using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.Json;
using System.Text.RegularExpressions;
using Il2CppExitGames.Client.Photon;
using Il2CppPhoton.Pun;
using Il2CppPhoton.Realtime;
using Il2CppRUMBLE.Environment;
using Il2CppRUMBLE.Managers;
using Il2CppRUMBLE.Networking.MatchFlow.Regions;
using Il2CppRUMBLE.Social.Party;
using MelonLoader;
using MelonLoader.Utils;
using UnityEngine;
using Region = Il2CppRUMBLE.Networking.MatchFlow.Regions.Region;
using SceneManager = UnityEngine.SceneManagement.SceneManager;

[assembly: MelonInfo(typeof(RumbleRegionBot.RegionCounts), "RUMBLE Region Counts", "1.2.0", "Colli")]
[assembly: MelonGame("Buckethead Entertainment", "RUMBLE")]

namespace RumbleRegionBot;

public sealed class RegionCounts : MelonMod
{
    private const double SwitchSeconds = 25;
    private static readonly Regex RegionCode = new("^[a-z0-9-]{1,12}$", RegexOptions.CultureInvariant);
    private sealed record Request(string id, string region, long expiresAt);
    private sealed record Reading(string code, int players, int outsideRooms, int inRooms, long sampledAt, int? listedParks);
    private readonly Dictionary<string, Reading> readings = new(StringComparer.Ordinal);
    private readonly Dictionary<string, int> parkReadings = new(StringComparer.Ordinal);
    private Il2CppSystem.Action<EventData> statsListener;
    private LoadBalancingClient subscribed;
    private WorldMap world;
    private ParkBoard parkBoard;
    private Region[] regions = Array.Empty<Region>();
    private string[] knownCodes = Array.Empty<string>(), expectedCodes = Array.Empty<string>();
    private string snapshotPath, requestPath, lastActive;
    private Request request;
    private int nextRegion;
    private bool dirty, completed;
    private double nextTick, nextWrite, nextSwitch, nextWarning;

    public override void OnInitializeMelon()
    {
        var userData = Path.Combine(MelonEnvironment.GameRootDirectory, "UserData");
        Directory.CreateDirectory(userData);
        snapshotPath = Path.Combine(userData, "RumbleRegionCounts.json");
        requestPath = snapshotPath + ".request";
        LoggerInstance.Msg("Waiting for /rumbleplayers requests at " + requestPath);
    }

    public override void OnUpdate()
    {
        double now = Time.realtimeSinceStartupAsDouble;
        if (now < nextTick) return;
        nextTick = now + 1;
        try
        {
            var incoming = ReadRequest();
            if (incoming == null)
            {
                Subscribe(null);
                return;
            }
            if (incoming.id != request?.id) Begin(incoming, now);
            request = incoming;
            if (!completed && expectedCodes.Length > 0 && expectedCodes.All(readings.ContainsKey)) Finish();
            if (!completed)
            {
                if (SceneManager.GetActiveScene().name == "Gym") Scan(PhotonNetwork.NetworkingClient, now);
                else
                {
                    Subscribe(null);
                    world = null;
                    lastActive = null;
                }
            }
            if (dirty && (completed || now >= nextWrite))
            {
                Publish();
                nextWrite = now + 5;
            }
        }
        catch (Exception ex) { Warn(now, ex); }
    }

    private Request ReadRequest()
    {
        if (!File.Exists(requestPath)) return null;
        try
        {
            var incoming = JsonSerializer.Deserialize<Request>(File.ReadAllText(requestPath));
            long now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            return incoming != null && Guid.TryParseExact(incoming.id, "D", out _) &&
                (incoming.region == null || RegionCode.IsMatch(incoming.region)) &&
                incoming.expiresAt > now && incoming.expiresAt <= now + 60_000 ? incoming : null;
        }
        catch (IOException) { return null; }
        catch (JsonException) { return null; }
    }

    private void Begin(Request incoming, double now)
    {
        Subscribe(null);
        request = incoming;
        readings.Clear();
        parkReadings.Clear();
        expectedCodes = Array.Empty<string>();
        world = null;
        parkBoard = null;
        lastActive = null;
        completed = false;
        dirty = true;
        nextWrite = now;
        nextSwitch = now;
    }

    private void Subscribe(LoadBalancingClient client)
    {
        if (subscribed?.Pointer == client?.Pointer) return;
        if (subscribed != null) subscribed.EventReceived -= statsListener;
        subscribed = null;
        if (client == null) return;
        statsListener = (Il2CppSystem.Action<EventData>)(Action<EventData>)OnPhotonEvent;
        client.EventReceived += statsListener;
        subscribed = client;
    }

    private static string Normalize(string code)
    {
        string value = code?.Split('/')[0].Trim().ToLowerInvariant();
        return value != null && RegionCode.IsMatch(value) ? value : null;
    }

    private void OnPhotonEvent(EventData message)
    {
        try
        {
            var client = subscribed;
            long now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            if (completed || request == null || request.expiresAt <= now || client == null || client.Server != ServerConnection.MasterServer ||
                client.State is not (ClientState.ConnectedToMasterServer or ClientState.JoinedLobby)) return;
            string code = Normalize(client.CloudRegion);
            if (code == null || !expectedCodes.Contains(code, StringComparer.Ordinal)) return;
            if (message.Code == EventCode.GameList || message.Code == EventCode.GameListUpdate)
            {
                ReadListedParks(client, code);
                return;
            }
            if (message.Code != EventCode.AppStats) return;
            int onMaster = client.PlayersOnMasterCount, inRooms = client.PlayersInRoomsCount;
            if (onMaster < 0 || inRooms < 0 || (long)onMaster + inRooms > int.MaxValue) return;
            int outsideRooms = Math.Max(0, onMaster - 1);
            int? listed = parkReadings.TryGetValue(code, out int count) ? count : null;
            readings[code] = new Reading(code, outsideRooms + inRooms, outsideRooms, inRooms, now, listed);
            dirty = true;
        }
        catch (Exception ex) { Warn(Time.realtimeSinceStartupAsDouble, ex); }
    }

    private void ReadListedParks(LoadBalancingClient client, string code)
    {
        if (!parkBoard || client.State != ClientState.JoinedLobby) return;
        var parkLobby = ParkBoard.ParkLobby;
        var currentLobby = client.CurrentLobby;
        if (parkLobby == null || currentLobby == null || parkLobby.Name != currentLobby.Name ||
            parkLobby.Type != currentLobby.Type) return;
        var rooms = parkBoard.AvailableParkRooms;
        if (rooms == null) return;
        long count = 0;
        foreach (var room in rooms)
            if (room != null && room.IsVisible && !room.RemovedFromList) count += room.PlayerCount;
        if (count < 0 || count > int.MaxValue) return;
        parkReadings[code] = (int)count;
        if (readings.TryGetValue(code, out var reading))
        {
            readings[code] = reading with { listedParks = (int)count };
            dirty = true;
        }
    }

    private void Scan(LoadBalancingClient client, double now)
    {
        var map = WorldMap.instance;
        if (!map)
        {
            Subscribe(null);
            return;
        }
        if (!world || world.Pointer != map.Pointer || regions.Length == 0)
        {
            world = map;
            var available = map.regions;
            if (available == null) return;
            regions = available.Where(region => region && Normalize(region.RegionCode) != null)
                .GroupBy(region => Normalize(region.RegionCode), StringComparer.Ordinal)
                .Select(group => group.First()).ToArray();
            if (regions.Length == 0) return;
            parkBoard = UnityEngine.Object.FindObjectOfType<ParkBoard>();
            knownCodes = regions.Select(region => Normalize(region.RegionCode)).OrderBy(code => code, StringComparer.Ordinal).ToArray();
            expectedCodes = request.region == null ? knownCodes :
                knownCodes.Where(code => code == request.region).ToArray();
            dirty = true;
            nextRegion = 0;
            if (expectedCodes.Length == 0)
            {
                Finish();
                return;
            }
        }
        Subscribe(client);

        string current = Normalize(client?.CloudRegion);
        if (current != lastActive)
        {
            lastActive = current;
            if (expectedCodes.Contains(current, StringComparer.Ordinal)) nextSwitch = now + SwitchSeconds;
        }
        if (now < nextSwitch || current == null ||
            client.InRoom || client.Server != ServerConnection.MasterServer ||
            client.State is not (ClientState.ConnectedToMasterServer or ClientState.JoinedLobby) ||
            WorldMap.ConnectingWithAnotherRegion) return;
        var matchmaking = MatchmakingHandler.instance;
        var party = PartyHandler.instance;
        if (!matchmaking || !party || matchmaking.IsMatchmaking || !string.IsNullOrEmpty(party.JoinedChannelName)) return;

        for (int index = 0; index < regions.Length; index++)
        {
            Region candidate = regions[nextRegion];
            nextRegion = (nextRegion + 1) % regions.Length;
            string code = Normalize(candidate.RegionCode);
            if (code == current || !expectedCodes.Contains(code, StringComparer.Ordinal) || readings.ContainsKey(code)) continue;
            nextSwitch = now + SwitchSeconds;
            map.OnRegionSelected(candidate);
            break;
        }
    }

    private void Finish()
    {
        Subscribe(null);
        completed = true;
        dirty = true;
    }

    private void Publish()
    {
        var snapshot = new
        {
            schema = 3, requestId = request.id, completed, knownCodes, expectedCodes,
            regions = expectedCodes.Where(readings.ContainsKey).Select(code => readings[code]).ToArray()
        };
        string tempPath = snapshotPath + ".tmp";
        File.WriteAllText(tempPath, JsonSerializer.Serialize(snapshot));
        File.Move(tempPath, snapshotPath, overwrite: true);
        dirty = false;
    }

    private void Warn(double now, Exception error)
    {
        if (now < nextWarning) return;
        nextWarning = now + 30;
        LoggerInstance.Warning("Region collector: " + error.GetBaseException().Message);
    }

    public override void OnDeinitializeMelon() => Subscribe(null);
}
