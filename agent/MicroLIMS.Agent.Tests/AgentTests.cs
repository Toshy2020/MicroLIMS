using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace MicroLIMS.Agent.Tests;

public sealed class AgentTests : IDisposable
{
    private readonly string _tempRoot;

    public AgentTests()
    {
        _tempRoot = Path.Combine(Path.GetTempPath(), "microlims-agent-tests-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(_tempRoot);
    }

    public void Dispose()
    {
        try
        {
            if (Directory.Exists(_tempRoot))
                Directory.Delete(_tempRoot, recursive: true);
        }
        catch
        {
        }
    }

    private sealed class InMemoryKeyStore(string? key) : IAgentKeyStore
    {
        public string? Key { get; set; } = key;
        public Task<string?> GetKeyAsync(CancellationToken ct = default) => Task.FromResult(Key);
        public Task SaveKeyAsync(string plainKey, CancellationToken ct = default)
        {
            Key = plainKey;
            return Task.CompletedTask;
        }
    }

    private sealed class FakeSerialPortAdapter : ISerialPortAdapter
    {
        private readonly Queue<byte[]> _chunks = new();
        private byte[] _current = [];
        private int _offset;

        public bool IsOpen { get; private set; }
        public int BytesToRead => (_current.Length - _offset) + _chunks.Sum(c => c.Length);
        public event EventHandler? DataReceived;

        public void PushChunk(byte[] bytes)
        {
            _chunks.Enqueue(bytes);
            DataReceived?.Invoke(this, EventArgs.Empty);
        }

        public void Open() => IsOpen = true;
        public void Close() => IsOpen = false;
        public void Dispose() => IsOpen = false;

        public int Read(byte[] buffer, int offset, int count)
        {
            if (_offset >= _current.Length)
            {
                if (_chunks.Count == 0) return 0;
                _current = _chunks.Dequeue();
                _offset = 0;
            }

            var available = _current.Length - _offset;
            var toCopy = Math.Min(count, available);
            Buffer.BlockCopy(_current, _offset, buffer, offset, toCopy);
            _offset += toCopy;
            return toCopy;
        }
    }

    private sealed class FakeTimeProvider : TimeProvider
    {
        private readonly object _gate = new();
        private DateTimeOffset _now;
        private readonly List<FakeTimer> _timers = [];

        public FakeTimeProvider(DateTimeOffset start) => _now = start;

        public override DateTimeOffset GetUtcNow()
        {
            lock (_gate) return _now;
        }

        public void Advance(TimeSpan delta)
        {
            List<FakeTimer> due;
            lock (_gate)
            {
                _now = _now.Add(delta);
                due = _timers.Where(t => !t.Disposed && t.NextFireUtc is { } next && next <= _now).ToList();
            }

            foreach (var timer in due)
                timer.Fire(_now);
        }

        public override ITimer CreateTimer(TimerCallback callback, object? state, TimeSpan dueTime, TimeSpan period)
        {
            var timer = new FakeTimer(this, callback, state, dueTime, period);
            lock (_gate) _timers.Add(timer);
            return timer;
        }

        internal void Unregister(FakeTimer timer)
        {
            lock (_gate) _timers.Remove(timer);
        }

        internal sealed class FakeTimer : ITimer
        {
            private readonly FakeTimeProvider _owner;
            private readonly TimerCallback _callback;
            private readonly object? _state;
            private TimeSpan _period;

            public DateTimeOffset? NextFireUtc { get; private set; }
            public bool Disposed { get; private set; }

            public FakeTimer(FakeTimeProvider owner, TimerCallback callback, object? state, TimeSpan dueTime, TimeSpan period)
            {
                _owner = owner;
                _callback = callback;
                _state = state;
                _period = period;
                Change(dueTime, period);
            }

            public bool Change(TimeSpan dueTime, TimeSpan period)
            {
                if (Disposed) return false;
                _period = period;
                NextFireUtc = dueTime == Timeout.InfiniteTimeSpan ? null : _owner.GetUtcNow().Add(dueTime);
                return true;
            }

            public void Fire(DateTimeOffset now)
            {
                if (Disposed) return;
                NextFireUtc = _period == Timeout.InfiniteTimeSpan || _period <= TimeSpan.Zero
                    ? null
                    : now.Add(_period);
                _callback(_state);
            }

            public void Dispose()
            {
                Disposed = true;
                NextFireUtc = null;
                _owner.Unregister(this);
            }

            public ValueTask DisposeAsync()
            {
                Dispose();
                return ValueTask.CompletedTask;
            }
        }
    }

    private sealed class StubHttpServerHandler(Func<HttpRequestMessage, CancellationToken, Task<HttpResponseMessage>> handler)
        : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) =>
            handler(request, cancellationToken);
    }

    [Fact]
    public async Task SerialFrameListener_splits_frames_ignores_empty_lines_and_queues_into_outbox()
    {
        var dbPath = Path.Combine(_tempRoot, "serial-outbox.db");
        var outbox = new Outbox(dbPath);
        await outbox.InitializeAsync();

        var settings = new InstrumentEndpointSettings { EquipmentId = 10, EquipmentCode = "BAL-01", Transport = "Serial", PortName = "COM3" };
        var port = new FakeSerialPortAdapter();
        port.Open();
        port.PushChunk(Encoding.ASCII.GetBytes("S S   12.34"));
        port.PushChunk(Encoding.ASCII.GetBytes("00 g\r\n\r\n   \nS D   1.2500 g\n"));

        var listener = new SerialFrameListener(settings, outbox, NullLogger<SerialFrameListener>.Instance, _ => port);
        var queued = await listener.DrainAvailableAsync(port, CancellationToken.None);

        Assert.Equal(2, queued);
        var items = await outbox.GetPendingOrSentAsync();
        Assert.Equal(2, items.Count);
        Assert.Equal(OutboxItemKind.Frame, items[0].Kind);
        Assert.Equal(10, items[0].EquipmentId);
        Assert.Equal("S S   12.3400 g", Encoding.ASCII.GetString(items[0].PayloadBytes!));
        Assert.Equal("S D   1.2500 g", Encoding.ASCII.GetString(items[1].PayloadBytes!));
    }

    [Fact]
    public async Task TcpFrameListener_reads_loopback_stream_and_queues_into_outbox()
    {
        var dbPath = Path.Combine(_tempRoot, "tcp-outbox.db");
        var outbox = new Outbox(dbPath);
        await outbox.InitializeAsync();

        using var tcpListener = new TcpListener(IPAddress.Loopback, 0);
        tcpListener.Start();
        var port = ((IPEndPoint)tcpListener.LocalEndpoint).Port;

        var serverTask = Task.Run(async () =>
        {
            using var serverClient = await tcpListener.AcceptTcpClientAsync();
            await using var stream = serverClient.GetStream();
            var bytes = Encoding.ASCII.GetBytes("S S   5.0000 g\r\nN + 7.1234 g\n");
            await stream.WriteAsync(bytes);
            await stream.FlushAsync();
        });

        using var tcpClient = new TcpClient();
        await tcpClient.ConnectAsync(IPAddress.Loopback, port);
        await using var clientStream = tcpClient.GetStream();

        var listener = new TcpFrameListener(
            new InstrumentEndpointSettings { EquipmentId = 22, EquipmentCode = "BAL-TCP", Transport = "Tcp", Host = "127.0.0.1", TcpPort = port },
            outbox,
            NullLogger<TcpFrameListener>.Instance);

        var queued = await listener.ReadStreamAsync(clientStream, CancellationToken.None);
        await serverTask;

        Assert.Equal(2, queued);
        var items = await outbox.GetPendingOrSentAsync();
        Assert.Equal(2, items.Count);
        Assert.Equal(22, items[0].EquipmentId);
        Assert.Equal("S S   5.0000 g", Encoding.ASCII.GetString(items[0].PayloadBytes!));
        Assert.Equal("N + 7.1234 g", Encoding.ASCII.GetString(items[1].PayloadBytes!));
    }

    [Fact]
    public async Task Outbox_resends_after_restart_and_server_keeps_one_copy()
    {
        var dbPath = Path.Combine(_tempRoot, "restart-outbox.db");
        var archiveFile = Path.Combine(_tempRoot, "report.pdf");
        var reportBytes = Encoding.UTF8.GetBytes("ChemStation Report Payload 001");
        await File.WriteAllBytesAsync(archiveFile, reportBytes);
        var sha = Convert.ToHexString(SHA256.HashData(reportBytes)).ToLowerInvariant();
        var manifest = JsonSerializer.Serialize(new[] { new { path = "report.pdf", sha256 = sha, bytes = reportBytes.LongLength } });

        var t0 = new DateTimeOffset(2026, 11, 28, 10, 0, 0, TimeSpan.Zero);
        var time = new FakeTimeProvider(t0);

        // Session 1: enqueue item and simulate mid-send crash (status left as Sent after server already received it once).
        long itemId;
        {
            var outbox1 = new Outbox(dbPath, time);
            var id = await outbox1.EnqueueExportFileAsync(
                equipmentId: 5,
                filePath: archiveFile,
                manifestJson: manifest,
                sequenceName: "SEQ-100",
                injectionNumber: 1,
                acquiredAtLocalText: "2026-11-28 09:55:00",
                sha256: sha);
            Assert.NotNull(id);
            itemId = id.Value;
            await outbox1.MarkSentAsync(itemId);

            // Idempotent enqueue with identical (Kind, EquipmentId, Sha256) returns null and keeps 1 row.
            Assert.Null(await outbox1.EnqueueExportFileAsync(5, archiveFile, manifest, "SEQ-100", 1, "2026-11-28 09:55:00", sha));
        }

        // Local stub server simulating MicroLIMS backend deduplicating by SHA-256 across attempts.
        var storedBySha = new Dictionary<string, byte[]>(StringComparer.Ordinal);
        var receiveCallCount = 0;
        var alreadyReceivedResponses = new List<bool>();

        var handler = new StubHttpServerHandler(async (req, ct) =>
        {
            Assert.Equal("/api/instrument-ingest/receive", req.RequestUri!.AbsolutePath);
            Assert.True(req.Headers.TryGetValues(IngestClient.AgentKeyHeaderName, out var keys));
            Assert.Equal("lims_agent_AGT-1_secret", keys.Single());

            receiveCallCount++;
            var multipart = Assert.IsType<MultipartFormDataContent>(req.Content);
            var reportPart = multipart.Single(c => c.Headers.ContentDisposition?.Name?.Trim('"') == "report");
            var uploadedBytes = await reportPart.ReadAsByteArrayAsync(ct);
            var shaPart = await multipart.Single(c => c.Headers.ContentDisposition?.Name?.Trim('"') == "reportSha256").ReadAsStringAsync(ct);

            var computedSha = Convert.ToHexString(SHA256.HashData(uploadedBytes)).ToLowerInvariant();
            Assert.Equal(shaPart, computedSha);

            var alreadyReceived = storedBySha.ContainsKey(computedSha);
            if (!alreadyReceived)
                storedBySha[computedSha] = uploadedBytes;

            alreadyReceivedResponses.Add(alreadyReceived);

            var payload = JsonSerializer.Serialize(new
            {
                success = true,
                data = new { ingestId = 1, versionId = 1, versionNo = 1, status = "PendingReview", alreadyReceived }
            });
            return new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(payload, Encoding.UTF8, "application/json")
            };
        });

        using var http = new HttpClient(handler) { BaseAddress = new Uri("https://lims.test/") };
        var keyStore = new InMemoryKeyStore("lims_agent_AGT-1_secret");
        var client = new IngestClient(http, keyStore, time);

        // Simulate initial upload reaching server before the agent crashed mid-response:
        var preRestartResult = await client.SendExportFileAsync((await new Outbox(dbPath, time).GetPendingOrSentAsync()).Single());
        Assert.Equal(IngestSendOutcome.Confirmed, preRestartResult.Outcome);
        Assert.False(preRestartResult.AlreadyReceived);

        // Session 2 (fresh Outbox instance simulating agent process restart): resends Sent item.
        var outbox2 = new Outbox(dbPath, time);
        var worker = new OutboxDispatchWorker(
            outbox2,
            client,
            new AgentSettings { ServerBaseUrl = "https://lims.test/", DispatchIntervalSeconds = 5 },
            time,
            NullLogger<OutboxDispatchWorker>.Instance);

        var confirmed = await worker.DispatchOnceAsync();
        Assert.Equal(1, confirmed);

        Assert.Equal(2, receiveCallCount);
        Assert.Equal([false, true], alreadyReceivedResponses);
        Assert.Single(storedBySha);
        Assert.Equal(reportBytes, storedBySha[sha]);

        // Fresh Outbox instance sees item Confirmed and no longer Pending/Sent.
        var outbox3 = new Outbox(dbPath, time);
        Assert.Empty(await outbox3.GetPendingOrSentAsync());
        var row = Assert.Single(await outbox3.GetAllAsync());
        Assert.Equal(itemId, row.Id);
        Assert.Equal(OutboxItemStatus.Confirmed, row.Status);
    }

    [Fact]
    public async Task FolderCourier_ignores_growing_file_until_stable_and_never_deletes_source()
    {
        var watchDir = Path.Combine(_tempRoot, "watch");
        var archiveDir = Path.Combine(_tempRoot, "archive");
        Directory.CreateDirectory(watchDir);

        var dbPath = Path.Combine(_tempRoot, "folder-outbox.db");
        var time = new FakeTimeProvider(new DateTimeOffset(2026, 11, 28, 12, 0, 0, TimeSpan.Zero));
        var outbox = new Outbox(dbPath, time);

        var settings = new FolderWatchSettings
        {
            EquipmentId = 7,
            WatchPath = watchDir,
            ArchivePath = archiveDir,
            StabilityDelayMs = 1500
        };
        var courier = new FolderCourier(settings, outbox, time, NullLogger<FolderCourier>.Instance);

        var sourceFile = Path.Combine(watchDir, "RUN-001.csv");
        await File.WriteAllTextAsync(sourceFile, "part1,");

        // Pass 1: first observation — must NOT queue.
        Assert.Equal(0, await courier.ScanOnceAsync());
        Assert.Empty(await outbox.GetAllAsync());

        // Advance past delay, but file grew -> stability window resets and must NOT queue.
        time.Advance(TimeSpan.FromMilliseconds(1600));
        await File.AppendAllTextAsync(sourceFile, "part2\n");
        Assert.Equal(0, await courier.ScanOnceAsync());
        Assert.Empty(await outbox.GetAllAsync());

        // Advance only 1000ms (< 1500ms) -> still NOT stable.
        time.Advance(TimeSpan.FromMilliseconds(1000));
        Assert.Equal(0, await courier.ScanOnceAsync());
        Assert.Empty(await outbox.GetAllAsync());

        // Advance remaining 600ms (total 1600ms unchanged) -> now queued & archived, source preserved!
        time.Advance(TimeSpan.FromMilliseconds(600));
        Assert.Equal(1, await courier.ScanOnceAsync());

        Assert.True(File.Exists(sourceFile), "FolderCourier must NEVER delete source files.");
        var item = Assert.Single(await outbox.GetAllAsync());
        Assert.Equal(OutboxItemKind.ExportFile, item.Kind);
        Assert.Equal(7, item.EquipmentId);
        Assert.NotNull(item.FilePath);
        Assert.True(File.Exists(item.FilePath));
        Assert.StartsWith(Path.GetFullPath(archiveDir), Path.GetFullPath(item.FilePath!));

        // Subsequent scan does not duplicate.
        Assert.Equal(0, await courier.ScanOnceAsync());
        Assert.Single(await outbox.GetAllAsync());
    }

    [Fact]
    public async Task RevokedKey_401_stops_sending_and_keeps_sqlite_outbox_intact()
    {
        var dbPath = Path.Combine(_tempRoot, "revoked-outbox.db");
        var time = new FakeTimeProvider(new DateTimeOffset(2026, 11, 28, 12, 0, 0, TimeSpan.Zero));
        var outbox = new Outbox(dbPath, time);
        await outbox.EnqueueFrameAsync(1, Encoding.ASCII.GetBytes("S S 1.0000 g"));
        await outbox.EnqueueFrameAsync(1, Encoding.ASCII.GetBytes("S S 2.0000 g"));

        var callCount = 0;
        var handler = new StubHttpServerHandler((_, _) =>
        {
            callCount++;
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.Unauthorized));
        });

        using var http = new HttpClient(handler) { BaseAddress = new Uri("https://lims.test/") };
        var client = new IngestClient(http, new InMemoryKeyStore("lims_agent_AGT-1_revoked"), time);
        var worker = new OutboxDispatchWorker(
            outbox,
            client,
            new AgentSettings { ServerBaseUrl = "https://lims.test/", DispatchIntervalSeconds = 5 },
            time,
            NullLogger<OutboxDispatchWorker>.Instance);

        var confirmed = await worker.DispatchOnceAsync();

        Assert.Equal(0, confirmed);
        Assert.True(client.IsKeyRevoked);
        Assert.Equal(1, callCount);

        // Subsequent dispatch attempts & heartbeats do NOT hit the network.
        Assert.Equal(0, await worker.DispatchOnceAsync());
        var hb = await client.SendHeartbeatAsync();
        Assert.Equal(IngestSendOutcome.KeyRevoked, hb.Outcome);
        Assert.Equal(1, callCount);

        // Both SQLite outbox items remain intact and Pending.
        var reopened = new Outbox(dbPath, time);
        var rows = await reopened.GetPendingOrSentAsync();
        Assert.Equal(2, rows.Count);
        Assert.All(rows, r => Assert.Equal(OutboxItemStatus.Pending, r.Status));
    }

    [Fact]
    public async Task Transient_503_leaves_pending_for_retry_and_400_marks_rejected()
    {
        var dbPath = Path.Combine(_tempRoot, "retry-reject-outbox.db");
        var outbox = new Outbox(dbPath);
        var id1 = (await outbox.EnqueueFrameAsync(1, Encoding.ASCII.GetBytes("S S 1.0 g")))!.Value;
        var id2 = (await outbox.EnqueueFrameAsync(1, Encoding.ASCII.GetBytes("BAD")))!.Value;

        var handler = new StubHttpServerHandler(async (req, ct) =>
        {
            var body = await req.Content!.ReadAsStringAsync(ct);
            if (body.Contains(Convert.ToBase64String(Encoding.ASCII.GetBytes("BAD")), StringComparison.Ordinal))
                return new HttpResponseMessage(HttpStatusCode.BadRequest) { Content = new StringContent("bad frame") };
            return new HttpResponseMessage(HttpStatusCode.ServiceUnavailable);
        });

        using var http = new HttpClient(handler) { BaseAddress = new Uri("https://lims.test/") };
        var client = new IngestClient(http, new InMemoryKeyStore("lims_agent_AGT-1_ok"));
        var worker = new OutboxDispatchWorker(
            outbox,
            client,
            new AgentSettings { ServerBaseUrl = "https://lims.test/", DispatchIntervalSeconds = 5 },
            TimeProvider.System,
            NullLogger<OutboxDispatchWorker>.Instance);

        await worker.DispatchOnceAsync();

        var all = await outbox.GetAllAsync();
        var item1 = all.Single(x => x.Id == id1);
        var item2 = all.Single(x => x.Id == id2);
        Assert.Equal(OutboxItemStatus.Pending, item1.Status);
        Assert.Equal(1, item1.AttemptCount);
        Assert.Equal(OutboxItemStatus.Rejected, item2.Status);
        Assert.Equal(1, item2.AttemptCount);
    }

    [Fact]
    public async Task HeartbeatWorker_sends_heartbeat_on_configured_interval_using_time_provider()
    {
        var t0 = new DateTimeOffset(2026, 11, 28, 12, 0, 0, TimeSpan.Zero);
        var time = new FakeTimeProvider(t0);
        var heartbeats = new List<DateTimeOffset>();
        var firstSeen = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var secondSeen = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);

        var handler = new StubHttpServerHandler((req, _) =>
        {
            Assert.Equal("/api/instrument-ingest/heartbeat", req.RequestUri!.AbsolutePath);
            heartbeats.Add(time.GetUtcNow());
            if (heartbeats.Count == 1) firstSeen.TrySetResult();
            if (heartbeats.Count == 2) secondSeen.TrySetResult();
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent("{\"success\":true}", Encoding.UTF8, "application/json")
            });
        });

        using var http = new HttpClient(handler) { BaseAddress = new Uri("https://lims.test/") };
        var client = new IngestClient(http, new InMemoryKeyStore("lims_agent_AGT-1_ok"), time);
        var worker = new HeartbeatWorker(
            client,
            new AgentSettings { ServerBaseUrl = "https://lims.test/", HeartbeatIntervalSeconds = 60 },
            time,
            NullLogger<HeartbeatWorker>.Instance);

        using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(5));
        await worker.StartAsync(cts.Token);

        await firstSeen.Task.WaitAsync(cts.Token);
        Assert.Single(heartbeats);

        // Advancing 59s does not trigger a second heartbeat yet.
        time.Advance(TimeSpan.FromSeconds(59));
        await Task.Delay(30, cts.Token);
        Assert.Single(heartbeats);

        // Advancing 1s more (total 60s) triggers the second heartbeat.
        time.Advance(TimeSpan.FromSeconds(1));
        await secondSeen.Task.WaitAsync(cts.Token);
        Assert.Equal(2, heartbeats.Count);
        Assert.Equal(t0, heartbeats[0]);
        Assert.Equal(t0.AddSeconds(60), heartbeats[1]);

        await worker.StopAsync(CancellationToken.None);
    }

    [Fact]
    public void AgentSettings_enforces_https_in_production_and_allows_explicit_loopback_testing()
    {
        var prodHttp = new AgentSettings { ServerBaseUrl = "http://lims.example.com" };
        Assert.Throws<InvalidOperationException>(() => prodHttp.ValidateAndGetServerUri());

        var loopbackWithoutFlag = new AgentSettings { ServerBaseUrl = "http://127.0.0.1:5000", AllowInsecureLoopbackForTesting = false };
        Assert.Throws<InvalidOperationException>(() => loopbackWithoutFlag.ValidateAndGetServerUri());

        var loopbackAllowed = new AgentSettings { ServerBaseUrl = "http://127.0.0.1:5000", AllowInsecureLoopbackForTesting = true };
        Assert.Equal(new Uri("http://127.0.0.1:5000"), loopbackAllowed.ValidateAndGetServerUri());

        var prodHttps = new AgentSettings { ServerBaseUrl = "https://lims.example.com" };
        Assert.Equal(new Uri("https://lims.example.com"), prodHttps.ValidateAndGetServerUri());
    }

    [Fact]
    public async Task DpapiKeyStore_round_trips_on_windows()
    {
        if (!OperatingSystem.IsWindows())
            return;

        var path = Path.Combine(_tempRoot, "dpapi", "agent.key");
        var store = new DpapiKeyStore(path);
        const string expected = "lims_agent_BAL-01_secretValueForTest123";

        await store.SaveKeyAsync(expected);
        var rawBytes = await File.ReadAllBytesAsync(path);
        Assert.DoesNotContain(expected, Encoding.UTF8.GetString(rawBytes), StringComparison.Ordinal);

        var loaded = await store.GetKeyAsync();
        Assert.Equal(expected, loaded);
    }
}
