namespace AeroTuiInstaller {
using System;
using System.Diagnostics;
using System.IO;
using System.Net.Http;
using System.Threading;
using System.Threading.Tasks;

public static class Transport {
    static T Await<T>(Task<T> task, Stopwatch clock) {
        int remaining = (int)Math.Max(1, 300000 - clock.ElapsedMilliseconds);
        if (clock.ElapsedMilliseconds >= 300000 || !task.Wait(remaining)) throw new IOException("Release download exceeded its time limit");
        return task.GetAwaiter().GetResult();
    }
    public static void CheckUrl(string value) {
        Uri uri;
        if (!Uri.TryCreate(value, UriKind.Absolute, out uri) || uri.Scheme != "https" || uri.Port != 443 || uri.UserInfo != "" || uri.Fragment != "" ||
            (uri.Host != "github.com" && uri.Host != "release-assets.githubusercontent.com" && uri.Host != "objects.githubusercontent.com"))
            throw new InvalidDataException("Download redirect is outside the HTTPS GitHub release hosts");
    }
    public static void Download(string url, string destination, long maximum) {
        if (maximum < 1 || maximum > Artifacts.MaxArchive) throw new ArgumentOutOfRangeException("maximum");
        var clock = Stopwatch.StartNew();
        using (var cancellation = new CancellationTokenSource(TimeSpan.FromSeconds(300)))
        using (var handler = new HttpClientHandler { AllowAutoRedirect = false, UseCookies = false, SslProtocols = System.Security.Authentication.SslProtocols.Tls12 })
        using (var client = new HttpClient(handler)) {
            client.Timeout = TimeSpan.FromSeconds(300); client.DefaultRequestHeaders.UserAgent.ParseAdd("AeroTUI-Installer/1");
            for (int redirects = 0; redirects <= 5; redirects++) {
                CheckUrl(url);
                using (var request = new HttpRequestMessage(HttpMethod.Get, url))
                using (var response = Await(client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, cancellation.Token), clock)) {
                    int status = (int)response.StatusCode;
                    if (status >= 300 && status <= 399) {
                        if (redirects == 5 || response.Headers.Location == null) throw new IOException("Release download exceeded redirect limit");
                        url = new Uri(new Uri(url), response.Headers.Location).AbsoluteUri; continue;
                    }
                    if (status != 200) throw new IOException("Release download returned HTTP " + status);
                    if (response.Content.Headers.ContentLength.HasValue && response.Content.Headers.ContentLength.Value > maximum) throw new IOException("Release download exceeds its size limit");
                    using (var source = Await(response.Content.ReadAsStreamAsync(), clock))
                    using (var output = new FileStream(destination, FileMode.CreateNew, FileAccess.Write, FileShare.None)) {
                        byte[] buffer = new byte[65536]; long length = 0;
                        while (true) {
                            int read = Await(source.ReadAsync(buffer, 0, buffer.Length, cancellation.Token), clock);
                            if (read == 0) break; length += read;
                            if (length > maximum) throw new IOException("Release download exceeds its size limit");
                            output.Write(buffer, 0, read);
                        }
                        if (length == 0) throw new IOException("Empty release download"); output.Flush(true);
                    }
                    return;
                }
            }
        }
        throw new IOException("Release download failed");
    }
}
}
