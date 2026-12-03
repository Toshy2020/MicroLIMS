using System.Net.Sockets;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace MicroLIMS.Agent;

/// <summary>
/// Connects to a TCP instrument endpoint, splits incoming byte streams on LF/CRLF, and enqueues raw frames into <see cref="Outbox"/>.
/// </summary>
public sealed class TcpFrameListener : BackgroundService
{
    private readonly InstrumentEndpointSettings _instrument;
    private readonly Outbox _outbox;
    private readonly Func<string, int, CancellationToken, Task<Stream>> _streamFactory;
    private readonly ILogger<TcpFrameListener> _logger;

    public TcpFrameListener(
        InstrumentEndpointSettings instrument,
        Outbox outbox,
        ILogger<TcpFrameListener> logger,
        Func<string, int, CancellationToken, Task<Stream>>? streamFactory = null)
    {
        _instrument = instrument;
        _outbox = outbox;
        _logger = logger;
        _streamFactory = streamFactory ?? ConnectTcpStreamAsync;
    }

    public async Task<int> ReadStreamAsync(Stream stream, CancellationToken ct)
    {
        var splitter = new FrameLineSplitter();
        var buffer = new byte[4096];
        var queued = 0;

        while (!ct.IsCancellationRequested)
        {
            var read = await stream.ReadAsync(buffer, ct);
            if (read == 0)
                break;

            foreach (var frame in splitter.Append(buffer.AsSpan(0, read)))
            {
                await _outbox.EnqueueFrameAsync(_instrument.EquipmentId, frame, ct);
                queued++;
            }
        }

        return queued;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var host = _instrument.Host ?? throw new InvalidOperationException($"TCP Host is required for equipment {_instrument.EquipmentId}.");
        var port = _instrument.TcpPort ?? throw new InvalidOperationException($"TCP port is required for equipment {_instrument.EquipmentId}.");

        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                await using var stream = await _streamFactory(host, port, stoppingToken);
                _logger.LogInformation(
                    "TCP listener connected to {Host}:{Port} for equipment {EquipmentId}.",
                    host,
                    port,
                    _instrument.EquipmentId);

                await ReadStreamAsync(stream, stoppingToken);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
            catch (Exception ex)
            {
                _logger.LogWarning(
                    ex,
                    "TCP listener error for {Host}:{Port} (equipment {EquipmentId}); retrying in 5 s.",
                    host,
                    port,
                    _instrument.EquipmentId);
                try { await Task.Delay(TimeSpan.FromSeconds(5), stoppingToken); }
                catch (OperationCanceledException) { break; }
            }
        }
    }

    private static async Task<Stream> ConnectTcpStreamAsync(string host, int port, CancellationToken ct)
    {
        var client = new TcpClient();
        try
        {
            await client.ConnectAsync(host, port, ct);
            return new OwnedTcpStream(client);
        }
        catch
        {
            client.Dispose();
            throw;
        }
    }

    private sealed class OwnedTcpStream(TcpClient client) : Stream
    {
        private readonly NetworkStream _inner = client.GetStream();

        public override bool CanRead => _inner.CanRead;
        public override bool CanSeek => _inner.CanSeek;
        public override bool CanWrite => _inner.CanWrite;
        public override long Length => _inner.Length;
        public override long Position { get => _inner.Position; set => _inner.Position = value; }
        public override void Flush() => _inner.Flush();
        public override int Read(byte[] buffer, int offset, int count) => _inner.Read(buffer, offset, count);
        public override ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken cancellationToken = default) =>
            _inner.ReadAsync(buffer, cancellationToken);
        public override long Seek(long offset, SeekOrigin origin) => _inner.Seek(offset, origin);
        public override void SetLength(long value) => _inner.SetLength(value);
        public override void Write(byte[] buffer, int offset, int count) => _inner.Write(buffer, offset, count);

        public override async ValueTask DisposeAsync()
        {
            await _inner.DisposeAsync();
            client.Dispose();
            await base.DisposeAsync();
        }
    }
}
