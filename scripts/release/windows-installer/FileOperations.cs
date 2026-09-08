namespace AeroTuiInstaller {
using System;
using System.IO;
public static class FileOperations {
    public static byte[] ReadBounded(string source, int maximum) {
        using (var input = File.OpenRead(source)) {
            if (input.Length < 1 || input.Length > maximum) throw new InvalidDataException("Input file exceeds size bounds");
            var bytes = new byte[(int)input.Length]; int offset = 0;
            while (offset < bytes.Length) { int read = input.Read(bytes, offset, bytes.Length - offset); if (read == 0) throw new InvalidDataException("Input file was truncated"); offset += read; }
            if (input.ReadByte() != -1) throw new InvalidDataException("Input file grew while reading"); return bytes;
        }
    }
    public static void CopyBounded(string source, string destination, long maximum) {
        using (var input = File.OpenRead(source)) {
            if (input.Length < 1 || input.Length > maximum) throw new InvalidDataException("Input file exceeds size bounds");
            using (var output = new FileStream(destination, FileMode.CreateNew, FileAccess.Write, FileShare.None)) {
                var bytes = new byte[65536]; long length = 0; int read;
                while ((read = input.Read(bytes, 0, bytes.Length)) != 0) {
                    length += read; if (length > maximum) throw new InvalidDataException("Input file grew beyond its size limit"); output.Write(bytes, 0, read);
                }
                output.Flush(true);
            }
        }
    }
    public static void Replace(string source, string destination, string previous, bool keepPrevious) {
        // PowerShell coerces $null to an empty string for ordinary string args.
        // Construct the null backup path here so repair preserves the old backup.
        File.Replace(source, destination, keepPrevious ? previous : null);
    }
}
}
