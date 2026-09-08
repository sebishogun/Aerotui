// Embedded in the standalone PowerShell installer; compatible with C# 5 / .NET 4.5+.
namespace AeroTuiInstaller {
using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

public sealed class Artifact {
    public string Version, SourceCommit, ArchiveName, ArchiveUrl, ArchiveSha256, ExecutableSha256;
    public long Epoch, ArchiveSize, ExecutableSize;
}

// Reject ambiguous duplicate keys before interpreting any manifest claims.
internal sealed class Json {
    static readonly Regex Number = new Regex("\\G-?(?:0|[1-9][0-9]*)(?:\\.[0-9]+)?(?:[eE][+-]?[0-9]+)?");
    readonly string text;
    int position, nodes;
    Json(string value) { text = value; }
    void Space() { while (position < text.Length && " \r\n\t".IndexOf(text[position]) >= 0) position++; }
    Exception Error() { return new InvalidDataException("Invalid or ambiguous release JSON at character " + position); }
    char Take() { if (position >= text.Length) throw Error(); return text[position++]; }
    string String() {
        if (Take() != '"') throw Error();
        var result = new StringBuilder();
        while (true) {
            char c = Take();
            if (c == '"') return result.ToString();
            if (c < 32 || c > 126) throw Error();
            if (c == '\\') {
                c = Take();
                switch (c) {
                    case '"': case '\\': case '/': break;
                    case 'b': c = '\b'; break; case 'f': c = '\f'; break;
                    case 'n': c = '\n'; break; case 'r': c = '\r'; break; case 't': c = '\t'; break;
                    case 'u':
                        if (position + 4 > text.Length || !Regex.IsMatch(text.Substring(position, 4), "\\A[0-9A-Fa-f]{4}\\z")) throw Error();
                        c = (char)Convert.ToInt32(text.Substring(position, 4), 16); position += 4;
                        if (c > 127) throw Error();
                        break;
                    default: throw Error();
                }
            }
            result.Append(c);
        }
    }
    object Value(int depth) {
        if (depth > 16 || ++nodes > 4096) throw Error();
        Space(); if (position >= text.Length) throw Error();
        char c = text[position];
        if (c == '"') return String();
        if (c == '{') {
            position++; Space(); var result = new Dictionary<string, object>(StringComparer.Ordinal);
            if (position < text.Length && text[position] == '}') { position++; return result; }
            while (true) {
                Space(); string key = String(); Space(); if (Take() != ':' || result.ContainsKey(key)) throw Error();
                result.Add(key, Value(depth + 1)); Space(); c = Take();
                if (c == '}') return result; if (c != ',') throw Error();
            }
        }
        if (c == '[') {
            position++; Space(); var result = new List<object>();
            if (position < text.Length && text[position] == ']') { position++; return result; }
            while (true) {
                result.Add(Value(depth + 1)); Space(); c = Take();
                if (c == ']') return result; if (c != ',') throw Error();
            }
        }
        foreach (string literal in new [] { "true", "false", "null" }) {
            if (position + literal.Length <= text.Length && text.Substring(position, literal.Length) == literal) {
                position += literal.Length; return literal == "null" ? null : (object)(literal == "true");
            }
        }
        var match = Number.Match(text, position);
        double number;
        if (!match.Success || !Double.TryParse(match.Value, System.Globalization.NumberStyles.Float,
            System.Globalization.CultureInfo.InvariantCulture, out number) || Double.IsNaN(number) || Double.IsInfinity(number)) throw Error();
        position += match.Length; return number;
    }
    public static object Read(byte[] data) {
        if (data.Length == 0 || data.Length > 1048576) throw new InvalidDataException("Manifest exceeds size bounds");
        var parser = new Json(new UTF8Encoding(false, true).GetString(data));
        object result = parser.Value(0); parser.Space(); if (parser.position != parser.text.Length) throw parser.Error(); return result;
    }
}

public static class Artifacts {
    public const long MaxExecutable = 536870912, MaxArchive = 537919488;
    static void Require(bool condition, string reason) { if (!condition) throw new InvalidDataException(reason); }
    static Dictionary<string, object> Object(object value, string fields, string optional) {
        var result = value as Dictionary<string, object>; Require(result != null, "Expected manifest object");
        var names = new HashSet<string>(fields.Split(' '), StringComparer.Ordinal);
        foreach (string key in result.Keys) Require(names.Contains(key), "Unknown manifest field: " + key);
        foreach (string key in names) Require(result.ContainsKey(key) || key == optional, "Missing manifest field: " + key);
        if (optional != "" && !result.ContainsKey(optional)) result[optional] = null;
        return result;
    }
    static string Text(object value, string pattern) {
        var result = value as string; Require(result != null && Regex.IsMatch(result, "\\A(?:" + pattern + ")\\z"), "Invalid manifest string"); return result;
    }
    static long Integer(object value, long min, long max) {
        Require(value is double, "Expected JSON number"); double number = (double)value;
        Require(number >= min && number <= max && Math.Truncate(number) == number, "Manifest number outside bounds"); return (long)number;
    }
    const string VersionPattern = "(?:0|[1-9][0-9]*)\\.(?:0|[1-9][0-9]*)\\.(?:0|[1-9][0-9]*)";
    const string DigestPattern = "[a-f0-9]{64}";
    public static string CheckVersion(string value) { return Text(value, VersionPattern); }
    public static string ReleaseUrl(string version, string name) { return "https://github.com/sebishogun/Aerotui/releases/download/v" + CheckVersion(version) + "/" + name; }
    static Dictionary<string, object> Asset(object value, string version, string name) {
        if (value == null) return null;
        var result = Object(value, "name size sha256 url", "");
        Require(Text(result["name"], "[a-zA-Z0-9][a-zA-Z0-9._-]{0,149}") == name, "Asset name mismatch");
        Require(Text(result["url"], "[!-~]+") == ReleaseUrl(version, name), "Asset URL must select the exact immutable release");
        Integer(result["size"], 1, MaxArchive); Text(result["sha256"], DigestPattern); return result;
    }
    public static Artifact ReadManifest(byte[] data, string requested, bool requireRelease) {
        CheckVersion(requested);
        var root = Object(Json.Read(data), "schemaVersion kind version sourceCommit sourceDateEpoch artifacts", "");
        Integer(root["schemaVersion"], 1, 1);
        string kind = Text(root["kind"], "candidate|release"), version = Text(root["version"], VersionPattern), commit = Text(root["sourceCommit"], "[a-f0-9]{40}");
        Require(version == requested && (!requireRelease || kind == "release"), "Requested version or full-release kind mismatch");
        long epoch = Integer(root["sourceDateEpoch"], 315532800, 4354819198);
        var rows = root["artifacts"] as List<object>; Require(rows != null && rows.Count >= 1 && rows.Count <= 5, "Invalid artifact count");
        var seen = new HashSet<string>(StringComparer.Ordinal); Artifact selected = null;
        foreach (object raw in rows) {
            var row = Object(raw, "target version sourceCommit platform architecture archive executable nativeVerification sbom buildInputs provenance signature notarization", "buildInputs");
            string target = Text(row["target"], "bun-(?:linux-(?:x64|arm64)|windows-x64|darwin-(?:x64|arm64))");
            Require(seen.Add(target), "Duplicate artifact target");
            string platform = target.Contains("windows") ? "win32" : target.Contains("darwin") ? "darwin" : "linux";
            string architecture = target.EndsWith("arm64", StringComparison.Ordinal) ? "arm64" : "x64";
            string executable = platform == "win32" ? "aerotui.exe" : "aerotui", extension = platform == "win32" ? ".zip" : ".tar.gz";
            Require(Text(row["version"], VersionPattern) == version && Text(row["sourceCommit"], "[a-f0-9]{40}") == commit, "Artifact version/source mismatch");
            Require(Text(row["platform"], "linux|win32|darwin") == platform && Text(row["architecture"], "x64|arm64") == architecture, "Artifact target mismatch");
            string stem = "aerotui-" + version + "-" + target.Substring(4);
            var archive = Asset(row["archive"], version, stem + extension); Require(archive != null, "Missing archive");
            var exe = Object(row["executable"], "name size sha256", "");
            Require(Text(exe["name"], "aerotui(?:\\.exe)?") == executable, "Executable name mismatch");
            long size = Integer(exe["size"], 1, MaxExecutable); string hash = Text(exe["sha256"], DigestPattern);
            var sbom = Asset(row["sbom"], version, stem + ".spdx.json");
            var inputs = Asset(row["buildInputs"], version, stem + ".build-inputs.json");
            var provenance = Asset(row["provenance"], version, stem + ".provenance.json");
            Require((sbom == null) == (inputs == null) && (sbom == null || provenance != null), "SPDX input/provenance binding is incomplete");
            var signature = row["signature"] as Dictionary<string, object>; Require(signature != null && signature.ContainsKey("status"), "Missing signature status");
            string status = Text(signature["status"], "missing|unverified");
            Object(signature, status == "missing" ? "status" : "status asset", "");
            if (status == "unverified") Require(Asset(signature["asset"], version, stem + extension + ".sig") != null, "Missing signature asset");
            string notarization = Text(row["notarization"], "not-applicable|missing|unverified");
            Require((platform == "darwin") != (notarization == "not-applicable"), "Notarization target mismatch");
            if (row["nativeVerification"] != null) {
                var native = Object(row["nativeVerification"], "platform architecture executableSha256 versionOutput", "");
                Require(Text(native["platform"], "linux|win32|darwin") == platform && Text(native["architecture"], "x64|arm64") == architecture &&
                    Text(native["executableSha256"], DigestPattern) == hash && Text(native["versionOutput"], "[ -~]{0,128}") == "AeroTUI v" + version, "Native verification binding mismatch");
            }
            Require(kind != "release" || (row["nativeVerification"] != null && sbom != null && provenance != null), "Full release needs native, SPDX and provenance evidence");
            if (platform == "win32") selected = new Artifact { Version = version, SourceCommit = commit, Epoch = epoch,
                ArchiveName = (string)archive["name"], ArchiveUrl = (string)archive["url"], ArchiveSha256 = (string)archive["sha256"],
                ArchiveSize = (long)(double)archive["size"], ExecutableSha256 = hash, ExecutableSize = size };
        }
        Require(kind != "release" || seen.Count == 5, "Full release needs all five targets");
        Require(selected != null, "No Windows x64 artifact in manifest"); return selected;
    }
    public static string HashFile(string path) { using (var input = File.OpenRead(path)) using (var hash = SHA256.Create()) return Hex(hash.ComputeHash(input)); }
    static string Hex(byte[] bytes) { return BitConverter.ToString(bytes).Replace("-", "").ToLowerInvariant(); }
    static byte[] Bytes(Stream input, int count) {
        var result = new byte[count]; int offset = 0;
        while (offset < count) { int read = input.Read(result, offset, count - offset); if (read == 0) throw new InvalidDataException("Truncated ZIP"); offset += read; }
        return result;
    }
    static bool Equal(byte[] left, byte[] right) {
        if (left.Length != right.Length) return false;
        for (int i = 0; i < left.Length; i++) if (left[i] != right[i]) return false; return true;
    }
    static void Put(byte[] data, int offset, uint value, int count) { for (int i = 0; i < count; i++) data[offset + i] = (byte)(value >> (i * 8)); }
    static uint U32(byte[] data, int offset) { return BitConverter.ToUInt32(data, offset); }
    static readonly uint[] CrcTable = MakeCrcTable();
    static uint[] MakeCrcTable() {
        var table = new uint[256];
        for (uint i = 0; i < 256; i++) { uint value = i; for (int bit = 0; bit < 8; bit++) value = (value & 1) != 0 ? 0xedb88320 ^ (value >> 1) : value >> 1; table[i] = value; }
        return table;
    }
    // A fixed output path is supplied by the installer. No ZIP member name becomes a disk path.
    public static void VerifyArchive(string path, Artifact artifact, string output) {
        Require(new FileInfo(path).Length == artifact.ArchiveSize && HashFile(path) == artifact.ArchiveSha256, "Archive SHA-256 or size mismatch");
        using (var input = File.OpenRead(path)) {
            byte[] local = Bytes(input, 41), expected = new byte[41], name = Encoding.ASCII.GetBytes("aerotui.exe");
            uint compressed = U32(local, 18), crc = U32(local, 14);
            var date = new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc).AddSeconds(artifact.Epoch);
            uint time = (uint)((date.Hour << 11) | (date.Minute << 5) | (date.Second / 2));
            uint day = (uint)(((date.Year - 1980) << 9) | (date.Month << 5) | date.Day);
            Put(expected, 0, 0x04034b50, 4); Put(expected, 4, 20, 2); Put(expected, 8, 8, 2);
            Put(expected, 10, time, 2); Put(expected, 12, day, 2); Put(expected, 14, crc, 4);
            Put(expected, 18, compressed, 4); Put(expected, 22, (uint)artifact.ExecutableSize, 4); Put(expected, 26, 11, 2); name.CopyTo(expected, 30);
            Require(Equal(local, expected) && input.Length == 41L + compressed + 57 + 22, "Noncanonical ZIP local header or length");
            input.Position = 41L + compressed;
            byte[] central = new byte[57]; Put(central, 0, 0x02014b50, 4); Put(central, 4, 0x0314, 2);
            Buffer.BlockCopy(expected, 4, central, 6, 26); Put(central, 38, 0x81ed0000, 4); name.CopyTo(central, 46);
            Require(Equal(Bytes(input, 57), central), "Unsafe ZIP member or central metadata");
            byte[] end = new byte[22]; Put(end, 0, 0x06054b50, 4); Put(end, 8, 1, 2); Put(end, 10, 1, 2);
            Put(end, 12, 57, 4); Put(end, 16, 41 + compressed, 4);
            Require(Equal(Bytes(input, 22), end), "ZIP has extra members or trailer metadata");
            input.Position = 41;
            DeflateBoundary.Check(input, compressed, artifact.ExecutableSize);
            input.Position = 41;
            using (var bounded = new SliceStream(input, compressed))
            using (var inflate = new DeflateStream(bounded, CompressionMode.Decompress, true))
            using (var hash = SHA256.Create())
            using (var dest = String.IsNullOrEmpty(output) ? null : new FileStream(output, FileMode.CreateNew, FileAccess.Write, FileShare.None)) {
                var buffer = new byte[65536]; var dos = new byte[64]; var pe = new byte[26];
                long total = 0, peOffset = -1; uint actualCrc = 0xffffffff;
                while (true) {
                    int read = inflate.Read(buffer, 0, buffer.Length); if (read == 0) break;
                    Require(total + read <= artifact.ExecutableSize, "ZIP decompressed size exceeds limit");
                    if (total < 64) Buffer.BlockCopy(buffer, 0, dos, (int)total, (int)Math.Min(read, 64 - total));
                    if (total + read >= 64 && peOffset < 0) {
                        peOffset = U32(dos, 60);
                        Require(dos[0] == 'M' && dos[1] == 'Z' && peOffset >= 64 && peOffset <= artifact.ExecutableSize - 26, "Invalid Windows executable DOS header");
                    }
                    if (peOffset >= 0) {
                        long from = Math.Max(total, peOffset), to = Math.Min(total + read, peOffset + 26);
                        if (to > from) Buffer.BlockCopy(buffer, (int)(from - total), pe, (int)(from - peOffset), (int)(to - from));
                    }
                    hash.TransformBlock(buffer, 0, read, buffer, 0);
                    for (int i = 0; i < read; i++) actualCrc = CrcTable[(actualCrc ^ buffer[i]) & 255] ^ (actualCrc >> 8);
                    if (dest != null) dest.Write(buffer, 0, read); total += read;
                }
                hash.TransformFinalBlock(new byte[0], 0, 0);
                Require(total == artifact.ExecutableSize && (actualCrc ^ 0xffffffff) == crc && Hex(hash.Hash) == artifact.ExecutableSha256, "Executable size, CRC or SHA-256 mismatch");
                Require(peOffset >= 0 && U32(pe, 0) == 0x00004550 && BitConverter.ToUInt16(pe, 4) == 0x8664 && BitConverter.ToUInt16(pe, 24) == 0x20b &&
                    (BitConverter.ToUInt16(pe, 22) & 0x2002) == 2, "PE file is not a Windows x64 executable");
                if (dest != null) dest.Flush(true);
            }
        }
    }
    internal sealed class SliceStream : Stream {
        readonly Stream stream; long remaining;
        public SliceStream(Stream value, long size) { stream = value; remaining = size; }
        public override int Read(byte[] buffer, int offset, int count) { int read = stream.Read(buffer, offset, (int)Math.Min(count, remaining)); remaining -= read; return read; }
        public override bool CanRead { get { return true; } } public override bool CanSeek { get { return false; } } public override bool CanWrite { get { return false; } }
        public override long Length { get { throw new NotSupportedException(); } } public override long Position { get { throw new NotSupportedException(); } set { throw new NotSupportedException(); } }
        public override void Flush() { } public override long Seek(long offset, SeekOrigin origin) { throw new NotSupportedException(); }
        public override void SetLength(long value) { throw new NotSupportedException(); } public override void Write(byte[] buffer, int offset, int count) { throw new NotSupportedException(); }
    }
}
}
