namespace AeroTuiInstaller {
using System;
using System.Collections;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.Win32.SafeHandles;

// Start suspended, assign a kill-on-close job, then resume: descendants cannot
// race job assignment. The inherited handle list contains only stdin/out/err.
public static class NativeProbe {
    [StructLayout(LayoutKind.Sequential)] struct SecurityAttributes { public int Length; public IntPtr Descriptor; public int Inherit; }
    [StructLayout(LayoutKind.Sequential)] struct StartupInfo {
        public int Size; public IntPtr Reserved, Desktop, Title;
        public uint X,Y,XSize,YSize,XChars,YChars,Fill,Flags; public ushort Show,ReservedSize;
        public IntPtr ReservedBytes,Input,Output,Error;
    }
    [StructLayout(LayoutKind.Sequential)] struct StartupInfoEx { public StartupInfo Startup; public IntPtr Attributes; }
    [StructLayout(LayoutKind.Sequential)] struct ProcessInfo { public IntPtr Process,Thread; public uint Pid,Tid; }
    [StructLayout(LayoutKind.Sequential)] struct BasicLimit {
        public long ProcessTime,JobTime; public uint Flags; public UIntPtr MinimumWorkingSet,MaximumWorkingSet;
        public uint ActiveProcessLimit; public UIntPtr Affinity; public uint PriorityClass,SchedulingClass;
    }
    [StructLayout(LayoutKind.Sequential)] struct IoCounters { public ulong ReadOps,WriteOps,OtherOps,ReadBytes,WriteBytes,OtherBytes; }
    [StructLayout(LayoutKind.Sequential)] struct ExtendedLimit {
        public BasicLimit Basic; public IoCounters Io; public UIntPtr ProcessMemory,JobMemory,PeakProcessMemory,PeakJobMemory;
    }
    [StructLayout(LayoutKind.Sequential)] struct Accounting {
        public long UserTime,KernelTime,PeriodUserTime,PeriodKernelTime;
        public uint Faults,TotalProcesses,ActiveProcesses,TerminatedProcesses;
    }
    [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)] static extern IntPtr CreateJobObjectW(IntPtr attributes, string name);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool SetInformationJobObject(IntPtr job, int kind, ref ExtendedLimit limits, uint length);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool QueryInformationJobObject(IntPtr job, int kind, out Accounting info, uint length, IntPtr returned);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool TerminateJobObject(IntPtr job, uint code);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool TerminateProcess(IntPtr process, uint code);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool CreatePipe(out IntPtr read, out IntPtr write, ref SecurityAttributes attributes, uint size);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool SetHandleInformation(IntPtr handle, uint mask, uint flags);
    [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)] static extern IntPtr CreateFileW(string path, uint access, uint sharing, ref SecurityAttributes attributes, uint disposition, uint flags, IntPtr template);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool InitializeProcThreadAttributeList(IntPtr list, int count, uint flags, ref IntPtr size);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool UpdateProcThreadAttribute(IntPtr list, uint flags, IntPtr attribute, IntPtr value, IntPtr size, IntPtr previous, IntPtr returned);
    [DllImport("kernel32.dll")] static extern void DeleteProcThreadAttributeList(IntPtr list);
    [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)] static extern bool CreateProcessW(string app, StringBuilder args, IntPtr processAttributes, IntPtr threadAttributes, bool inherit, uint flags, IntPtr environment, string directory, ref StartupInfoEx startup, out ProcessInfo process);
    [DllImport("kernel32.dll", SetLastError=true)] static extern uint ResumeThread(IntPtr thread);
    [DllImport("kernel32.dll", SetLastError=true)] static extern uint WaitForSingleObject(IntPtr handle, uint timeout);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool GetExitCodeProcess(IntPtr process, out uint code);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool CloseHandle(IntPtr handle);
    static void Check(bool valid) { if (!valid) throw new Win32Exception(Marshal.GetLastWin32Error()); }
    static void Close(ref IntPtr handle) { if (handle != IntPtr.Zero && handle != new IntPtr(-1)) CloseHandle(handle); handle = IntPtr.Zero; }
    sealed class Capture {
        public int Overflow; public string Text;
        public void Read(IntPtr handle) {
            using (var safe = new SafeFileHandle(handle, false))
            using (var input = new FileStream(safe, FileAccess.Read))
            using (var output = new MemoryStream()) {
                var buffer = new byte[1024]; int read;
                while ((read = input.Read(buffer, 0, buffer.Length)) != 0) {
                    int retained = (int)Math.Min(read, Math.Max(0, 4096 - output.Length));
                    if (retained < read) Interlocked.Exchange(ref Overflow, 1);
                    output.Write(buffer, 0, retained);
                }
                Text = new UTF8Encoding(false, true).GetString(output.ToArray());
            }
        }
    }
    static IntPtr EnvironmentBlock(string storage) {
        var values = new SortedDictionary<string,string>(StringComparer.OrdinalIgnoreCase);
        foreach (DictionaryEntry row in Environment.GetEnvironmentVariables()) values[(string)row.Key] = (string)row.Value;
        foreach (string name in new [] { "AEROTUI_HOME", "XDG_CONFIG_HOME", "XDG_CACHE_HOME", "XDG_STATE_HOME", "XDG_DATA_HOME", "TMPDIR", "TEMP", "TMP" }) values[name] = storage;
        var result = new StringBuilder(); foreach (var row in values) result.Append(row.Key).Append('=').Append(row.Value).Append('\0'); result.Append('\0');
        return Marshal.StringToHGlobalUni(result.ToString());
    }
    static void Settle(IntPtr job) {
        Check(TerminateJobObject(job, 125)); var timer = Stopwatch.StartNew();
        do {
            Accounting accounting; Check(QueryInformationJobObject(job, 1, out accounting, (uint)Marshal.SizeOf(typeof(Accounting)), IntPtr.Zero));
            if (accounting.ActiveProcesses == 0) return; Thread.Sleep(20);
        } while (timer.ElapsedMilliseconds < 3000);
        throw new IOException("Installer-owned native process job did not settle");
    }
    public static void Verify(string executable, string version, string storage) {
        if (Environment.OSVersion.Platform != PlatformID.Win32NT) throw new PlatformNotSupportedException("Native Windows probe requires Windows");
        Artifacts.CheckVersion(version);
        if (!Path.IsPathRooted(executable) || executable.IndexOf('"') >= 0) throw new ArgumentException("Expected an absolute executable path");
        IntPtr job = IntPtr.Zero, outputRead = IntPtr.Zero, outputWrite = IntPtr.Zero, errorRead = IntPtr.Zero, errorWrite = IntPtr.Zero, input = IntPtr.Zero;
        IntPtr attributes = IntPtr.Zero, handles = IntPtr.Zero, environment = IntPtr.Zero;
        bool initialized = false, assigned = false, settled = false; var process = new ProcessInfo(); Task stdoutTask = null, stderrTask = null;
        var stdout = new Capture(); var stderr = new Capture();
        try {
            job = CreateJobObjectW(IntPtr.Zero, null); Check(job != IntPtr.Zero);
            var limits = new ExtendedLimit(); limits.Basic.Flags = 0x2000;
            Check(SetInformationJobObject(job, 9, ref limits, (uint)Marshal.SizeOf(typeof(ExtendedLimit))));
            var security = new SecurityAttributes { Length = Marshal.SizeOf(typeof(SecurityAttributes)), Inherit = 1 };
            Check(CreatePipe(out outputRead, out outputWrite, ref security, 0)); Check(SetHandleInformation(outputRead, 1, 0));
            Check(CreatePipe(out errorRead, out errorWrite, ref security, 0)); Check(SetHandleInformation(errorRead, 1, 0));
            input = CreateFileW("NUL", 0x80000000, 3, ref security, 3, 0, IntPtr.Zero); Check(input != new IntPtr(-1));
            IntPtr size = IntPtr.Zero; InitializeProcThreadAttributeList(IntPtr.Zero, 1, 0, ref size);
            attributes = Marshal.AllocHGlobal(size); Check(InitializeProcThreadAttributeList(attributes, 1, 0, ref size)); initialized = true;
            handles = Marshal.AllocHGlobal(IntPtr.Size * 3);
            Marshal.WriteIntPtr(handles, 0, input); Marshal.WriteIntPtr(handles, IntPtr.Size, outputWrite); Marshal.WriteIntPtr(handles, IntPtr.Size * 2, errorWrite);
            Check(UpdateProcThreadAttribute(attributes, 0, new IntPtr(0x20002), handles, new IntPtr(IntPtr.Size * 3), IntPtr.Zero, IntPtr.Zero));
            var startup = new StartupInfoEx(); startup.Startup.Size = Marshal.SizeOf(typeof(StartupInfoEx)); startup.Startup.Flags = 0x100;
            startup.Startup.Input = input; startup.Startup.Output = outputWrite; startup.Startup.Error = errorWrite; startup.Attributes = attributes;
            environment = EnvironmentBlock(storage);
            Check(CreateProcessW(executable, new StringBuilder("\"" + executable + "\" --version"), IntPtr.Zero, IntPtr.Zero, true,
                0x08080404, environment, storage, ref startup, out process));
            Check(AssignProcessToJobObject(job, process.Process)); assigned = true;
            Close(ref outputWrite); Close(ref errorWrite); Close(ref input);
            stdoutTask = Task.Factory.StartNew(delegate { stdout.Read(outputRead); });
            stderrTask = Task.Factory.StartNew(delegate { stderr.Read(errorRead); });
            Check(ResumeThread(process.Thread) != UInt32.MaxValue); var timer = Stopwatch.StartNew();
            uint wait;
            while ((wait = WaitForSingleObject(process.Process, 50)) == 258) {
                if (timer.ElapsedMilliseconds >= 15000 || stdout.Overflow != 0 || stderr.Overflow != 0 || stdoutTask.IsFaulted || stderrTask.IsFaulted)
                    throw new IOException("Native version probe exceeded its time or output limit");
            }
            Check(wait == 0); uint exit; Check(GetExitCodeProcess(process.Process, out exit));
            Settle(job); settled = true;
            if (!Task.WaitAll(new [] { stdoutTask, stderrTask }, 3000)) throw new IOException("Native output readers did not settle");
            if (exit != 0 || stdout.Overflow != 0 || stderr.Overflow != 0 ||
                (stdout.Text != "AeroTUI v" + version + "\n" && stdout.Text != "AeroTUI v" + version + "\r\n"))
                throw new IOException("Native executable version verification failed");
        } finally {
            try {
                if (process.Process != IntPtr.Zero && !assigned) { Check(TerminateProcess(process.Process, 125)); Check(WaitForSingleObject(process.Process, 3000) == 0); }
                if (assigned && !settled) Settle(job);
            } finally {
                Close(ref job); Close(ref process.Thread); Close(ref process.Process); Close(ref outputWrite); Close(ref errorWrite); Close(ref input);
                // Closing the job kills descendants even if an exceptional cleanup path fails.
                if (stdoutTask != null && stderrTask != null) {
                    try { Task.WaitAll(new [] { stdoutTask, stderrTask }, 3000); } catch (AggregateException) { }
                }
                Close(ref outputRead); Close(ref errorRead);
                if (initialized) DeleteProcThreadAttributeList(attributes);
                if (attributes != IntPtr.Zero) Marshal.FreeHGlobal(attributes);
                if (handles != IntPtr.Zero) Marshal.FreeHGlobal(handles);
                if (environment != IntPtr.Zero) Marshal.FreeHGlobal(environment);
            }
        }
    }
}
}
