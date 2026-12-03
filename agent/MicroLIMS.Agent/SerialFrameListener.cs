using System.IO.Ports;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace MicroLIMS.Agent;

public interface ISerialPortAdapter : IDisposable
{
    bool IsOpen { get; }
    int BytesToRead { get; }
    event EventHandler? DataReceived;
    void Open();
    void Close();
    int Read(byte[] buffer, int offset, int count);
}

public sealed class SystemSerialPortAdapter : ISerialPortAdapter
{
    private readonly SerialPort _port;

    public SystemSerialPortAdapter(string portName, int baudRate, int dataBits, Parity parity, StopBits stopBits)
    {
        _port = new SerialPort(portName, baudRate, parity, dataBits, stopBits);
        _port.DataReceived += OnDataReceived;
    }

    public bool IsOpen => _port.IsOpen;
    public int BytesToRead => _port.BytesToRead;
    public event EventHandler? DataReceived;

    public void Open() => _port.Open();
    public void Close() => _port.Close();
    public int Read(byte[] buffer, int offset, int count) => _port.Read(buffer, offset, count);

    private void OnDataReceived(object sender, SerialDataReceivedEventArgs e) =>
        DataReceived?.Invoke(this, EventArgs.Empty);

    public void Dispose()
    {
        _port.DataReceived -= OnDataReceived;
        _port.Dispose();
    }
}

/// <summary>
/// Reads raw lines from a configured serial port and enqueues each complete frame into <see cref="Outbox"/>.
/// </summary>
public sealed class SerialFrameListener : BackgroundService
{
    private readonly InstrumentEndpointSettings _instrument;
    private readonly Outbox _outbox;
    private readonly Func<InstrumentEndpointSettings, ISerialPortAdapter> _portFactory;
    private readonly ILogger<SerialFrameListener> _logger;
    private readonly FrameLineSplitter _splitter = new();
    private readonly SemaphoreSlim _signal = new(0);

    public SerialFrameListener(
        InstrumentEndpointSettings instrument,
        Outbox outbox,
        ILogger<SerialFrameListener> logger,
        Func<InstrumentEndpointSettings, ISerialPortAdapter>? portFactory = null)
    {
        _instrument = instrument;
        _outbox = outbox;
        _logger = logger;
        _portFactory = portFactory ?? (cfg => new SystemSerialPortAdapter(
            cfg.PortName ?? throw new InvalidOperationException($"Serial PortName is required for equipment {cfg.EquipmentId}."),
            cfg.BaudRate,
            cfg.DataBits,
            cfg.Parity,
            cfg.StopBits));
    }

    public async Task<int> DrainAvailableAsync(ISerialPortAdapter port, CancellationToken ct)
    {
        var queued = 0;
        while (port.BytesToRead > 0)
        {
            var toRead = Math.Min(port.BytesToRead, 4096);
            var buffer = new byte[toRead];
            var read = port.Read(buffer, 0, toRead);
            if (read <= 0)
                break;

            foreach (var frame in _splitter.Append(buffer.AsSpan(0, read)))
            {
                await _outbox.EnqueueFrameAsync(_instrument.EquipmentId, frame, ct);
                queued++;
            }
        }

        return queued;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                using var port = _portFactory(_instrument);
                void Handler(object? _, EventArgs __) => _signal.Release();
                port.DataReceived += Handler;
                try
                {
                    port.Open();
                    _logger.LogInformation(
                        "Serial listener opened {PortName} for equipment {EquipmentId}.",
                        _instrument.PortName,
                        _instrument.EquipmentId);

                    await DrainAvailableAsync(port, stoppingToken);

                    while (!stoppingToken.IsCancellationRequested && port.IsOpen)
                    {
                        await _signal.WaitAsync(TimeSpan.FromSeconds(1), stoppingToken);
                        await DrainAvailableAsync(port, stoppingToken);
                    }
                }
                finally
                {
                    port.DataReceived -= Handler;
                    if (port.IsOpen)
                        port.Close();
                }
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
            catch (Exception ex)
            {
                _logger.LogWarning(
                    ex,
                    "Serial listener error on {PortName} for equipment {EquipmentId}; retrying in 5 s.",
                    _instrument.PortName,
                    _instrument.EquipmentId);
                try { await Task.Delay(TimeSpan.FromSeconds(5), stoppingToken); }
                catch (OperationCanceledException) { break; }
            }
        }
    }
}
