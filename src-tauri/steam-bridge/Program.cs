using System.Collections.Concurrent;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using System.Net;
using System.Security.Cryptography;
using Microsoft.Win32;
using System.Windows.Forms;
using SteamKit2;
using SteamKit2.Internal;

internal sealed record BridgeRequest(
    string Action,
    string? AccountName = null,
    string? RefreshToken = null,
    string? SteamId = null,
    string? AppId = null
);

internal sealed record RemoteGame(
    string AppId,
    string Title,
    string[] Genres,
    string[] Tags,
    bool IsSubscription,
    string[] OperatingSystems,
    long? PlaytimeMinutes = null,
    string? LastPlayed = null
);

internal sealed record SteamMetadataImport(
    string[] FavoriteAppIds,
    string[] HiddenAppIds,
    Dictionary<string, string[]> TagsByAppId
);

internal sealed record RemoteAchievement(
    string Id,
    string Name,
    string Description,
    string? Icon,
    string? IconGray,
    bool Hidden,
    double? PlayerPercentUnlocked,
    bool Unlocked,
    long? UnlockedAt
);

internal sealed record RemoteFriendStats(
    string SteamId,
    string Name,
    int? AchievementPercent,
    long? PlaytimeMinutes,
    string? LastPlayed
);

internal sealed record RemoteFriendPresence(
    string SteamId,
    string Name,
    string Status,
    string? CurrentGame,
    string? AvatarUrl
);

internal sealed record SteamStoreInfo(
    string? Description,
    string? HeaderImage,
    SteamStoreScreenshot[] Screenshots,
    SteamStoreVideo[] Videos,
    string[] Genres,
    string[] Categories,
    string? ReleaseDate,
    int? CriticScore,
    string[] Developers,
    string[] Publishers
);

internal sealed record SteamStoreScreenshot(string Full, string Thumbnail);
internal sealed record SteamStoreVideo(string Title, string Url, string Thumbnail, string[] FallbackUrls);

internal sealed record SteamGameDetails(
    RemoteAchievement[] Achievements,
    long? PlaytimeMinutes = null,
    string? LastPlayed = null,
    SteamStoreInfo? StoreInfo = null,
    string? StoreInfoError = null,
    RemoteFriendStats[]? Friends = null,
    string? FriendsError = null
);

internal sealed record StoreDetailsResponse(
    [property: JsonPropertyName("success")] bool Success,
    [property: JsonPropertyName("data")] StoreDetailsData? Data
);

internal sealed record StoreDetailsData(
    [property: JsonPropertyName("name")] string? Name,
    [property: JsonPropertyName("short_description")] string? ShortDescription,
    [property: JsonPropertyName("header_image")] string? HeaderImage,
    [property: JsonPropertyName("screenshots")] StoreScreenshot[]? Screenshots,
    [property: JsonPropertyName("movies")] StoreMovie[]? Movies,
    [property: JsonPropertyName("genres")] StoreLabel[]? Genres,
    [property: JsonPropertyName("categories")] StoreLabel[]? Categories,
    [property: JsonPropertyName("release_date")] StoreReleaseDate? ReleaseDate,
    [property: JsonPropertyName("metacritic")] StoreMetacritic? Metacritic,
    [property: JsonPropertyName("developers")] string[]? Developers,
    [property: JsonPropertyName("publishers")] string[]? Publishers
);

internal sealed record StoreScreenshot(
    [property: JsonPropertyName("path_full")] string? FullPath,
    [property: JsonPropertyName("path_thumbnail")] string? ThumbnailPath
);

internal sealed record StoreMovie(
    [property: JsonPropertyName("name")] string? Name,
    [property: JsonPropertyName("thumbnail")] string? Thumbnail,
    [property: JsonPropertyName("mp4")] StoreMovieFormats? Mp4,
    [property: JsonPropertyName("webm")] StoreMovieFormats? Webm,
    [property: JsonPropertyName("hls_h264")] string? HlsH264
);

internal sealed record StoreMovieFormats(
    [property: JsonPropertyName("max")] string? Max,
    [property: JsonPropertyName("480")] string? Standard
);

internal sealed record StoreLabel(
    [property: JsonPropertyName("description")] string? Description
);

internal sealed record StoreReleaseDate(
    [property: JsonPropertyName("date")] string? Date
);

internal sealed record StoreMetacritic(
    [property: JsonPropertyName("score")] int? Score
);

internal static class Program
{
    private const int PicsBatchSize = 100;

    internal static uint CreateSteamLoginId() =>
        checked((uint)RandomNumberGenerator.GetInt32(1, int.MaxValue));

    private sealed record FriendPresenceData(
        EPersonaState? State,
        string? Name,
        string? GameName,
        uint? GameAppId,
        byte[]? AvatarHash
    );

    private sealed class PersonaStateMessageHandler(
        ConcurrentDictionary<ulong, FriendPresenceData> friendPresence,
        SemaphoreSlim presenceUpdates
    ) : ClientMsgHandler
    {
        public override void HandleMsg(IPacketMsg packetMsg)
        {
            if (packetMsg.MsgType != EMsg.ClientPersonaState)
            {
                return;
            }

            // SteamKit's callback defaults omitted optional fields to Offline.
            var message = new ClientMsgProtobuf<CMsgClientPersonaState>(packetMsg).Body;
            foreach (var friend in message.friends)
            {
                if (!friend.ShouldSerializefriendid() || friend.friendid == 0)
                {
                    continue;
                }

                friendPresence.AddOrUpdate(
                    friend.friendid,
                    _ => MergeFriendPresence(null, friend),
                    (_, current) => MergeFriendPresence(current, friend)
                );
                presenceUpdates.Release();
            }
        }
    }

    private sealed record FriendStatsLookup(
        RemoteFriendStats? Stats,
        int UnavailableRequests,
        bool ProfileUnavailable
    );

    private sealed class DetailsProgressPublisher
    {
        private readonly object _gate = new();
        private readonly Dictionary<string, RemoteFriendStats> _friends = new(StringComparer.Ordinal);
        private RemoteAchievement[]? _achievements;
        private bool _hasAchievements;
        private SteamStoreInfo? _storeInfo;
        private string? _storeInfoError;

        public void SetAchievements(RemoteAchievement[] achievements)
        {
            lock (_gate)
            {
                _achievements = achievements;
                _hasAchievements = true;
                PublishLocked();
            }
        }

        public void SetStoreInfo(SteamStoreInfo? storeInfo, string? error)
        {
            lock (_gate)
            {
                _storeInfo = storeInfo;
                _storeInfoError = error;
                PublishLocked();
            }
        }

        public void SetFriend(RemoteFriendStats friend)
        {
            lock (_gate)
            {
                _friends[friend.SteamId] = friend;
                PublishLocked();
            }
        }

        private void PublishLocked()
        {
            if (!_hasAchievements && _storeInfo is null && _storeInfoError is null)
            {
                return;
            }

            Emit("details-progress", new SteamGameDetails(
                _achievements ?? Array.Empty<RemoteAchievement>(),
                StoreInfo: _storeInfo,
                StoreInfoError: _storeInfoError,
                Friends: _friends.Values.ToArray()
            ));
        }
    }

