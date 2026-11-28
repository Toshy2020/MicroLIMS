using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using MicroLIMS.Agent;

var builder = Host.CreateApplicationBuilder(args);
builder.Configuration.AddJsonFile("agentsettings.json", optional: true, reloadOnChange: false);
builder.Services.AddWindowsService(options => options.ServiceName = "MicroLIMS.Agent");

var settings = new AgentSettings();
builder.Configuration.GetSection(AgentSettings.SectionName).Bind(settings);
var serverUri = settings.ValidateAndGetServerUri();

builder.Services.AddSingleton(settings);
builder.Services.AddSingleton(TimeProvider.System);
builder.Services.AddSingleton<IAgentKeyStore>(_ => new DpapiKeyStore(settings.EncryptedKeyPath));
builder.Services.AddSingleton(sp => new Outbox(settings.OutboxDatabasePath, sp.GetRequiredService<TimeProvider>()));

builder.Services.AddHttpClient<IIngestClient, IngestClient>(client =>
{
    client.BaseAddress = serverUri;
    client.Timeout = TimeSpan.FromSeconds(30);
});

foreach (var instrument in settings.Instruments)
{
    if (string.Equals(instrument.Transport, "Serial", StringComparison.OrdinalIgnoreCase))
    {
        builder.Services.AddSingleton<IHostedService>(sp => new SerialFrameListener(
            instrument,
            sp.GetRequiredService<Outbox>(),
            sp.GetRequiredService<ILogger<SerialFrameListener>>()));
    }
    else if (string.Equals(instrument.Transport, "Tcp", StringComparison.OrdinalIgnoreCase))
    {
        builder.Services.AddSingleton<IHostedService>(sp => new TcpFrameListener(
            instrument,
            sp.GetRequiredService<Outbox>(),
            sp.GetRequiredService<ILogger<TcpFrameListener>>()));
    }
    else
    {
        throw new InvalidOperationException($"Unsupported instrument transport '{instrument.Transport}'.");
    }
}

foreach (var folder in settings.Folders)
{
    builder.Services.AddSingleton<IHostedService>(sp => new FolderCourier(
        folder,
        sp.GetRequiredService<Outbox>(),
        sp.GetRequiredService<TimeProvider>(),
        sp.GetRequiredService<ILogger<FolderCourier>>()));
}

builder.Services.AddHostedService<HeartbeatWorker>();
builder.Services.AddHostedService<OutboxDispatchWorker>();

var host = builder.Build();
host.Run();