    private static readonly object OutputLock = new();
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);
    private static readonly HttpClient StoreClient = CreateStoreClient();

    [STAThread]
    private static int Main()
    {
        try
        {
            var input = Console.In.ReadLine();
            if (string.IsNullOrWhiteSpace(input))
            {
                Emit("error", new { message = "Steam integration received an empty request." });
                return 2;
            }

            var request = JsonSerializer.Deserialize<BridgeRequest>(input, JsonOptions);
            if (request is null)
            {
                Emit("error", new { message = "Steam integration received an invalid request." });
                return 2;
            }

            switch (request.Action)
            {
                case "login":
                    return LoginWithCredentials();
                case "sync":
                    if (string.IsNullOrWhiteSpace(request.AccountName) ||
                        string.IsNullOrWhiteSpace(request.RefreshToken))
                    {
                        Emit("error", new { message = "Steam session data is incomplete." });
                        return 2;
                    }

                    if (string.IsNullOrWhiteSpace(request.SteamId))
                    {
                        Emit("error", new { message = "Steam account ID is missing." });
                        return 2;
                    }

                    SyncGamesAsync(request.AccountName, request.RefreshToken, request.SteamId).GetAwaiter().GetResult();
                    return 0;
                case "details":
                    if (string.IsNullOrWhiteSpace(request.AccountName) ||
                        string.IsNullOrWhiteSpace(request.RefreshToken) ||
                        string.IsNullOrWhiteSpace(request.SteamId) ||
                        !uint.TryParse(request.AppId, out var appId) ||
                        appId == 0)
                    {
                        Emit("error", new { message = "Steam game detail request is incomplete." });
                        return 2;
                    }

                    GetGameDetailsAsync(request.AccountName, request.RefreshToken, request.SteamId, appId)
                        .GetAwaiter()
                        .GetResult();
                    return 0;
                case "friends":
                    if (string.IsNullOrWhiteSpace(request.AccountName) ||
                        string.IsNullOrWhiteSpace(request.RefreshToken))
                    {
                        Emit("error", new { message = "Steam session data is incomplete." });
                        return 2;
                    }

                    GetSteamFriendsAsync(request.AccountName, request.RefreshToken)
                        .GetAwaiter()
                        .GetResult();
                    return 0;
                case "import-metadata":
                    if (string.IsNullOrWhiteSpace(request.SteamId))
                    {
                        Emit("error", new { message = "Steam account ID is missing." });
                        return 2;
                    }

                    Emit("metadata", ImportSteamMetadata(request.SteamId));
                    return 0;
                default:
                    Emit("error", new { message = "Steam integration received an unsupported request." });
                    return 2;
            }
        }
        catch (Exception exception)
        {
            Console.Error.WriteLine($"Steam bridge failed: {exception.GetType().Name}");
            Emit("error", new { message = DescribeFailure(exception) });
            return 1;
        }
    }

    private static int LoginWithCredentials()
    {
        ApplicationConfiguration.Initialize();
        using var form = new SteamLoginForm();
        var dialogResult = form.ShowDialog();
        form.DisconnectSteamClient();
        if (dialogResult != DialogResult.OK || form.Result is not { } session)
        {
            Emit("error", new { message = "Steam sign-in was cancelled." });
            return 2;
        }

        Emit("authenticated", new
        {
            steamId = session.SteamId,
            accountName = session.AccountName,
            refreshToken = session.RefreshToken,
        });
        return 0;
    }

    private static string DescribeFailure(Exception exception)
    {
        var root = exception.GetBaseException();
        if (root is TimeoutException)
        {
            return "Steam timed out while processing the request. Check your connection and try again.";
        }

        if (root is System.Net.Http.HttpRequestException or System.Net.Sockets.SocketException)
        {
            return "AOG could not reach Steam. Check your internet connection and firewall settings.";
        }

        var detail = root.Message
            .Replace('\r', ' ')
            .Replace('\n', ' ')
            .Trim();
        detail = Regex.Replace(
            detail,
            @"(?i)(access|refresh|auth)?_?token\s*[:=]\s*[^\s,;]+",
            "[redacted]"
        );
        detail = Regex.Replace(detail, @"\b[A-Za-z0-9_-]{48,}\b", "[redacted]");
        if (detail.Length > 180)
        {
            detail = detail[..180];
        }

        if (string.IsNullOrWhiteSpace(detail))
        {
            return $"Steam could not complete the request ({root.GetType().Name}). Try again.";
        }

        return $"Steam could not complete the request ({root.GetType().Name}): {detail}";
    }

    private static async Task SyncGamesAsync(string accountName, string refreshToken, string steamId)
    {
        var client = new SteamClient();
        var callbacks = new CallbackManager(client);
        var user = client.GetHandler<SteamUser>()
            ?? throw new InvalidOperationException("SteamKit did not provide the Steam user handler.");
        var apps = client.GetHandler<SteamApps>()
            ?? throw new InvalidOperationException("SteamKit did not provide the Steam apps handler.");
        var messages = client.GetHandler<SteamUnifiedMessages>()
            ?? throw new InvalidOperationException("SteamKit did not provide unified messaging.");
        var player = messages.CreateService<Player>();
        var result = new TaskCompletionSource<IReadOnlyList<RemoteGame>>(
            TaskCreationOptions.RunContinuationsAsynchronously
        );
        var licenseReadStarted = 0;

        callbacks.Subscribe<SteamClient.ConnectedCallback>(_ =>
        {
            user.LogOn(new SteamUser.LogOnDetails
            {
                Username = accountName,
                AccessToken = refreshToken,
                LoginID = CreateSteamLoginId(),
            });
        });

        callbacks.Subscribe<SteamUser.LoggedOnCallback>(callback =>
        {
            if (callback.Result != EResult.OK)
            {
                result.TrySetException(new InvalidOperationException("The saved Steam session expired."));
            }
        });

        callbacks.Subscribe<SteamApps.LicenseListCallback>(callback =>
        {
            if (Interlocked.Exchange(ref licenseReadStarted, 1) != 0)
            {
                return;
            }

            _ = ReadOwnedGamesAsync(apps, player, steamId, callback, result);
        });

        callbacks.Subscribe<SteamClient.DisconnectedCallback>(_ =>
        {
            if (!result.Task.IsCompleted)
            {
                result.TrySetException(new IOException("Steam disconnected before library sync completed."));
            }
        });

        client.Connect();
        IReadOnlyList<RemoteGame> games;
        try
        {
            games = await RunCallbackLoopAsync(callbacks, result.Task, TimeSpan.FromMinutes(3));
        }
        finally
        {
            client.Disconnect();
        }
        Emit("games", new { games });
    }

    private static async Task ReadOwnedGamesAsync(
        SteamApps apps,
        Player player,
        string steamId,
        SteamApps.LicenseListCallback licenseList,
        TaskCompletionSource<IReadOnlyList<RemoteGame>> result
    )
    {
        try
        {
            if (licenseList.Result != EResult.OK)
            {
                throw new InvalidOperationException("Steam did not return the account license list.");
            }

            var packages = licenseList.LicenseList
                .Select(license => new SteamApps.PICSRequest(license.PackageID, license.AccessToken))
                .ToArray();

            if (packages.Length == 0)
            {
                result.TrySetResult(Array.Empty<RemoteGame>());
                return;
            }

            var packageResponses = new List<SteamApps.PICSProductInfoCallback>();
            foreach (var batch in packages.Chunk(PicsBatchSize))
            {
                var responses = await ReadProductInfoAsync(
                    apps,
                    Array.Empty<SteamApps.PICSRequest>(),
                    batch
                );
                if (responses.Any(response => response.UnknownPackages.Count > 0) ||
                    responses.SelectMany(response => response.Packages.Values)
                        .Any(package => package.MissingToken))
                {
                    throw new InvalidOperationException("Steam could not resolve every owned package.");
                }

                packageResponses.AddRange(responses);
            }

            var packageInfo = packageResponses.SelectMany(response => response.Packages.Values).ToArray();

            var subscriptionPackageIds = licenseList.LicenseList
                .Where(license =>
                    license.LicenseType.ToString().Contains("Recurring", StringComparison.OrdinalIgnoreCase) ||
                    license.LicenseFlags.ToString().Contains("Renew", StringComparison.OrdinalIgnoreCase))
                .Select(license => license.PackageID)
                .ToHashSet();
            var subscriptionAppIds = packageInfo
                .Where(package => subscriptionPackageIds.Contains(package.ID))
                .SelectMany(package => ReadPackageAppIds(package.KeyValues))
                .ToHashSet();

            var appIds = packageInfo
                .SelectMany(package => ReadPackageAppIds(package.KeyValues))
                .Distinct()
                .ToArray();

            if (appIds.Length == 0)
            {
                throw new InvalidOperationException("Steam returned no apps for the owned packages.");
            }

            var appTokens = new Dictionary<uint, ulong>();
            foreach (var batch in appIds.Chunk(PicsBatchSize))
            {
                var tokenResult = await apps.PICSGetAccessTokens(batch, Array.Empty<uint>());
                foreach (var token in tokenResult.AppTokens)
                {
                    appTokens[token.Key] = token.Value;
                }
            }

            var appRequests = appIds.Select(appId =>
                new SteamApps.PICSRequest(appId, appTokens.GetValueOrDefault(appId))
            );
            var appResponses = new List<SteamApps.PICSProductInfoCallback>();
            foreach (var batch in appRequests.Chunk(PicsBatchSize))
            {
                var responses = await ReadProductInfoAsync(
                    apps,
                    batch,
                    Array.Empty<SteamApps.PICSRequest>()
                );
                appResponses.AddRange(responses);
            }

            var unavailableAppIds = appResponses
                .SelectMany(response => response.UnknownApps)
                .ToHashSet();
            var appInfo = appResponses
                .SelectMany(response => response.Apps.Values)
                .Where(info => !info.MissingToken)
                .ToArray();
            unavailableAppIds.UnionWith(
                appResponses
                    .SelectMany(response => response.Apps.Values)
                    .Where(info => info.MissingToken)
                    .Select(info => info.ID)
            );
            if (unavailableAppIds.Count > 0)
            {
                Emit("status", new
                {
                    message =
                        $"Steam could not provide details for {unavailableAppIds.Count} app entries. Importing the games it could resolve…",
                });
            }

            var games = appInfo
                .Where(info => string.Equals(
                    ReadKeyValue(info.KeyValues, "common", "type"),
                    "game",
                    StringComparison.OrdinalIgnoreCase
                ))
                .Select(info => new RemoteGame(
                    info.ID.ToString(),
                    ReadKeyValue(info.KeyValues, "common", "name") ?? string.Empty,
                    ReadMetadataList(info.KeyValues, "common", "genres")
                        .Concat(ReadMetadataList(info.KeyValues, "common", "genre"))
                        .Concat(ReadMetadataList(info.KeyValues, "extended", "genres"))
                        .Distinct(StringComparer.OrdinalIgnoreCase)
                        .ToArray(),
                    Array.Empty<string>(),
                    subscriptionAppIds.Contains(info.ID),
                    ReadOperatingSystems(info.KeyValues)
                ))
                .Where(game => !string.IsNullOrWhiteSpace(game.Title))
                .GroupBy(game => game.AppId, StringComparer.Ordinal)
                .Select(group => group.First())
                .ToArray();

            try
            {
                var ownedGamesResponse = await player.GetOwnedGames(new CPlayer_GetOwnedGames_Request
                {
                    steamid = ulong.Parse(steamId, System.Globalization.CultureInfo.InvariantCulture),
                    include_played_free_games = true,
                });
                if (ownedGamesResponse.Result != EResult.OK)
                {
                    throw new InvalidOperationException(
                        $"Steam did not return playtime data ({ownedGamesResponse.Result})."
                    );
                }

                var ownedGameStats = ownedGamesResponse.Body.games.ToDictionary(
                    game => game.appid.ToString(System.Globalization.CultureInfo.InvariantCulture)
                );
                var enrichedGames = games.Select(game =>
                {
                    if (!ownedGameStats.TryGetValue(game.AppId, out var stats))
                    {
                        return game;
                    }

                    var lastPlayed = stats.rtime_last_played > 0
                        ? DateTimeOffset.FromUnixTimeSeconds(stats.rtime_last_played)
                            .UtcDateTime.ToString("yyyy-MM-dd HH:mm:ss")
                        : null;
                    return game with
                    {
                        PlaytimeMinutes = Math.Max(stats.playtime_forever, 0),
                        LastPlayed = lastPlayed,
                    };
                }).ToArray();

                result.TrySetResult(enrichedGames);
            }
            catch (Exception exception) when (
                exception is InvalidOperationException or TimeoutException or IOException
            )
            {
                Emit("status", new
                {
                    message = "Steam warning: playtime is unavailable. Games will still be imported.",
                });
                result.TrySetResult(games);
            }
        }
        catch (Exception exception)
        {
            result.TrySetException(exception);
        }
    }

    private static SteamMetadataImport ImportSteamMetadata(string steamId)
        {
            const ulong SteamIdBase = 76561197960265728;
            if (!ulong.TryParse(steamId, out var steamId64) || steamId64 < SteamIdBase)
            {
                throw new InvalidOperationException("Steam returned an invalid account ID for metadata import.");
            }

            var accountId = (steamId64 - SteamIdBase).ToString(System.Globalization.CultureInfo.InvariantCulture);
            var steamRoot = ResolveSteamRoot();
            if (steamRoot is null)
            {
                throw new InvalidOperationException("The Steam installation folder could not be found.");
            }

            var configFolder = Path.Combine(steamRoot, "userdata", accountId, "config");
            var files = new[]
            {
                Path.Combine(configFolder, "localconfig.vdf"),
                Path.Combine(configFolder, "sharedconfig.vdf"),
            }.Where(File.Exists).ToArray();
            if (files.Length == 0)
            {
                throw new FileNotFoundException("Steam localconfig.vdf and sharedconfig.vdf were not found for the connected account.");
            }

            var favorites = new HashSet<string>(StringComparer.Ordinal);
            var hidden = new HashSet<string>(StringComparer.Ordinal);
            var tags = new Dictionary<string, HashSet<string>>(StringComparer.Ordinal);
            foreach (var file in files)
            {
                var root = KeyValue.LoadFromString(File.ReadAllText(file));
                if (root is null)
                {
                    throw new InvalidDataException($"Steam metadata could not be parsed from {Path.GetFileName(file)}.");
                }

                CollectSteamMetadata(root, favorites, hidden, tags);
            }

            return new SteamMetadataImport(
                favorites.OrderBy(appId => appId, StringComparer.Ordinal).ToArray(),
                hidden.OrderBy(appId => appId, StringComparer.Ordinal).ToArray(),
                tags.ToDictionary(
                    item => item.Key,
                    item => item.Value.OrderBy(tag => tag, StringComparer.OrdinalIgnoreCase).ToArray(),
                    StringComparer.Ordinal
                )
            );
        }

        private static string? ResolveSteamRoot()
        {
            var registryPath = Registry.CurrentUser.OpenSubKey(@"Software\Valve\Steam")?
                .GetValue("SteamPath") as string;
            if (!string.IsNullOrWhiteSpace(registryPath) && Directory.Exists(registryPath))
            {
                return registryPath;
            }

            var programFiles = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86);
            var fallback = Path.Combine(programFiles, "Steam");
            return Directory.Exists(fallback) ? fallback : null;
        }

        private static void CollectSteamMetadata(
            KeyValue node,
            HashSet<string> favorites,
            HashSet<string> hidden,
            Dictionary<string, HashSet<string>> tags
        )
        {
            if (uint.TryParse(node.Name, out var appId))
            {
                var appIdText = appId.ToString(System.Globalization.CultureInfo.InvariantCulture);
                var importedTags = FindChild(node, "tags")?.Children
                    .Select(tag => tag.Value?.Trim())
                    .Where(tag => !string.IsNullOrWhiteSpace(tag))
                    .Select(tag => tag!)
                    .ToArray() ?? Array.Empty<string>();
                if (importedTags.Length > 0)
                {
                    if (!tags.TryGetValue(appIdText, out var currentTags))
                    {
                        currentTags = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                        tags[appIdText] = currentTags;
                    }

                    currentTags.UnionWith(importedTags);
                }

                if (ReadFlag(node, "favorite") || ReadFlag(node, "is_favorite"))
                {
                    favorites.Add(appIdText);
                }
                if (ReadFlag(node, "hidden") || ReadFlag(node, "hideinlibrary") || ReadFlag(node, "is_hidden"))
                {
                    hidden.Add(appIdText);
                }
            }

            if (node.Name.Equals("Favorites", StringComparison.OrdinalIgnoreCase) ||
                ReadValue(node, "name").Equals("Favorites", StringComparison.OrdinalIgnoreCase))
            {
                CollectNumericIds(node, favorites);
            }
            if (node.Name.Equals("Hidden", StringComparison.OrdinalIgnoreCase) ||
                ReadValue(node, "name").Equals("Hidden", StringComparison.OrdinalIgnoreCase))
            {
                CollectNumericIds(node, hidden);
            }

            foreach (var child in node.Children)
            {
                CollectSteamMetadata(child, favorites, hidden, tags);
            }
        }

        private static void CollectNumericIds(KeyValue node, HashSet<string> appIds)
        {
            foreach (var child in node.Children)
            {
                if (uint.TryParse(child.Name, out var keyAppId))
                {
                    appIds.Add(keyAppId.ToString(System.Globalization.CultureInfo.InvariantCulture));
                }
                if (uint.TryParse(child.Value, out var valueAppId))
                {
                    appIds.Add(valueAppId.ToString(System.Globalization.CultureInfo.InvariantCulture));
                }
                CollectNumericIds(child, appIds);
            }
        }

        private static string ReadValue(KeyValue node, string name) =>
            FindChild(node, name)?.Value?.Trim() ?? string.Empty;

    private static bool ReadFlag(KeyValue node, string name) =>
        bool.TryParse(ReadValue(node, name), out var value) && value ||
        ReadValue(node, name) == "1";

    private static async Task GetGameDetailsAsync(
        string accountName,
        string refreshToken,
        string steamId,
        uint appId
    )
    {
        var progress = new DetailsProgressPublisher();
        var storeInfoTask = FetchStoreInfoWithProgressAsync(appId, progress);
        var client = new SteamClient();
        var callbacks = new CallbackManager(client);
        var user = client.GetHandler<SteamUser>()
            ?? throw new InvalidOperationException("SteamKit did not provide the Steam user handler.");
        var messages = client.GetHandler<SteamUnifiedMessages>()
            ?? throw new InvalidOperationException("SteamKit did not provide unified messaging.");
        var friends = client.GetHandler<SteamFriends>()
            ?? throw new InvalidOperationException("SteamKit did not provide the Steam friends handler.");
        var player = messages.CreateService<Player>();
        var result = new TaskCompletionSource<SteamGameDetails>(
            TaskCreationOptions.RunContinuationsAsynchronously
        );
        var friendIds = new TaskCompletionSource<IReadOnlyList<SteamID>>(
            TaskCreationOptions.RunContinuationsAsynchronously
        );
        var friendPersonaNames = new ConcurrentDictionary<ulong, string>();

        callbacks.Subscribe<SteamFriends.FriendsListCallback>(callback =>
        {
            if (!callback.Incremental)
            {
                friendIds.TrySetResult(callback.FriendList
                    .Where(friend => friend.Relationship == EFriendRelationship.Friend)
                    .Select(friend => friend.SteamID)
                    .ToArray());
            }
        });

        callbacks.Subscribe<SteamFriends.PersonaStateCallback>(callback =>
        {
            var name = callback.Name?.Trim();
            if (!string.IsNullOrWhiteSpace(name) && !name.StartsWith('#'))
            {
                friendPersonaNames[callback.FriendID.ConvertToUInt64()] = name;
            }
        });

        callbacks.Subscribe<SteamClient.ConnectedCallback>(_ =>
        {
            user.LogOn(new SteamUser.LogOnDetails
            {
                Username = accountName,
                AccessToken = refreshToken,
                LoginID = CreateSteamLoginId(),
            });
        });

        callbacks.Subscribe<SteamUser.LoggedOnCallback>(callback =>
        {
            if (callback.Result != EResult.OK)
            {
                result.TrySetException(new InvalidOperationException("The saved Steam session expired."));
                return;
            }

            _ = ReadGameDetailsAsync(
                player,
                friends,
                friendIds.Task,
                friendPersonaNames,
                steamId,
                appId,
                progress,
                storeInfoTask,
                result
            );
        });

        callbacks.Subscribe<SteamClient.DisconnectedCallback>(_ =>
        {
            if (!result.Task.IsCompleted)
            {
                result.TrySetException(new IOException("Steam disconnected before achievements loaded."));
            }
        });

        client.Connect();
        try
        {
            var details = await RunCallbackLoopAsync(callbacks, result.Task, TimeSpan.FromSeconds(45));
            Emit("details", details);
        }
        finally
        {
            client.Disconnect();
        }
    }

    private static async Task GetSteamFriendsAsync(string accountName, string refreshToken)
    {
        var client = new SteamClient();
        var callbacks = new CallbackManager(client);
        var user = client.GetHandler<SteamUser>()
            ?? throw new InvalidOperationException("SteamKit did not provide the Steam user handler.");
        var friends = client.GetHandler<SteamFriends>()
            ?? throw new InvalidOperationException("SteamKit did not provide the Steam friends handler.");
        var messages = client.GetHandler<SteamUnifiedMessages>()
            ?? throw new InvalidOperationException("SteamKit did not provide unified messaging.");
        var chat = messages.CreateService<Chat>();
        var result = new TaskCompletionSource<RemoteFriendPresence[]>(
            TaskCreationOptions.RunContinuationsAsynchronously
        );
        var friendIds = new TaskCompletionSource<IReadOnlyList<SteamID>>(
            TaskCreationOptions.RunContinuationsAsynchronously
        );
        var friendPresence = new ConcurrentDictionary<ulong, FriendPresenceData>();
        using var presenceUpdates = new SemaphoreSlim(0);
        client.AddHandler(new PersonaStateMessageHandler(friendPresence, presenceUpdates));
        var disconnected = new TaskCompletionSource<bool>(
            TaskCreationOptions.RunContinuationsAsynchronously
        );

        callbacks.Subscribe<SteamFriends.FriendsListCallback>(callback =>
        {
            if (!callback.Incremental)
            {
                friendIds.TrySetResult(callback.FriendList
                    .Where(friend => friend.Relationship == EFriendRelationship.Friend)
                    .Select(friend => friend.SteamID)
                    .ToArray());
            }
        });

        callbacks.Subscribe<SteamClient.ConnectedCallback>(_ =>
        {
            user.LogOn(new SteamUser.LogOnDetails
            {
                Username = accountName,
                AccessToken = refreshToken,
                LoginID = CreateSteamLoginId(),
            });
        });

        callbacks.Subscribe<SteamUser.LoggedOnCallback>(callback =>
        {
            if (callback.Result != EResult.OK)
            {
                result.TrySetException(new InvalidOperationException("The saved Steam session expired."));
                return;
            }

            _ = ReadSteamFriendsAsync(
                friends,
                chat,
                friendIds.Task,
                friendPresence,
                presenceUpdates,
                disconnected.Task,
                result
            );
        });

        callbacks.Subscribe<SteamClient.DisconnectedCallback>(_ =>
        {
            if (friendIds.Task.IsCompleted)
            {
                disconnected.TrySetResult(true);
            }
            else
            {
                var error = new IOException("Steam disconnected before your friends list loaded.");
                friendIds.TrySetException(error);
                result.TrySetException(error);
            }
        });

        client.Connect();
        try
        {
            var friendsResult = await RunCallbackLoopAsync(callbacks, result.Task, TimeSpan.FromSeconds(45));
            Emit("friends", new { friends = friendsResult });
        }
        finally
        {
            client.Disconnect();
        }
    }

    private static async Task ReadSteamFriendsAsync(
        SteamFriends friends,
        Chat chat,
        Task<IReadOnlyList<SteamID>> friendIdsTask,
        ConcurrentDictionary<ulong, FriendPresenceData> friendPresence,
        SemaphoreSlim presenceUpdates,
        Task disconnected,
        TaskCompletionSource<RemoteFriendPresence[]> result
    )
    {
        try
        {
            var friendIds = await friendIdsTask.WaitAsync(TimeSpan.FromSeconds(10));
            if (friendIds.Count == 0)
            {
                result.TrySetResult(Array.Empty<RemoteFriendPresence>());
                return;
            }

            friends.SetPersonaState(EPersonaState.Invisible);
            var presenceResponse = await AwaitJobAsync(
                chat.RequestFriendPersonaStates(new CChat_RequestFriendPersonaStates_Request())
            );
            if (presenceResponse.Result != EResult.OK)
            {
                throw new IOException(
                    $"Steam could not provide friend presence ({presenceResponse.Result})."
                );
            }

            var statusInfo = EClientPersonaStateFlag.Status |
                EClientPersonaStateFlag.Presence;
            friends.RequestFriendInfo(friendIds, statusInfo);
            await WaitForPresenceBurstAsync(
                presenceUpdates,
                disconnected,
                TimeSpan.FromSeconds(2)
            );

            if (disconnected.IsCompleted &&
                !friendPresence.Values.Any(IsOnlinePresence))
            {
                throw new IOException("Steam disconnected before online friend presence arrived.");
            }

            var onlineFriendIds = friendIds
                .Where(friendId =>
                    friendPresence.TryGetValue(friendId.ConvertToUInt64(), out var presence) &&
                    IsOnlinePresence(presence))
                .ToArray();
            if (onlineFriendIds.Length == 0)
            {
                result.TrySetResult(Array.Empty<RemoteFriendPresence>());
                return;
            }

            var requestedInfo = statusInfo |
                EClientPersonaStateFlag.PlayerName |
                EClientPersonaStateFlag.GameExtraInfo |
                EClientPersonaStateFlag.GameDataBlob;
            friends.RequestFriendInfo(onlineFriendIds, requestedInfo);
            await WaitForPresenceBurstAsync(
                presenceUpdates,
                disconnected,
                TimeSpan.FromSeconds(1)
            );

            var gameAppIds = new HashSet<uint>();
            foreach (var friendId in onlineFriendIds)
            {
                if (friendPresence.TryGetValue(friendId.ConvertToUInt64(), out var presence) &&
                    string.IsNullOrWhiteSpace(presence.GameName) &&
                    presence.GameAppId is { } appId &&
                    appId > 0)
                {
                    gameAppIds.Add(appId);
                }
            }

            using var appNameLookupSlots = new SemaphoreSlim(4);
            var appNameTasks = gameAppIds.ToDictionary(
                appId => appId,
                appId => FetchFriendGameNameAsync(appId, appNameLookupSlots)
            );
            await Task.WhenAll(appNameTasks.Values);

            var friendsResult = onlineFriendIds
                .Select(async friendId =>
                {
                    friendPresence.TryGetValue(friendId.ConvertToUInt64(), out var presence);
                    var gameName = presence?.GameName;
                    if (string.IsNullOrWhiteSpace(gameName) &&
                        presence?.GameAppId is { } appId &&
                        appId > 0)
                    {
                        var resolvedName = appNameTasks.TryGetValue(appId, out var appNameTask)
                            ? await appNameTask
                            : null;
                        gameName = string.IsNullOrWhiteSpace(resolvedName)
                            ? $"Steam app {appId}"
                            : resolvedName;
                    }

                    return CreateFriendPresence(
                        friendId.ConvertToUInt64(),
                        presence?.Name ?? friends.GetFriendPersonaName(friendId),
                        presence?.State,
                        gameName,
                        presence?.AvatarHash ?? friends.GetFriendAvatar(friendId)
                    );
                })
                .ToArray();
            var resolvedFriends = await Task.WhenAll(friendsResult);
            result.TrySetResult(resolvedFriends);
        }
        catch (Exception exception)
        {
            result.TrySetException(exception);
        }
    }

    private static bool IsOnlinePresence(FriendPresenceData presence)
    {
        return !string.IsNullOrWhiteSpace(presence.GameName) ||
            presence.GameAppId is > 0 ||
            presence.State is { } state &&
                state is not EPersonaState.Offline and not EPersonaState.Invisible;
    }

    private static async Task WaitForPresenceBurstAsync(
        SemaphoreSlim presenceUpdates,
        Task disconnected,
        TimeSpan maxWait
    )
    {
        var deadline = DateTime.UtcNow + maxWait;
        var receivedUpdate = false;
        while (!disconnected.IsCompleted)
        {
            var remaining = deadline - DateTime.UtcNow;
            if (remaining <= TimeSpan.Zero)
            {
                return;
            }

            var wait = receivedUpdate ? TimeSpan.FromMilliseconds(150) : remaining;
            if (wait > remaining)
            {
                wait = remaining;
            }

            if (await presenceUpdates.WaitAsync(wait))
            {
                receivedUpdate = true;
                while (presenceUpdates.Wait(0))
                {
                }
            }
            else if (receivedUpdate)
            {
                return;
            }
        }
    }

    private static FriendPresenceData MergeFriendPresence(
        FriendPresenceData? current,
        CMsgClientPersonaState.Friend friend
    )
    {
        var state = friend.ShouldSerializepersona_state()
            ? (EPersonaState)friend.persona_state
            : current?.State;
        var name = friend.ShouldSerializeplayer_name() && IsUsablePersonaName(friend.player_name)
            ? friend.player_name.Trim()
            : current?.Name;
        var gameName = current?.GameName;
        if (friend.ShouldSerializegame_name())
        {
            gameName = string.IsNullOrWhiteSpace(friend.game_name) ? null : friend.game_name.Trim();
        }

        var gameAppId = current?.GameAppId;
        if (friend.ShouldSerializegame_played_app_id())
        {
            gameAppId = friend.game_played_app_id > 0 ? friend.game_played_app_id : null;
        }

        if (state is EPersonaState.Offline or EPersonaState.Invisible)
        {
            gameName = null;
            gameAppId = null;
        }

        var avatarHash = current?.AvatarHash;
        if (friend.ShouldSerializeavatar_hash())
        {
            avatarHash = friend.avatar_hash is { Length: > 0 } ? friend.avatar_hash : null;
        }

        return new FriendPresenceData(
            state,
            name,
            gameName,
            gameAppId,
            avatarHash
        );
    }

    private static RemoteFriendPresence CreateFriendPresence(
        ulong steamId,
        string? name,
        EPersonaState? state,
        string? gameName,
        byte[]? avatarHash
    )
    {
        var status = state switch
        {
            EPersonaState.Invisible => "Offline",
            { } knownState => knownState.ToString(),
            _ when !string.IsNullOrWhiteSpace(gameName) => "Online",
            _ => "Unknown",
        };
        var normalizedName = name?.Trim();
        var avatarUrl = avatarHash is { Length: > 0 }
            ? $"https://avatars.steamstatic.com/{Convert.ToHexString(avatarHash).ToLowerInvariant()}_medium.jpg"
            : null;
        return new RemoteFriendPresence(
            steamId.ToString(System.Globalization.CultureInfo.InvariantCulture),
            IsUsablePersonaName(normalizedName) ? normalizedName! : "Steam friend",
            status,
            status == "Offline" || string.IsNullOrWhiteSpace(gameName) ? null : gameName.Trim(),
            avatarUrl
        );
    }

    private static async Task ReadGameDetailsAsync(
        Player player,
        SteamFriends friends,
        Task<IReadOnlyList<SteamID>> friendIds,
        ConcurrentDictionary<ulong, string> friendPersonaNames,
        string steamId,
        uint appId,
        DetailsProgressPublisher progress,
        Task<(SteamStoreInfo? Info, string? Error)> storeInfoTask,
        TaskCompletionSource<SteamGameDetails> result
    )
    {
        try
        {
            var schemaJob = player.GetGameAchievements(new CPlayer_GetGameAchievements_Request
            {
                appid = appId,
                language = "english",
                hash_only = false,
            });
            var userJob = player.GetUserAchievements(new CPlayer_GetUserAchievements_Request
            {
                steamid = ulong.Parse(steamId, System.Globalization.CultureInfo.InvariantCulture),
                appid = appId,
            });
            var schemaTask = AwaitJobAsync(schemaJob);
            var userTask = AwaitJobAsync(userJob);

            var schemaResponse = await schemaTask;
            var hasAchievementDefinitions = schemaResponse.Result == EResult.OK;
            if (!hasAchievementDefinitions && schemaResponse.Result != EResult.NoMatch)
            {
                throw new InvalidOperationException(
                    $"Steam did not return achievement definitions ({schemaResponse.Result})."
                );
            }

            var friendStatsTask = ReadFriendStatsAsync(
                player,
                friends,
                friendIds,
                friendPersonaNames,
                appId,
                hasAchievementDefinitions ? schemaResponse.Body.achievements.Count : 0,
                progress.SetFriend
            );
            var userResponse = await userTask;
            if (userResponse.Result != EResult.OK &&
                !(userResponse.Result == EResult.NoMatch && !hasAchievementDefinitions))
            {
                throw new InvalidOperationException(
                    $"Steam did not return this account's achievements ({userResponse.Result})."
                );
            }

            var unlockedById = userResponse.Result == EResult.OK
                ? userResponse.Body.achievements.ToDictionary(achievement => achievement.internal_key)
                : null;
            var achievements = hasAchievementDefinitions
                ? schemaResponse.Body.achievements
                    .Select(achievement =>
                    {
                        var userAchievement = unlockedById?.GetValueOrDefault(achievement.internal_key);
                        var percent = double.TryParse(
                            achievement.player_percent_unlocked,
                            System.Globalization.NumberStyles.Float,
                            System.Globalization.CultureInfo.InvariantCulture,
                            out var parsedPercent
                        )
                            ? parsedPercent
                            : (double?)null;
                        return new RemoteAchievement(
                            achievement.internal_key.ToString(System.Globalization.CultureInfo.InvariantCulture),
                            string.IsNullOrWhiteSpace(achievement.localized_name)
                                ? achievement.internal_name
                                : achievement.localized_name,
                            achievement.localized_desc ?? string.Empty,
                            achievement.icon,
                            achievement.icon_gray,
                            achievement.hidden,
                            percent,
                            userAchievement?.unlocked ?? false,
                            userAchievement is { unlock_time: > 0 } ? userAchievement.unlock_time : null
                        );
                    })
                    .ToArray()
                : Array.Empty<RemoteAchievement>();

            progress.SetAchievements(achievements);

            await Task.WhenAll(storeInfoTask, friendStatsTask);
            var storeInfo = await storeInfoTask;
            var friendStats = await friendStatsTask;
            result.TrySetResult(new SteamGameDetails(
                achievements,
                StoreInfo: storeInfo.Info,
                StoreInfoError: storeInfo.Error,
                Friends: friendStats.Friends,
                FriendsError: friendStats.Error
            ));
        }
        catch (Exception exception)
        {
            result.TrySetException(exception);
        }
    }

    private static async Task<(SteamStoreInfo? Info, string? Error)> FetchStoreInfoWithProgressAsync(
        uint appId,
        DetailsProgressPublisher progress
    )
    {
        var result = await FetchStoreInfoAsync(appId);
        progress.SetStoreInfo(result.Info, result.Error);
        return result;
    }

    private static async Task<(RemoteFriendStats[] Friends, string? Error)> ReadFriendStatsAsync(
        Player player,
        SteamFriends friends,
        Task<IReadOnlyList<SteamID>> friendIdsTask,
        ConcurrentDictionary<ulong, string> friendPersonaNames,
        uint appId,
        int achievementCount,
        Action<RemoteFriendStats> onFriendUpdate
    )
    {
        IReadOnlyList<SteamID> friendIds;
        try
        {
            friendIds = await friendIdsTask.WaitAsync(TimeSpan.FromSeconds(8));
        }
        catch (TimeoutException)
        {
            return (Array.Empty<RemoteFriendStats>(), "Steam did not provide your friends list.");
        }

        const int friendLimit = 8;
        var checkedFriendIds = friendIds.Take(friendLimit).ToArray();
        if (checkedFriendIds.Length > 0)
        {
            friends.RequestFriendInfo(checkedFriendIds, EClientPersonaStateFlag.PlayerName);
        }

        using var concurrencyLimit = new SemaphoreSlim(4);
        var friendResults = await Task.WhenAll(checkedFriendIds
            .Select(async friendId =>
            {
                await concurrencyLimit.WaitAsync();
                try
                {
                    return await ReadFriendStatsForGameAsync(
                        player,
                        friends,
                        friendId,
                        friendPersonaNames,
                        appId,
                        achievementCount,
                        onFriendUpdate
                    );
                }
                finally
                {
                    concurrencyLimit.Release();
                }
            }));
        var stats = friendResults
            .Where(result => result.Stats is not null)
            .Select(result => result.Stats!)
            .ToArray();
        var unavailableProfiles = friendResults.Count(result => result.ProfileUnavailable);
        var unavailableRequests = friendResults.Sum(result => result.UnavailableRequests);

        var errors = new List<string>();
        if (unavailableProfiles > 0)
        {
            errors.Add($"No public game stats were found for {unavailableProfiles} of the friends checked.");
        }
        if (unavailableRequests > 0)
        {
            errors.Add($"Steam blocked or timed out on {unavailableRequests} friend stat request(s); private profiles may restrict access.");
        }
        if (friendIds.Count > friendLimit)
        {
            errors.Add($"Only the first {friendLimit} friends in your Steam friend list were checked.");
        }
        if (stats.Length == 0 && errors.Count == 0)
        {
            errors.Add("No friends have shared game stats for this title.");
        }

        return (stats, errors.Count > 0 ? string.Join(" ", errors) : null);
    }

    private static async Task<FriendStatsLookup> ReadFriendStatsForGameAsync(
        Player player,
        SteamFriends friends,
        SteamID friendId,
        ConcurrentDictionary<ulong, string> friendPersonaNames,
        uint appId,
        int achievementCount,
        Action<RemoteFriendStats> onFriendUpdate
    )
    {
        var steamId = friendId.ConvertToUInt64().ToString(System.Globalization.CultureInfo.InvariantCulture);
        var nameTask = ReadFriendPersonaNameAsync(friends, friendId, friendPersonaNames);
        var achievementTask = ReadFriendAchievementPercentAsync(
            player,
            friendId,
            appId,
            achievementCount
        );
        var playtimeTask = ReadFriendPlaytimeAsync(player, friendId, appId);
        int? achievementPercent = null;
        long? playtimeMinutes = null;
        string? lastPlayed = null;
        var achievementUnavailable = 0;
        var playtimeUnavailable = 0;

        async Task PublishIfAvailableAsync()
        {
            if (achievementPercent is not null || playtimeMinutes is not null)
            {
                var name = await nameTask;
                onFriendUpdate(new RemoteFriendStats(
                    steamId,
                    name,
                    achievementPercent,
                    playtimeMinutes,
                    lastPlayed
                ));
            }
        }

        var firstCompleted = await Task.WhenAny(achievementTask, playtimeTask);
        if (firstCompleted == achievementTask)
        {
            var achievement = await achievementTask;
            achievementPercent = achievement.AchievementPercent;
            achievementUnavailable = achievement.UnavailableRequests;
            await PublishIfAvailableAsync();

            var playtime = await playtimeTask;
            playtimeMinutes = playtime.PlaytimeMinutes;
            lastPlayed = playtime.LastPlayed;
            playtimeUnavailable = playtime.UnavailableRequests;
            await PublishIfAvailableAsync();
        }
        else
        {
            var playtime = await playtimeTask;
            playtimeMinutes = playtime.PlaytimeMinutes;
            lastPlayed = playtime.LastPlayed;
            playtimeUnavailable = playtime.UnavailableRequests;
            await PublishIfAvailableAsync();

            var achievement = await achievementTask;
            achievementPercent = achievement.AchievementPercent;
            achievementUnavailable = achievement.UnavailableRequests;
            await PublishIfAvailableAsync();
        }

        var unavailableRequests = achievementUnavailable + playtimeUnavailable;

        if (achievementPercent is null && playtimeMinutes is null)
        {
            return new FriendStatsLookup(null, unavailableRequests, true);
        }

        return new FriendStatsLookup(
            new RemoteFriendStats(
                steamId,
                await nameTask,
                achievementPercent,
                playtimeMinutes,
                lastPlayed
            ),
            unavailableRequests,
            false
        );
    }

    private static async Task<string> ReadFriendPersonaNameAsync(
        SteamFriends friends,
        SteamID friendId,
        ConcurrentDictionary<ulong, string> friendPersonaNames
    )
    {
        var friendSteamId = friendId.ConvertToUInt64();
        for (var attempt = 0; attempt < 20; attempt++)
        {
            if (friendPersonaNames.TryGetValue(friendSteamId, out var cachedName) &&
                IsUsablePersonaName(cachedName))
            {
                return cachedName;
            }

            var personaName = friends.GetFriendPersonaName(friendId);
            if (personaName is { } knownName && IsUsablePersonaName(knownName))
            {
                return knownName;
            }

            await Task.Delay(TimeSpan.FromMilliseconds(100));
        }

        return "Steam friend";
    }

    private static bool IsUsablePersonaName(string? name) =>
        !string.IsNullOrWhiteSpace(name) &&
        !name.StartsWith('#') &&
        !string.Equals(name, "Steam friend", StringComparison.OrdinalIgnoreCase);

    private static async Task<(int? AchievementPercent, int UnavailableRequests)> ReadFriendAchievementPercentAsync(
        Player player,
        SteamID friendId,
        uint appId,
        int achievementCount
    )
    {
        if (achievementCount == 0)
        {
            return (null, 0);
        }

        try
        {
            var response = await AwaitJobAsync(player.GetUserAchievements(new CPlayer_GetUserAchievements_Request
            {
                steamid = friendId.ConvertToUInt64(),
                appid = appId,
            })).WaitAsync(TimeSpan.FromSeconds(5));
            if (response.Result != EResult.OK)
            {
                return (null, 1);
            }

            var unlockedCount = response.Body.achievements.Count(achievement => achievement.unlocked);
            return ((int)Math.Round(unlockedCount * 100d / achievementCount), 0);
        }
        catch (Exception exception) when (
            exception is InvalidOperationException or TimeoutException or IOException
        )
        {
            return (null, 1);
        }
    }

    private static async Task<(long? PlaytimeMinutes, string? LastPlayed, int UnavailableRequests)> ReadFriendPlaytimeAsync(
        Player player,
        SteamID friendId,
        uint appId
    )
    {
        try
        {
            var response = await AwaitJobAsync(player.GetOwnedGames(new CPlayer_GetOwnedGames_Request
            {
                steamid = friendId.ConvertToUInt64(),
                include_played_free_games = true,
            })).WaitAsync(TimeSpan.FromSeconds(5));
            if (response.Result != EResult.OK)
            {
                return (null, null, 1);
            }

            var game = response.Body.games.FirstOrDefault(item => item.appid == appId);
            if (game is null)
            {
                return (null, null, 0);
            }

            var lastPlayed = game.rtime_last_played > 0
                ? DateTimeOffset.FromUnixTimeSeconds(game.rtime_last_played)
                    .UtcDateTime.ToString("yyyy-MM-dd HH:mm:ss")
                : null;
            return (Math.Max(game.playtime_forever, 0), lastPlayed, 0);
        }
        catch (Exception exception) when (
            exception is InvalidOperationException or TimeoutException or IOException
        )
        {
            return (null, null, 1);
        }
    }

    private static HttpClient CreateStoreClient()
    {
        var client = new HttpClient { Timeout = TimeSpan.FromSeconds(10) };
        client.DefaultRequestHeaders.UserAgent.ParseAdd("AOG/0.1.0");
        return client;
    }

    private static async Task<string?> FetchFriendGameNameAsync(uint appId, SemaphoreSlim lookupSlots)
    {
        await lookupSlots.WaitAsync();
        try
        {
            using var timeout = new CancellationTokenSource(TimeSpan.FromMilliseconds(1500));
            var url = $"https://store.steampowered.com/api/appdetails?appids={appId}&l=english";
            using var response = await StoreClient.GetAsync(
                url,
                HttpCompletionOption.ResponseHeadersRead,
                timeout.Token
            );
            if (!response.IsSuccessStatusCode)
            {
                return null;
            }

            await using var stream = await response.Content.ReadAsStreamAsync(timeout.Token);
            var payload = await JsonSerializer.DeserializeAsync<Dictionary<string, StoreDetailsResponse>>(
                stream,
                JsonOptions,
                timeout.Token
            );
            var key = appId.ToString(System.Globalization.CultureInfo.InvariantCulture);
            if (payload is null ||
                !payload.TryGetValue(key, out var result) ||
                !result.Success ||
                result.Data is not { } data ||
                string.IsNullOrWhiteSpace(data.Name))
            {
                return null;
            }

            return data.Name.Trim();
        }
        catch (HttpRequestException)
        {
            return null;
        }
        catch (OperationCanceledException)
        {
            return null;
        }
        catch (JsonException)
        {
            return null;
        }
        catch (IOException)
        {
            return null;
        }
        finally
        {
            lookupSlots.Release();
        }
    }

    private static async Task<(SteamStoreInfo? Info, string? Error)> FetchStoreInfoAsync(uint appId)
    {
        try
        {
            var url = $"https://store.steampowered.com/api/appdetails?appids={appId}&l=english";
            using var response = await StoreClient.GetAsync(url, HttpCompletionOption.ResponseHeadersRead);
            if (!response.IsSuccessStatusCode)
            {
                return (null, $"Steam Store details returned HTTP {(int)response.StatusCode}.");
            }

            await using var stream = await response.Content.ReadAsStreamAsync();
            var payload = await JsonSerializer.DeserializeAsync<Dictionary<string, StoreDetailsResponse>>(
                stream,
                JsonOptions
            );
            if (payload is null ||
                !payload.TryGetValue(appId.ToString(System.Globalization.CultureInfo.InvariantCulture), out var result) ||
                !result.Success ||
                result.Data is not { } data)
            {
                return (null, "Steam Store details are unavailable for this game.");
            }

            return (new SteamStoreInfo(
                PlainText(data.ShortDescription),
                data.HeaderImage,
                data.Screenshots?
                    .Where(screenshot => !string.IsNullOrWhiteSpace(screenshot.FullPath))
                    .Select(screenshot => new SteamStoreScreenshot(
                        screenshot.FullPath!,
                        string.IsNullOrWhiteSpace(screenshot.ThumbnailPath)
                            ? screenshot.FullPath!
                            : screenshot.ThumbnailPath
                    ))
                    .Take(12)
                    .ToArray() ?? Array.Empty<SteamStoreScreenshot>(),
                data.Movies?
                    .Select(movie => new
                    {
                        Movie = movie,
                        Urls = new[]
                        {
                            movie.Mp4?.Standard,
                            movie.Mp4?.Max,
                            movie.Webm?.Standard,
                            movie.Webm?.Max,
                            movie.HlsH264,
                        }
                        .Where(url => !string.IsNullOrWhiteSpace(url))
                        .Select(url => url!.Trim())
                        .Distinct(StringComparer.OrdinalIgnoreCase)
                        .ToArray(),
                    })
                    .Where(movie => movie.Urls.Length > 0)
                    .Select(movie => new SteamStoreVideo(
                        string.IsNullOrWhiteSpace(movie.Movie.Name) ? "Trailer" : PlainText(movie.Movie.Name) ?? "Trailer",
                        movie.Urls[0],
                        movie.Movie.Thumbnail ?? data.HeaderImage ?? string.Empty,
                        movie.Urls.Skip(1).ToArray()
                    ))
                    .Take(8)
                    .ToArray() ?? Array.Empty<SteamStoreVideo>(),
                ReadLabels(data.Genres),
                ReadLabels(data.Categories),
                PlainText(data.ReleaseDate?.Date),
                data.Metacritic?.Score,
                ReadNames(data.Developers),
                ReadNames(data.Publishers)
            ), null);
        }
        catch (HttpRequestException)
        {
            return (null, "Could not reach Steam Store for game details.");
        }
        catch (TaskCanceledException)
        {
            return (null, "Steam Store details timed out.");
        }
        catch (IOException)
        {
            return (null, "Steam Store details could not be read.");
        }
        catch (JsonException)
        {
            return (null, "Steam Store returned invalid game details.");
        }
    }

    private static string? PlainText(string? value)
    {
        if (string.IsNullOrWhiteSpace(value))
        {
            return null;
        }

        var text = Regex.Replace(value, "<[^>]*>", " ");
        text = WebUtility.HtmlDecode(text);
        text = Regex.Replace(text, @"\s+", " ").Trim();
        return string.IsNullOrWhiteSpace(text) ? null : text;
    }

    private static string[] ReadLabels(StoreLabel[]? items) =>
        items?
            .Select(item => PlainText(item.Description))
            .Where(value => !string.IsNullOrWhiteSpace(value))
            .Select(value => value!)
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToArray() ?? Array.Empty<string>();

    private static string[] ReadNames(string[]? items) =>
        items?
            .Select(PlainText)
            .Where(value => !string.IsNullOrWhiteSpace(value))
            .Select(value => value!)
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToArray() ?? Array.Empty<string>();

    private static async Task<IReadOnlyCollection<SteamApps.PICSProductInfoCallback>> ReadProductInfoAsync(
        SteamApps apps,
        IEnumerable<SteamApps.PICSRequest> appRequests,
        IEnumerable<SteamApps.PICSRequest> packageRequests
    )
    {
        var result = await apps.PICSGetProductInfo(appRequests, packageRequests);
        if (!result.Complete)
        {
            throw new InvalidOperationException("Steam returned incomplete product information.");
        }

        if (result.Results is null)
        {
            return Array.Empty<SteamApps.PICSProductInfoCallback>();
        }

        return result.Results;
    }

    private static IEnumerable<uint> ReadPackageAppIds(KeyValue package)
    {
        var appIds = FindChild(package, "appids");
        if (appIds is null)
        {
            yield break;
        }

        foreach (var value in appIds.Children)
        {
            if (uint.TryParse(value.Value, out var appId) && appId != 0)
            {
                yield return appId;
            }
        }
    }

    private static string? ReadKeyValue(KeyValue root, params string[] path)
    {
        var current = root;
        foreach (var segment in path)
        {
            current = FindChild(current, segment);
            if (current is null)
            {
                return null;
            }
        }

        return current.Value;
    }

    private static string[] ReadMetadataList(KeyValue root, params string[] path)
    {
        var current = root;
        foreach (var segment in path)
        {
            current = FindChild(current, segment);
            if (current is null)
            {
                return Array.Empty<string>();
            }
        }

        return current.Children
            .Select(child => child.Value?.Trim())
            .Where(value => !string.IsNullOrWhiteSpace(value) && !uint.TryParse(value, out _))
            .Select(value => value!)
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToArray();
    }

    private static string[] ReadOperatingSystems(KeyValue root)
    {
        var value = ReadKeyValue(root, "common", "oslist");
        if (string.IsNullOrWhiteSpace(value))
        {
            return Array.Empty<string>();
        }

        var systems = value.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Select(system => system.ToLowerInvariant() switch
            {
                "windows" => "Windows",
                "macos" or "osx" => "macOS",
                "linux" => "Linux",
                _ => null,
            })
            .Where(system => system is not null)
            .Select(system => system!)
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToArray();
        return systems;
    }

    private static KeyValue? FindChild(KeyValue root, string name) =>
        root.Children.FirstOrDefault(child => string.Equals(child.Name, name, StringComparison.OrdinalIgnoreCase));

    private static async Task<T> RunCallbackLoopAsync<T>(
        CallbackManager callbacks,
        Task<T> completion,
        TimeSpan timeout
    )
    {
        var deadline = DateTime.UtcNow + timeout;
        while (!completion.IsCompleted && DateTime.UtcNow < deadline)
        {
            callbacks.RunWaitCallbacks(TimeSpan.FromMilliseconds(500));
        }

        if (!completion.IsCompleted)
        {
            throw new TimeoutException("Steam did not complete the operation in time.");
        }

        return await completion;
    }

    private static async Task<T> AwaitJobAsync<T>(AsyncJob<T> job)
        where T : CallbackMsg => await job;

    internal static void Emit(string type, object payload)
    {
        var message = JsonSerializer.Serialize(new { type, payload }, JsonOptions);
        lock (OutputLock)
        {
            Console.Out.WriteLine(message);
            Console.Out.Flush();
        }
    }
}
