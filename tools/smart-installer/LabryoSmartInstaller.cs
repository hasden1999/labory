using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Net;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;

[assembly: AssemblyTitle("Labryo LIMS Smart Installer")]
[assembly: AssemblyDescription("Labryo LIMS Smart Bootstrapper - Online GitHub Releases & Offline USB Auto-Detection (Windows 7-11, 32/64-bit)")]
[assembly: AssemblyCompany("Labryo Clinical LIMS")]
[assembly: AssemblyProduct("Labryo LIMS Smart Installer")]
[assembly: AssemblyCopyright("Copyright (c) Labryo Clinical LIMS")]
[assembly: AssemblyVersion("1.0.0.0")]
[assembly: AssemblyFileVersion("1.0.0.0")]

namespace Labryo.SmartInstaller
{
    internal static class Constants
    {
        public const string DefaultManifestUrl = "https://github.com/hasden1999/lab-releases/releases/latest/download/latest.json";
        public const string UserAgent = "Labryo-LIMS-Smart-Installer/1.0";
        public const string ChannelModern = "modern";
        public const string ChannelWin7X64 = "win7x64";
        public const string ChannelLegacy = "legacy";
        public const string EditionModernAr = "النسخة الحديثة السريعة";
        public const string EditionWin7X64Ar = "النسخة الحديثة لويندوز 7/8 (64-bit)";
        public const string EditionLegacyAr = "النسخة المتوافقة للأجهزة القديمة";
        public const string ModeOfflineAr = "أوفلاين USB";
        public const string ModeOnlineAr = "أونلاين";
        public const string OfflineFoundMessageAr = "تم العثور على ملف التثبيت المحلي (وضع بدون إنترنت)";
        public const string TempSubfolder = "LabryoSmartInstaller";
        public const long RecommendedMinFreeDiskBytes = 1024L * 1024L * 1024L; // 1 GB
    }

    internal static class NativeWin32
    {
        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        internal struct RTL_OSVERSIONINFOEXW
        {
            public uint dwOSVersionInfoSize;
            public uint dwMajorVersion;
            public uint dwMinorVersion;
            public uint dwBuildNumber;
            public uint dwPlatformId;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)]
            public string szCSDVersion;
            public ushort wServicePackMajor;
            public ushort wServicePackMinor;
            public ushort wSuiteMask;
            public byte wProductType;
            public byte wReserved;
        }

        [StructLayout(LayoutKind.Sequential)]
        internal struct MEMORYSTATUSEX
        {
            public uint dwLength;
            public uint dwMemoryLoad;
            public ulong ullTotalPhys;
            public ulong ullAvailPhys;
            public ulong ullTotalPageFile;
            public ulong ullAvailPageFile;
            public ulong ullTotalVirtual;
            public ulong ullAvailVirtual;
            public ulong ullAvailExtendedVirtual;
        }

        [DllImport("ntdll.dll", SetLastError = true)]
        internal static extern int RtlGetVersion(ref RTL_OSVERSIONINFOEXW versionInfo);

        [DllImport("kernel32.dll", SetLastError = true)]
        [return: MarshalAs(UnmanagedType.Bool)]
        internal static extern bool IsWow64Process(IntPtr hProcess, [MarshalAs(UnmanagedType.Bool)] out bool wow64Process);

        [DllImport("kernel32.dll", SetLastError = true)]
        [return: MarshalAs(UnmanagedType.Bool)]
        internal static extern bool GlobalMemoryStatusEx(ref MEMORYSTATUSEX lpBuffer);

        [DllImport("kernel32.dll", SetLastError = true)]
        internal static extern IntPtr GetCurrentProcess();

        [DllImport("kernel32.dll", SetLastError = true)]
        internal static extern IntPtr GetStdHandle(int nStdHandle);

        [DllImport("kernel32.dll", SetLastError = true)]
        internal static extern uint GetFileType(IntPtr hFile);

        [DllImport("kernel32.dll", SetLastError = true)]
        [return: MarshalAs(UnmanagedType.Bool)]
        internal static extern bool AttachConsole(int dwProcessId);

        public const int STD_OUTPUT_HANDLE = -11;
        public const uint FILE_TYPE_UNKNOWN = 0x0000;
        public const int ATTACH_PARENT_PROCESS = -1;

        public static void EnsureConsoleAttachedForCli()
        {
            try
            {
                IntPtr handle = GetStdHandle(STD_OUTPUT_HANDLE);
                if (handle == IntPtr.Zero || handle == new IntPtr(-1) || GetFileType(handle) == FILE_TYPE_UNKNOWN)
                {
                    AttachConsole(ATTACH_PARENT_PROCESS);
                }
            }
            catch
            {
                // Ignore if no parent console exists
            }
        }

        public static bool ConfigureTls12()
        {
            bool configured = false;
            try
            {
                // TLS 1.2 (3072) | TLS 1.1 (768) — essential for Windows 7 SP1 HTTPS to GitHub Releases
                SecurityProtocolType protocols = (SecurityProtocolType)3072 | (SecurityProtocolType)768;
                try
                {
                    // Also allow TLS 1.3 (12288) on Windows 11/.NET 4.8+ if supported
                    ServicePointManager.SecurityProtocol = protocols | (SecurityProtocolType)12288;
                    configured = true;
                }
                catch
                {
                    ServicePointManager.SecurityProtocol = protocols;
                    configured = true;
                }
            }
            catch
            {
                try
                {
                    ServicePointManager.SecurityProtocol = (SecurityProtocolType)3072;
                    configured = true;
                }
                catch
                {
                    configured = false;
                }
            }

            try
            {
                ServicePointManager.Expect100Continue = false;
                ServicePointManager.DefaultConnectionLimit = 8;
            }
            catch
            {
                // Ignore
            }

            return configured;
        }
    }

    internal sealed class SystemProfile
    {
        public int OsMajor;
        public int OsMinor;
        public int OsBuild;
        public string ServicePack;
        public string OsName;
        public bool Is64BitOS;
        public string Arch;
        public ulong TotalRamBytes;
        public double TotalRamGb;
        public long FreeDiskBytes;
        public double FreeDiskGb;
        public string SystemDrive;
        public bool Simulated;

        public string Channel;
        public string EditionLabel;
        public string Mode; // "offline" | "online"
        public string ModeLabel;
        public string UsbDir;
        public string OfflineFile;
        public string OfflineFileName;
        public string OfflineVersion;
        public string OfflineSha256File;
        public int OfflineCandidateCount;

        public string OnlineVersion;
        public string OnlineFilename;
        public bool OnlinePreferredOverOffline;
    }

    internal static class SystemInspector
    {
        public static SystemProfile DetectCurrentHost(string usbDirOverride)
        {
            int major = 0;
            int minor = 0;
            int build = 0;
            string sp = string.Empty;

            try
            {
                NativeWin32.RTL_OSVERSIONINFOEXW info = new NativeWin32.RTL_OSVERSIONINFOEXW();
                info.dwOSVersionInfoSize = (uint)Marshal.SizeOf(typeof(NativeWin32.RTL_OSVERSIONINFOEXW));
                int status = NativeWin32.RtlGetVersion(ref info);
                if (status == 0 && info.dwMajorVersion > 0)
                {
                    major = (int)info.dwMajorVersion;
                    minor = (int)info.dwMinorVersion;
                    build = (int)info.dwBuildNumber;
                    sp = (info.szCSDVersion ?? string.Empty).Trim();
                }
            }
            catch
            {
                // Fallback below
            }

            if (major == 0)
            {
                Version v = Environment.OSVersion.Version;
                major = v.Major;
                minor = v.Minor;
                build = v.Build;
                sp = Environment.OSVersion.ServicePack ?? string.Empty;
            }

            bool is64 = DetectIs64BitOS();
            ulong totalRam = DetectTotalRamBytes();
            string driveName;
            long freeDisk = DetectFreeDiskBytes(out driveName);

            return BuildProfile(major, minor, build, sp, is64, totalRam, freeDisk, driveName, usbDirOverride, false);
        }

        public static SystemProfile BuildSimulatedProfile(int major, int minor, int build, bool is64, string usbDirOverride)
        {
            ulong totalRam = DetectTotalRamBytes();
            string driveName;
            long freeDisk = DetectFreeDiskBytes(out driveName);
            string sp = (major == 6 && minor == 1) ? "Service Pack 1" : string.Empty;
            return BuildProfile(major, minor, build, sp, is64, totalRam, freeDisk, driveName, usbDirOverride, true);
        }

        private static SystemProfile BuildProfile(
            int major,
            int minor,
            int build,
            string sp,
            bool is64,
            ulong totalRamBytes,
            long freeDiskBytes,
            string systemDrive,
            string usbDirOverride,
            bool simulated)
        {
            string channel = SelectChannel(major, is64);
            string usbDir = string.IsNullOrEmpty(usbDirOverride)
                ? AppDomain.CurrentDomain.BaseDirectory
                : Path.GetFullPath(usbDirOverride);

            OfflineScanResult offline = OfflineInstallerScanner.FindBestInstaller(usbDir, channel);

            SystemProfile profile = new SystemProfile();
            profile.OsMajor = major;
            profile.OsMinor = minor;
            profile.OsBuild = build;
            profile.ServicePack = sp ?? string.Empty;
            profile.OsName = FormatWindowsName(major, minor, build, sp);
            profile.Is64BitOS = is64;
            profile.Arch = is64 ? "64-bit" : "32-bit";
            profile.TotalRamBytes = totalRamBytes;
            profile.TotalRamGb = Math.Round(totalRamBytes / (1024.0 * 1024.0 * 1024.0), 1);
            profile.FreeDiskBytes = freeDiskBytes;
            profile.FreeDiskGb = Math.Round(freeDiskBytes / (1024.0 * 1024.0 * 1024.0), 1);
            profile.SystemDrive = systemDrive;
            profile.Simulated = simulated;

            profile.Channel = channel;
            profile.EditionLabel = (channel == Constants.ChannelModern)
                ? Constants.EditionModernAr
                : (channel == Constants.ChannelWin7X64)
                    ? Constants.EditionWin7X64Ar
                    : Constants.EditionLegacyAr;

            profile.UsbDir = usbDir;
            profile.OfflineCandidateCount = offline.CandidateCount;
            if (!string.IsNullOrEmpty(offline.FilePath))
            {
                profile.Mode = "offline";
                profile.ModeLabel = Constants.ModeOfflineAr;
                profile.OfflineFile = offline.FilePath;
                profile.OfflineFileName = Path.GetFileName(offline.FilePath);
                profile.OfflineVersion = offline.VersionText;
                profile.OfflineSha256File = offline.Sha256SidecarPath;
            }
            else
            {
                profile.Mode = "online";
                profile.ModeLabel = Constants.ModeOnlineAr;
                profile.OfflineFile = null;
                profile.OfflineFileName = null;
                profile.OfflineVersion = null;
                profile.OfflineSha256File = null;
            }

            return profile;
        }

        public static string SelectChannel(int osMajor, bool is64BitOS)
        {
            // Exact 3-Channel Selection Rule:
            // Major >= 10 && Is64BitOS (Windows 10 / 11 64-bit)         -> modern
            // Major < 10  && Is64BitOS (Windows 7 / 8 / 8.1 64-bit)     -> win7x64
            // !Is64BitOS               (Any 32-bit Windows)             -> legacy (v2.4.6 LTS)
            if (osMajor >= 10 && is64BitOS)
            {
                return Constants.ChannelModern;
            }
            if (is64BitOS)
            {
                return Constants.ChannelWin7X64;
            }
            return Constants.ChannelLegacy;
        }

        public static string FormatWindowsName(int major, int minor, int build, string sp)
        {
            string baseName;
            if (major >= 10)
            {
                baseName = (build >= 22000) ? "Windows 11" : "Windows 10";
            }
            else if (major == 6 && minor == 3)
            {
                baseName = "Windows 8.1";
            }
            else if (major == 6 && minor == 2)
            {
                baseName = "Windows 8";
            }
            else if (major == 6 && minor == 1)
            {
                baseName = "Windows 7";
            }
            else if (major == 6 && minor == 0)
            {
                baseName = "Windows Vista";
            }
            else
            {
                baseName = string.Format(CultureInfo.InvariantCulture, "Windows {0}.{1}", major, minor);
            }

            if (!string.IsNullOrEmpty(sp))
            {
                string shortSp = sp.Replace("Service Pack ", "SP");
                baseName = baseName + " " + shortSp;
            }
            if (build > 0)
            {
                baseName = string.Format(CultureInfo.InvariantCulture, "{0} (Build {1})", baseName, build);
            }
            return baseName;
        }

        private static bool DetectIs64BitOS()
        {
            if (IntPtr.Size == 8)
            {
                return true;
            }
            try
            {
                if (Environment.Is64BitOperatingSystem)
                {
                    return true;
                }
            }
            catch
            {
                // Continue with IsWow64Process
            }

            try
            {
                bool isWow64;
                if (NativeWin32.IsWow64Process(NativeWin32.GetCurrentProcess(), out isWow64))
                {
                    return isWow64;
                }
            }
            catch
            {
                // Ignore
            }

            string procArch = Environment.GetEnvironmentVariable("PROCESSOR_ARCHITEW6432");
            if (!string.IsNullOrEmpty(procArch) && procArch.IndexOf("64", StringComparison.OrdinalIgnoreCase) >= 0)
            {
                return true;
            }
            return false;
        }

        private static ulong DetectTotalRamBytes()
        {
            try
            {
                NativeWin32.MEMORYSTATUSEX mem = new NativeWin32.MEMORYSTATUSEX();
                mem.dwLength = (uint)Marshal.SizeOf(typeof(NativeWin32.MEMORYSTATUSEX));
                if (NativeWin32.GlobalMemoryStatusEx(ref mem))
                {
                    return mem.ullTotalPhys;
                }
            }
            catch
            {
                // Ignore
            }
            return 0;
        }

        private static long DetectFreeDiskBytes(out string driveName)
        {
            driveName = "C:\\";
            try
            {
                string root = Path.GetPathRoot(Environment.SystemDirectory);
                if (!string.IsNullOrEmpty(root))
                {
                    driveName = root;
                }
                DriveInfo drive = new DriveInfo(driveName);
                if (drive.IsReady)
                {
                    return drive.AvailableFreeSpace;
                }
            }
            catch
            {
                try
                {
                    DriveInfo cDrive = new DriveInfo("C");
                    if (cDrive.IsReady)
                    {
                        driveName = cDrive.Name;
                        return cDrive.AvailableFreeSpace;
                    }
                }
                catch
                {
                    // Ignore
                }
            }
            return 0;
        }
    }

    internal sealed class OfflineScanResult
    {
        public string FilePath;
        public string VersionText;
        public string Sha256SidecarPath;
        public int CandidateCount;
    }

    internal sealed class CandidateFile
    {
        public string FullPath;
        public string FileName;
        public int Priority;
        public Version ParsedVersion;
        public DateTime LastWriteUtc;
    }

    internal static class OfflineInstallerScanner
    {
        private static readonly Regex SemverRegex = new Regex(@"(\d+)\.(\d+)\.(\d+)(?:\.(\d+))?", RegexOptions.Compiled);
        private static readonly Regex ShortVerRegex = new Regex(@"[vV](\d+)(?:\.(\d+))?", RegexOptions.Compiled);

        public static OfflineScanResult FindBestInstaller(string directory, string channel)
        {
            OfflineScanResult result = new OfflineScanResult();
            if (string.IsNullOrEmpty(directory) || !Directory.Exists(directory))
            {
                return result;
            }

            string selfExeName = string.Empty;
            try
            {
                selfExeName = Path.GetFileName(Assembly.GetExecutingAssembly().Location) ?? string.Empty;
            }
            catch
            {
                selfExeName = string.Empty;
            }

            string[] exeFiles;
            try
            {
                exeFiles = Directory.GetFiles(directory, "*.exe", SearchOption.TopDirectoryOnly);
            }
            catch
            {
                return result;
            }

            List<CandidateFile> candidates = new List<CandidateFile>();

            for (int i = 0; i < exeFiles.Length; i++)
            {
                string fullPath = exeFiles[i];
                string fileName = Path.GetFileName(fullPath);
                if (string.IsNullOrEmpty(fileName)) continue;

                // Never select the Smart Bootstrapper itself
                if (!string.IsNullOrEmpty(selfExeName) &&
                    string.Equals(fileName, selfExeName, StringComparison.OrdinalIgnoreCase))
                {
                    continue;
                }
                if (ContainsIgnoreCase(fileName, "Smart-Installer") ||
                    ContainsIgnoreCase(fileName, "SmartInstaller"))
                {
                    continue;
                }

                int priority = MatchPriority(fileName, channel);
                if (priority <= 0)
                {
                    continue;
                }

                CandidateFile c = new CandidateFile();
                c.FullPath = fullPath;
                c.FileName = fileName;
                c.Priority = priority;
                c.ParsedVersion = ExtractBestFileVersion(fullPath, fileName);
                try
                {
                    c.LastWriteUtc = File.GetLastWriteTimeUtc(fullPath);
                }
                catch
                {
                    c.LastWriteUtc = DateTime.MinValue;
                }
                candidates.Add(c);
            }

            result.CandidateCount = candidates.Count;
            if (candidates.Count == 0)
            {
                return result;
            }

            candidates.Sort(delegate(CandidateFile a, CandidateFile b)
            {
                int verCmp = b.ParsedVersion.CompareTo(a.ParsedVersion);
                if (verCmp != 0) return verCmp;
                int prioCmp = b.Priority.CompareTo(a.Priority);
                if (prioCmp != 0) return prioCmp;
                return b.LastWriteUtc.CompareTo(a.LastWriteUtc);
            });

            CandidateFile best = candidates[0];
            result.FilePath = best.FullPath;
            result.VersionText = FormatVersion(best.ParsedVersion);

            string sidecar = best.FullPath + ".sha256";
            if (File.Exists(sidecar))
            {
                result.Sha256SidecarPath = sidecar;
            }

            return result;
        }

        private static int MatchPriority(string fileName, string channel)
        {
            if (channel == Constants.ChannelModern)
            {
                // Must NOT match Win7x64/Universal/Legacy/Portable installers
                if (ContainsIgnoreCase(fileName, "Win7x64") ||
                    ContainsIgnoreCase(fileName, "Win7-x64") ||
                    ContainsIgnoreCase(fileName, "Win7_x64") ||
                    ContainsIgnoreCase(fileName, "Universal") ||
                    ContainsIgnoreCase(fileName, "Legacy") ||
                    ContainsIgnoreCase(fileName, "32-64bit") ||
                    ContainsIgnoreCase(fileName, "Portable"))
                {
                    return 0;
                }

                // Canonical modern GitHub release asset: Labryo.LIMS.Setup.<ver>.exe
                if (fileName.StartsWith("Labryo.LIMS.Setup.", StringComparison.OrdinalIgnoreCase) &&
                    fileName.EndsWith(".exe", StringComparison.OrdinalIgnoreCase))
                {
                    return 2;
                }

                // Local dist modern setup filename: Labryo LIMS ... Setup <ver>.exe
                if (fileName.StartsWith("Labryo", StringComparison.OrdinalIgnoreCase) &&
                    ContainsIgnoreCase(fileName, "Setup") &&
                    fileName.EndsWith(".exe", StringComparison.OrdinalIgnoreCase))
                {
                    return 1;
                }

                return 0;
            }
            else if (channel == Constants.ChannelWin7X64)
            {
                // Canonical Win7/8 64-bit asset: Labryo.LIMS.Win7x64.Setup.<ver>.exe
                if (fileName.StartsWith("Labryo.LIMS.Win7x64.Setup.", StringComparison.OrdinalIgnoreCase) &&
                    fileName.EndsWith(".exe", StringComparison.OrdinalIgnoreCase))
                {
                    return 2;
                }

                if (fileName.StartsWith("Labryo", StringComparison.OrdinalIgnoreCase) &&
                    ContainsIgnoreCase(fileName, "Win7") &&
                    ContainsIgnoreCase(fileName, "x64") &&
                    ContainsIgnoreCase(fileName, "Setup") &&
                    fileName.EndsWith(".exe", StringComparison.OrdinalIgnoreCase))
                {
                    return 1;
                }

                return 0;
            }
            else
            {
                // Legacy 32-bit channel: Labryo.LIMS.Universal.Setup.<ver>.exe or Labryo*Universal*Setup*.exe
                if (fileName.StartsWith("Labryo.LIMS.Universal.Setup.", StringComparison.OrdinalIgnoreCase) &&
                    fileName.EndsWith(".exe", StringComparison.OrdinalIgnoreCase))
                {
                    return 2;
                }

                if (fileName.StartsWith("Labryo", StringComparison.OrdinalIgnoreCase) &&
                    ContainsIgnoreCase(fileName, "Universal") &&
                    ContainsIgnoreCase(fileName, "Setup") &&
                    fileName.EndsWith(".exe", StringComparison.OrdinalIgnoreCase))
                {
                    return 1;
                }

                return 0;
            }
        }

        public static Version ExtractBestFileVersion(string fullPath, string fileName)
        {
            Version fromName = ExtractVersion(fileName);
            Version fromPe = new Version(0, 0, 0, 0);
            try
            {
                if (!string.IsNullOrEmpty(fullPath) && File.Exists(fullPath))
                {
                    FileVersionInfo fvi = FileVersionInfo.GetVersionInfo(fullPath);
                    if (fvi != null)
                    {
                        Version prodVer = ExtractVersion(fvi.ProductVersion ?? string.Empty);
                        Version fileVer = ExtractVersion(fvi.FileVersion ?? string.Empty);
                        fromPe = prodVer.CompareTo(fileVer) >= 0 ? prodVer : fileVer;
                    }
                }
            }
            catch
            {
                // Ignore non-PE files (e.g. unit test mocks)
            }
            return fromPe.CompareTo(fromName) > 0 ? fromPe : fromName;
        }

        public static string FormatVersion(Version v)
        {
            if (v == null || (v.Major == 0 && v.Minor == 0 && v.Build == 0 && v.Revision == 0))
            {
                return string.Empty;
            }
            if (v.Revision > 0)
            {
                return string.Format(CultureInfo.InvariantCulture, "{0}.{1}.{2}.{3}", v.Major, v.Minor, v.Build, v.Revision);
            }
            return string.Format(CultureInfo.InvariantCulture, "{0}.{1}.{2}", v.Major, v.Minor, v.Build);
        }

        public static Version ExtractVersion(string fileName)
        {
            if (string.IsNullOrEmpty(fileName))
            {
                return new Version(0, 0, 0, 0);
            }
            Match m = SemverRegex.Match(fileName);
            if (m.Success)
            {
                int maj = ParseIntSafe(m.Groups[1].Value);
                int min = ParseIntSafe(m.Groups[2].Value);
                int pat = ParseIntSafe(m.Groups[3].Value);
                int rev = m.Groups[4].Success ? ParseIntSafe(m.Groups[4].Value) : 0;
                return new Version(maj, min, pat, rev);
            }

            Match sm = ShortVerRegex.Match(fileName);
            if (sm.Success)
            {
                int maj = ParseIntSafe(sm.Groups[1].Value);
                int min = sm.Groups[2].Success ? ParseIntSafe(sm.Groups[2].Value) : 0;
                return new Version(maj, min, 0, 0);
            }

            return new Version(0, 0, 0, 0);
        }

        private static int ParseIntSafe(string s)
        {
            int val;
            return int.TryParse(s, NumberStyles.Integer, CultureInfo.InvariantCulture, out val) ? val : 0;
        }

        private static bool ContainsIgnoreCase(string haystack, string needle)
        {
            return haystack.IndexOf(needle, StringComparison.OrdinalIgnoreCase) >= 0;
        }
    }

    internal sealed class HashVerifyResult
    {
        public bool Verified;
        public string ExpectedSha256;
        public string ActualSha256;
        public string ErrorMessage;
    }

    internal static class IntegrityVerifier
    {
        private static readonly Regex Sha256HexRegex = new Regex(@"\b([0-9a-fA-F]{64})\b", RegexOptions.Compiled);

        public static string ExtractSha256Hex(string rawText)
        {
            if (string.IsNullOrEmpty(rawText)) return null;
            Match m = Sha256HexRegex.Match(rawText.Trim());
            return m.Success ? m.Groups[1].Value.ToLowerInvariant() : null;
        }

        public static string ComputeFileSha256(string filePath, Action<int> progressPercentCallback, Func<bool> isCancelled)
        {
            using (SHA256 sha256 = SHA256.Create())
            using (FileStream fs = new FileStream(filePath, FileMode.Open, FileAccess.Read, FileShare.Read, 65536))
            {
                long total = fs.Length;
                long processed = 0;
                byte[] buffer = new byte[65536];
                int read;
                int lastPct = -1;

                while ((read = fs.Read(buffer, 0, buffer.Length)) > 0)
                {
                    if (isCancelled != null && isCancelled())
                    {
                        throw new OperationCanceledException("تم إلغاء العملية بواسطة المستخدم.");
                    }
                    sha256.TransformBlock(buffer, 0, read, null, 0);
                    processed += read;
                    if (progressPercentCallback != null && total > 0)
                    {
                        int pct = (int)((processed * 100L) / total);
                        if (pct != lastPct)
                        {
                            lastPct = pct;
                            progressPercentCallback(pct);
                        }
                    }
                }

                sha256.TransformFinalBlock(new byte[0], 0, 0);
                return BytesToHex(sha256.Hash);
            }
        }

        public static HashVerifyResult VerifyFileWithSidecar(string exePath, string sidecarPath, Action<int> progressCallback, Func<bool> isCancelled)
        {
            HashVerifyResult res = new HashVerifyResult();
            string raw;
            try
            {
                raw = File.ReadAllText(sidecarPath, Encoding.UTF8);
            }
            catch (Exception ex)
            {
                res.Verified = false;
                res.ErrorMessage = "تعذر قراءة ملف التحقق الأمني (.sha256): " + ex.Message;
                return res;
            }

            string expected = ExtractSha256Hex(raw);
            if (string.IsNullOrEmpty(expected))
            {
                res.Verified = false;
                res.ErrorMessage = "ملف التحقق الأمني (.sha256) غير صالح أو فارغ.";
                return res;
            }

            res.ExpectedSha256 = expected;
            res.ActualSha256 = ComputeFileSha256(exePath, progressCallback, isCancelled);
            res.Verified = string.Equals(res.ExpectedSha256, res.ActualSha256, StringComparison.OrdinalIgnoreCase);
            if (!res.Verified)
            {
                res.ErrorMessage = "فشل التحقق من سلامة ملف التثبيت المحلي (تضارب بصمة SHA-256). تم حظر التشغيل لحماية جهازك.";
            }
            return res;
        }

        public static string BytesToHex(byte[] bytes)
        {
            if (bytes == null) return string.Empty;
            StringBuilder sb = new StringBuilder(bytes.Length * 2);
            for (int i = 0; i < bytes.Length; i++)
            {
                sb.Append(bytes[i].ToString("x2", CultureInfo.InvariantCulture));
            }
            return sb.ToString();
        }
    }

    internal sealed class ChannelReleaseInfo
    {
        public string Channel;
        public string Version;
        public string Tag;
        public string Filename;
        public string Url;
        public string Sha256;
        public long SizeBytes;
    }

    internal sealed class DownloadOutcome
    {
        public bool Ok;
        public bool Verified;
        public bool UsedCache;
        public string ErrorCode;
        public string ErrorMessage;
        public string Channel;
        public string Version;
        public string Filename;
        public string DownloadUrl;
        public string SavedPath;
        public string ExpectedSha256;
        public string ActualSha256;
        public long SizeBytes;
    }

    internal delegate void DownloadProgressHandler(long downloadedBytes, long totalBytes, int percent, double bytesPerSec);

    internal static class OnlineReleaseClient
    {
        public static bool IsAllowedUrl(string url)
        {
            Uri uri;
            if (!Uri.TryCreate(url, UriKind.Absolute, out uri))
            {
                return false;
            }
            if (string.Equals(uri.Scheme, "https", StringComparison.OrdinalIgnoreCase))
            {
                return true;
            }
            if (string.Equals(uri.Scheme, "http", StringComparison.OrdinalIgnoreCase))
            {
                string host = (uri.Host ?? string.Empty).ToLowerInvariant();
                return host == "127.0.0.1" || host == "localhost" || host == "::1";
            }
            return false;
        }

        public static ChannelReleaseInfo FetchChannelFromManifest(string manifestUrl, string channel)
        {
            return FetchChannelFromManifest(manifestUrl, channel, 20000);
        }

        public static ChannelReleaseInfo TryFetchChannelFromManifest(string manifestUrl, string channel, int timeoutMs)
        {
            try
            {
                return FetchChannelFromManifest(manifestUrl, channel, timeoutMs);
            }
            catch
            {
                return null;
            }
        }

        public static bool ApplyOnlineManifestComparison(SystemProfile profile, ChannelReleaseInfo onlineRelease)
        {
            if (profile == null || onlineRelease == null)
            {
                return false;
            }

            profile.OnlineVersion = onlineRelease.Version;
            profile.OnlineFilename = onlineRelease.Filename;
            profile.OnlinePreferredOverOffline = false;

            if (profile.Mode == "offline" && !string.IsNullOrEmpty(profile.OfflineFileName))
            {
                Version onlineVer = OfflineInstallerScanner.ExtractVersion(onlineRelease.Version);
                Version offlineVer = !string.IsNullOrEmpty(profile.OfflineVersion)
                    ? OfflineInstallerScanner.ExtractVersion(profile.OfflineVersion)
                    : OfflineInstallerScanner.ExtractVersion(profile.OfflineFileName);

                Version zero = new Version(0, 0, 0, 0);
                if (onlineVer.CompareTo(zero) > 0 && onlineVer.CompareTo(offlineVer) > 0)
                {
                    profile.Mode = "online";
                    profile.ModeLabel = Constants.ModeOnlineAr;
                    profile.OnlinePreferredOverOffline = true;
                    return true;
                }
            }

            return false;
        }

        public static ChannelReleaseInfo FetchChannelFromManifest(string manifestUrl, string channel, int timeoutMs)
        {
            if (!IsAllowedUrl(manifestUrl))
            {
                throw new InvalidOperationException("رابط بيان الإصدار غير آمن أو غير صالح: " + manifestUrl);
            }

            NativeWin32.ConfigureTls12();

            int effectiveTimeout = timeoutMs > 0 ? timeoutMs : 20000;
            string jsonText;
            HttpWebRequest req = (HttpWebRequest)WebRequest.Create(manifestUrl);
            req.Method = "GET";
            req.UserAgent = Constants.UserAgent;
            req.Accept = "application/json";
            req.AllowAutoRedirect = true;
            req.Timeout = effectiveTimeout;
            req.ReadWriteTimeout = effectiveTimeout;
            req.CachePolicy = new System.Net.Cache.RequestCachePolicy(System.Net.Cache.RequestCacheLevel.BypassCache);

            using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
            using (Stream stream = resp.GetResponseStream())
            using (StreamReader reader = new StreamReader(stream, Encoding.UTF8))
            {
                jsonText = reader.ReadToEnd();
            }

            object parsed = MiniJson.Parse(jsonText);
            Dictionary<string, object> root = parsed as Dictionary<string, object>;
            if (root == null)
            {
                throw new InvalidOperationException("بيان الإصدار latest.json غير صالح.");
            }

            Dictionary<string, object> channelObj = GetDict(root, channel);
            string effectiveChannel = channel;
            if (channelObj == null && channel == Constants.ChannelModern)
            {
                // Backward compatibility with legacy single-channel latest.json (v2.4.5 and earlier)
                channelObj = root;
            }
            else if (channelObj == null && channel == Constants.ChannelWin7X64)
            {
                // Backward compatibility: if an older latest.json lacks `win7x64`, fall back cleanly to `legacy` LTS
                channelObj = GetDict(root, Constants.ChannelLegacy);
                if (channelObj != null)
                {
                    effectiveChannel = Constants.ChannelLegacy;
                }
            }

            if (channelObj == null)
            {
                throw new InvalidOperationException(
                    string.Format(CultureInfo.InvariantCulture,
                        "لم يتم العثور على بيانات القناة ({0}) في بيان الإصدار latest.json.", channel));
            }

            string url = GetString(channelObj, "url");
            if (string.IsNullOrEmpty(url))
            {
                url = GetString(channelObj, "downloadUrl");
            }
            string version = GetString(channelObj, "version");
            string tag = GetString(channelObj, "tag");
            string sha256 = IntegrityVerifier.ExtractSha256Hex(GetString(channelObj, "sha256"));
            string filename = GetString(channelObj, "filename");
            long sizeBytes = GetLong(channelObj, "sizeBytes");

            if (string.IsNullOrEmpty(filename) && !string.IsNullOrEmpty(url))
            {
                try
                {
                    Uri u = new Uri(url);
                    filename = Path.GetFileName(u.LocalPath);
                }
                catch
                {
                    filename = string.Empty;
                }
            }

            filename = SanitizeFilename(filename);

            if (string.IsNullOrEmpty(url) || !IsAllowedUrl(url))
            {
                throw new InvalidOperationException("رابط تحميل المثبّت في latest.json مفقود أو غير آمن.");
            }
            if (string.IsNullOrEmpty(filename))
            {
                throw new InvalidOperationException("اسم ملف المثبّت في latest.json غير صالح.");
            }
            if (string.IsNullOrEmpty(sha256))
            {
                throw new InvalidOperationException("بصمة التحقق الأمني SHA-256 مفقودة في بيان الإصدار latest.json.");
            }

            ChannelReleaseInfo info = new ChannelReleaseInfo();
            info.Channel = effectiveChannel;
            info.Version = string.IsNullOrEmpty(version) ? "unknown" : version;
            info.Tag = string.IsNullOrEmpty(tag) ? ("v" + info.Version) : tag;
            info.Filename = filename;
            info.Url = url;
            info.Sha256 = sha256;
            info.SizeBytes = sizeBytes;
            return info;
        }

        public static DownloadOutcome DownloadAndVerify(
            string manifestUrl,
            string channel,
            string downloadDirOverride,
            bool allowCache,
            DownloadProgressHandler onProgress,
            Action<string> onStatus,
            Func<bool> isCancelled)
        {
            DownloadOutcome outcome = new DownloadOutcome();
            outcome.Channel = channel;

            try
            {
                if (onStatus != null) onStatus("جاري الاتصال بـ GitHub Releases لجلب معلومات أحدث نسخة...");
                ChannelReleaseInfo release = FetchChannelFromManifest(manifestUrl, channel);

                outcome.Channel = release.Channel;
                outcome.Version = release.Version;
                outcome.Filename = release.Filename;
                outcome.DownloadUrl = release.Url;
                outcome.ExpectedSha256 = release.Sha256;

                string targetDir = string.IsNullOrEmpty(downloadDirOverride)
                    ? Path.Combine(Path.GetTempPath(), Constants.TempSubfolder)
                    : Path.GetFullPath(downloadDirOverride);

                if (!Directory.Exists(targetDir))
                {
                    Directory.CreateDirectory(targetDir);
                }

                string finalPath = Path.Combine(targetDir, release.Filename);
                string partPath = finalPath + ".part." + Guid.NewGuid().ToString("N").Substring(0, 8);
                outcome.SavedPath = finalPath;

                // Reuse already downloaded verified installer in %TEMP% when allowed
                if (allowCache && File.Exists(finalPath))
                {
                    if (onStatus != null) onStatus("تم العثور على نسخة محمّلة مسبقاً، جاري التحقق من بصمة SHA-256...");
                    string existingHash = IntegrityVerifier.ComputeFileSha256(finalPath, null, isCancelled);
                    if (string.Equals(existingHash, release.Sha256, StringComparison.OrdinalIgnoreCase))
                    {
                        FileInfo fi = new FileInfo(finalPath);
                        outcome.Ok = true;
                        outcome.Verified = true;
                        outcome.UsedCache = true;
                        outcome.ActualSha256 = existingHash;
                        outcome.SizeBytes = fi.Length;
                        if (onProgress != null) onProgress(fi.Length, fi.Length, 100, 0);
                        return outcome;
                    }
                    else
                    {
                        try { File.Delete(finalPath); } catch { }
                    }
                }

                if (onStatus != null)
                {
                    onStatus(string.Format(CultureInfo.InvariantCulture,
                        "جاري تحميل {0} (الإصدار v{1})...", release.Filename, release.Version));
                }

                NativeWin32.ConfigureTls12();
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create(release.Url);
                req.Method = "GET";
                req.UserAgent = Constants.UserAgent;
                req.AllowAutoRedirect = true;
                req.Timeout = 30000;
                req.ReadWriteTimeout = 30000;

                string computedHash;
                long downloaded = 0;

                try
                {
                    using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
                    using (Stream respStream = resp.GetResponseStream())
                    using (SHA256 sha256 = SHA256.Create())
                    using (FileStream fs = new FileStream(partPath, FileMode.Create, FileAccess.Write, FileShare.None, 65536))
                    {
                        long totalBytes = resp.ContentLength > 0 ? resp.ContentLength : release.SizeBytes;
                        byte[] buffer = new byte[65536];
                        int read;
                        Stopwatch sw = Stopwatch.StartNew();
                        long lastUiTick = 0;

                        while ((read = respStream.Read(buffer, 0, buffer.Length)) > 0)
                        {
                            if (isCancelled != null && isCancelled())
                            {
                                throw new OperationCanceledException("تم إلغاء التحميل بواسطة المستخدم.");
                            }

                            fs.Write(buffer, 0, read);
                            sha256.TransformBlock(buffer, 0, read, null, 0);
                            downloaded += read;

                            long elapsedMs = sw.ElapsedMilliseconds;
                            if (onProgress != null && (elapsedMs - lastUiTick >= 100 || (totalBytes > 0 && downloaded >= totalBytes)))
                            {
                                lastUiTick = elapsedMs;
                                int pct = totalBytes > 0
                                    ? (int)Math.Min(100, (downloaded * 100L) / totalBytes)
                                    : 0;
                                double bps = elapsedMs > 0 ? (downloaded * 1000.0) / elapsedMs : 0;
                                onProgress(downloaded, totalBytes, pct, bps);
                            }
                        }

                        fs.Flush();
                        sha256.TransformFinalBlock(new byte[0], 0, 0);
                        computedHash = IntegrityVerifier.BytesToHex(sha256.Hash);
                    }
                }
                catch
                {
                    SafeDeleteFile(partPath);
                    throw;
                }

                outcome.ActualSha256 = computedHash;
                outcome.SizeBytes = downloaded;

                if (onStatus != null) onStatus("جاري التحقق الأمني من تطابق بصمة SHA-256...");

                if (!string.Equals(computedHash, release.Sha256, StringComparison.OrdinalIgnoreCase))
                {
                    SafeDeleteFile(partPath);
                    outcome.Ok = false;
                    outcome.Verified = false;
                    outcome.ErrorCode = "SHA256_MISMATCH";
                    outcome.ErrorMessage =
                        "فشل التحقق الأمني (تضارب بصمة SHA-256)! الملف المحمّل تالف أو غير مطابق للبصمة الرسمية. تم حظر التشغيل وحذف الملف لحماية جهازك.";
                    return outcome;
                }

                // Move verified file into final destination atomically
                if (File.Exists(finalPath))
                {
                    File.Delete(finalPath);
                }
                File.Move(partPath, finalPath);

                outcome.Ok = true;
                outcome.Verified = true;
                return outcome;
            }
            catch (OperationCanceledException ex)
            {
                outcome.Ok = false;
                outcome.Verified = false;
                outcome.ErrorCode = "CANCELLED";
                outcome.ErrorMessage = ex.Message;
                return outcome;
            }
            catch (WebException ex)
            {
                outcome.Ok = false;
                outcome.Verified = false;
                outcome.ErrorCode = "NETWORK_ERROR";
                outcome.ErrorMessage = "تعذر الاتصال بخادم التحديثات (تحقق من اتصال الإنترنت): " + ex.Message;
                return outcome;
            }
            catch (Exception ex)
            {
                outcome.Ok = false;
                outcome.Verified = false;
                outcome.ErrorCode = "ERROR";
                outcome.ErrorMessage = ex.Message;
                return outcome;
            }
        }

        private static void SafeDeleteFile(string path)
        {
            try
            {
                if (!string.IsNullOrEmpty(path) && File.Exists(path))
                {
                    File.Delete(path);
                }
            }
            catch
            {
                // Ignore cleanup failure
            }
        }

        private static string SanitizeFilename(string raw)
        {
            if (string.IsNullOrEmpty(raw)) return string.Empty;
            string name = Path.GetFileName(raw.Trim());
            if (string.IsNullOrEmpty(name) || name == "." || name == "..") return string.Empty;
            char[] invalid = Path.GetInvalidFileNameChars();
            for (int i = 0; i < invalid.Length; i++)
            {
                if (name.IndexOf(invalid[i]) >= 0) return string.Empty;
            }
            if (!name.EndsWith(".exe", StringComparison.OrdinalIgnoreCase))
            {
                return string.Empty;
            }
            return name;
        }

        private static Dictionary<string, object> GetDict(Dictionary<string, object> parent, string key)
        {
            object val;
            if (parent != null && parent.TryGetValue(key, out val))
            {
                return val as Dictionary<string, object>;
            }
            return null;
        }

        private static string GetString(Dictionary<string, object> dict, string key)
        {
            object val;
            if (dict != null && dict.TryGetValue(key, out val) && val != null)
            {
                return Convert.ToString(val, CultureInfo.InvariantCulture).Trim();
            }
            return string.Empty;
        }

        private static long GetLong(Dictionary<string, object> dict, string key)
        {
            object val;
            if (dict != null && dict.TryGetValue(key, out val) && val != null)
            {
                long result;
                if (long.TryParse(Convert.ToString(val, CultureInfo.InvariantCulture), NumberStyles.Any, CultureInfo.InvariantCulture, out result))
                {
                    return result;
                }
            }
            return 0;
        }
    }

    /// <summary>
    /// Zero-dependency RFC 8259 JSON parser and serializer compatible with .NET Framework 4.0 Client Profile.
    /// </summary>
    internal static class MiniJson
    {
        public static object Parse(string json)
        {
            if (string.IsNullOrEmpty(json)) return null;
            int idx = 0;
            return ParseValue(json, ref idx);
        }

        public static string Stringify(object value)
        {
            StringBuilder sb = new StringBuilder();
            WriteValue(sb, value);
            return sb.ToString();
        }

        private static void SkipWs(string s, ref int idx)
        {
            while (idx < s.Length && char.IsWhiteSpace(s[idx])) idx++;
        }

        private static object ParseValue(string s, ref int idx)
        {
            SkipWs(s, ref idx);
            if (idx >= s.Length) return null;

            char c = s[idx];
            if (c == '{') return ParseObject(s, ref idx);
            if (c == '[') return ParseArray(s, ref idx);
            if (c == '"') return ParseString(s, ref idx);
            if (c == 't' && MatchLiteral(s, ref idx, "true")) return true;
            if (c == 'f' && MatchLiteral(s, ref idx, "false")) return false;
            if (c == 'n' && MatchLiteral(s, ref idx, "null")) return null;
            if (c == '-' || (c >= '0' && c <= '9')) return ParseNumber(s, ref idx);

            throw new FormatException("Unexpected JSON token at position " + idx);
        }

        private static bool MatchLiteral(string s, ref int idx, string lit)
        {
            if (idx + lit.Length <= s.Length && string.CompareOrdinal(s, idx, lit, 0, lit.Length) == 0)
            {
                idx += lit.Length;
                return true;
            }
            return false;
        }

        private static Dictionary<string, object> ParseObject(string s, ref int idx)
        {
            Dictionary<string, object> dict = new Dictionary<string, object>(StringComparer.OrdinalIgnoreCase);
            idx++; // skip '{'
            SkipWs(s, ref idx);
            if (idx < s.Length && s[idx] == '}')
            {
                idx++;
                return dict;
            }

            while (idx < s.Length)
            {
                SkipWs(s, ref idx);
                string key = ParseString(s, ref idx);
                SkipWs(s, ref idx);
                if (idx >= s.Length || s[idx] != ':') throw new FormatException("Expected ':' in JSON object");
                idx++;
                object val = ParseValue(s, ref idx);
                dict[key] = val;
                SkipWs(s, ref idx);
                if (idx < s.Length && s[idx] == ',')
                {
                    idx++;
                    continue;
                }
                if (idx < s.Length && s[idx] == '}')
                {
                    idx++;
                    break;
                }
                throw new FormatException("Expected ',' or '}' in JSON object");
            }
            return dict;
        }

        private static List<object> ParseArray(string s, ref int idx)
        {
            List<object> list = new List<object>();
            idx++; // skip '['
            SkipWs(s, ref idx);
            if (idx < s.Length && s[idx] == ']')
            {
                idx++;
                return list;
            }

            while (idx < s.Length)
            {
                list.Add(ParseValue(s, ref idx));
                SkipWs(s, ref idx);
                if (idx < s.Length && s[idx] == ',')
                {
                    idx++;
                    continue;
                }
                if (idx < s.Length && s[idx] == ']')
                {
                    idx++;
                    break;
                }
                throw new FormatException("Expected ',' or ']' in JSON array");
            }
            return list;
        }

        private static string ParseString(string s, ref int idx)
        {
            if (idx >= s.Length || s[idx] != '"') throw new FormatException("Expected '\"' in JSON string");
            idx++;
            StringBuilder sb = new StringBuilder();
            while (idx < s.Length)
            {
                char c = s[idx++];
                if (c == '"') return sb.ToString();
                if (c == '\\')
                {
                    if (idx >= s.Length) throw new FormatException("Unterminated escape in JSON string");
                    char esc = s[idx++];
                    switch (esc)
                    {
                        case '"': sb.Append('"'); break;
                        case '\\': sb.Append('\\'); break;
                        case '/': sb.Append('/'); break;
                        case 'b': sb.Append('\b'); break;
                        case 'f': sb.Append('\f'); break;
                        case 'n': sb.Append('\n'); break;
                        case 'r': sb.Append('\r'); break;
                        case 't': sb.Append('\t'); break;
                        case 'u':
                            if (idx + 4 > s.Length) throw new FormatException("Invalid \\u escape");
                            string hex = s.Substring(idx, 4);
                            sb.Append((char)Convert.ToUInt16(hex, 16));
                            idx += 4;
                            break;
                        default:
                            sb.Append(esc);
                            break;
                    }
                }
                else
                {
                    sb.Append(c);
                }
            }
            throw new FormatException("Unterminated JSON string");
        }

        private static object ParseNumber(string s, ref int idx)
        {
            int start = idx;
            bool isFloat = false;
            if (s[idx] == '-') idx++;
            while (idx < s.Length)
            {
                char c = s[idx];
                if (c >= '0' && c <= '9') { idx++; continue; }
                if (c == '.' || c == 'e' || c == 'E' || c == '+' || c == '-')
                {
                    isFloat = true;
                    idx++;
                    continue;
                }
                break;
            }
            string token = s.Substring(start, idx - start);
            if (!isFloat)
            {
                long lval;
                if (long.TryParse(token, NumberStyles.Integer, CultureInfo.InvariantCulture, out lval))
                {
                    return lval;
                }
            }
            double dval;
            if (double.TryParse(token, NumberStyles.Float, CultureInfo.InvariantCulture, out dval))
            {
                return dval;
            }
            throw new FormatException("Invalid JSON number: " + token);
        }

        private static void WriteValue(StringBuilder sb, object val)
        {
            if (val == null)
            {
                sb.Append("null");
                return;
            }
            string str = val as string;
            if (str != null)
            {
                WriteString(sb, str);
                return;
            }
            if (val is bool)
            {
                sb.Append(((bool)val) ? "true" : "false");
                return;
            }
            if (val is int || val is long || val is ulong || val is uint || val is short || val is byte)
            {
                sb.Append(Convert.ToString(val, CultureInfo.InvariantCulture));
                return;
            }
            if (val is double || val is float || val is decimal)
            {
                sb.Append(Convert.ToString(val, CultureInfo.InvariantCulture));
                return;
            }
            IDictionary dict = val as IDictionary;
            if (dict != null)
            {
                sb.Append('{');
                bool first = true;
                foreach (DictionaryEntry entry in dict)
                {
                    if (!first) sb.Append(',');
                    first = false;
                    WriteString(sb, Convert.ToString(entry.Key, CultureInfo.InvariantCulture));
                    sb.Append(':');
                    WriteValue(sb, entry.Value);
                }
                sb.Append('}');
                return;
            }
            IEnumerable list = val as IEnumerable;
            if (list != null)
            {
                sb.Append('[');
                bool first = true;
                foreach (object item in list)
                {
                    if (!first) sb.Append(',');
                    first = false;
                    WriteValue(sb, item);
                }
                sb.Append(']');
                return;
            }
            WriteString(sb, Convert.ToString(val, CultureInfo.InvariantCulture));
        }

        private static void WriteString(StringBuilder sb, string s)
        {
            sb.Append('"');
            for (int i = 0; i < s.Length; i++)
            {
                char c = s[i];
                switch (c)
                {
                    case '"': sb.Append("\\\""); break;
                    case '\\': sb.Append("\\\\"); break;
                    case '\b': sb.Append("\\b"); break;
                    case '\f': sb.Append("\\f"); break;
                    case '\n': sb.Append("\\n"); break;
                    case '\r': sb.Append("\\r"); break;
                    case '\t': sb.Append("\\t"); break;
                    default:
                        if (c < 0x20)
                        {
                            sb.AppendFormat(CultureInfo.InvariantCulture, "\\u{0:x4}", (int)c);
                        }
                        else
                        {
                            sb.Append(c);
                        }
                        break;
                }
            }
            sb.Append('"');
        }
    }

    internal sealed class SmartInstallerForm : Form
    {
        private readonly SystemProfile _profile;
        private readonly string _manifestUrl;
        private readonly ManualResetEvent _onlineCheckDone = new ManualResetEvent(false);

        private Label _lblModeValue;
        private Label _lblStatus;
        private Label _lblDetail;
        private ProgressBar _progressBar;
        private Button _btnStart;
        private Button _btnRetry;
        private Button _btnCancel;

        private volatile bool _isBusy;
        private volatile bool _cancelRequested;
        private Thread _workerThread;
        private Thread _onlineCheckThread;

        public SmartInstallerForm(SystemProfile profile, string manifestUrl)
        {
            _profile = profile;
            _manifestUrl = manifestUrl;
            InitializeUi();
        }

        private void InitializeUi()
        {
            Text = "المثبّت الذكي — Labryo LIMS";
            RightToLeft = RightToLeft.Yes;
            RightToLeftLayout = true;
            FormBorderStyle = FormBorderStyle.FixedDialog;
            MaximizeBox = false;
            StartPosition = FormStartPosition.CenterScreen;
            ClientSize = new Size(580, 470);
            BackColor = Color.FromArgb(245, 248, 250);
            Font = CreateUiFont(9.5f, FontStyle.Regular);

            try
            {
                Icon embeddedIcon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
                if (embeddedIcon != null)
                {
                    Icon = embeddedIcon;
                }
            }
            catch
            {
                // Ignore if icon extraction fails
            }

            // 1. Header Banner (Panel uses physical X coordinates: icon on right, Arabic title to its left)
            Panel header = new Panel();
            header.Dock = DockStyle.Top;
            header.Height = 86;
            header.BackColor = Color.FromArgb(13, 76, 92);

            PictureBox iconBox = new PictureBox();
            iconBox.Size = new Size(48, 48);
            iconBox.Location = new Point(514, 19);
            iconBox.SizeMode = PictureBoxSizeMode.Zoom;
            iconBox.BackColor = Color.Transparent;
            try
            {
                if (Icon != null) iconBox.Image = Icon.ToBitmap();
            }
            catch { }

            Label lblTitle = new Label();
            lblTitle.Text = "المثبّت الذكي لنظام Labryo LIMS";
            lblTitle.Font = CreateUiFont(14f, FontStyle.Bold);
            lblTitle.ForeColor = Color.White;
            lblTitle.TextAlign = ContentAlignment.MiddleLeft;
            lblTitle.Location = new Point(16, 14);
            lblTitle.Size = new Size(486, 30);

            Label lblSubtitle = new Label();
            lblSubtitle.Text = "الكشف التلقائي لأفضل نسخة متوافقة مع جهازك (ويندوز 7 إلى 11)";
            lblSubtitle.Font = CreateUiFont(9.2f, FontStyle.Regular);
            lblSubtitle.ForeColor = Color.FromArgb(210, 236, 242);
            lblSubtitle.TextAlign = ContentAlignment.MiddleLeft;
            lblSubtitle.Location = new Point(16, 48);
            lblSubtitle.Size = new Size(486, 24);

            header.Controls.Add(iconBox);
            header.Controls.Add(lblTitle);
            header.Controls.Add(lblSubtitle);
            Controls.Add(header);

            // 2. System Diagnostics Card
            Panel sysCard = CreateCardPanel(new Point(20, 102), new Size(540, 134));
            Label lblSysHeader = new Label();
            lblSysHeader.Text = "معلومات الجهاز المكتشفة تلقائياً";
            lblSysHeader.Font = CreateUiFont(9.8f, FontStyle.Bold);
            lblSysHeader.ForeColor = Color.FromArgb(15, 65, 80);
            lblSysHeader.TextAlign = ContentAlignment.MiddleLeft;
            lblSysHeader.Location = new Point(14, 8);
            lblSysHeader.Size = new Size(512, 24);
            sysCard.Controls.Add(lblSysHeader);

            AddInfoRow(sysCard, "نظام التشغيل:", _profile.OsName, 38, Color.FromArgb(30, 41, 59));
            AddInfoRow(sysCard, "المعمارية:", _profile.Arch, 62, Color.FromArgb(30, 41, 59));
            AddInfoRow(sysCard, "الذاكرة العشوائية (RAM):",
                string.Format(CultureInfo.InvariantCulture, "{0:0.0} GB", _profile.TotalRamGb), 86, Color.FromArgb(30, 41, 59));

            Color diskColor = _profile.FreeDiskBytes < Constants.RecommendedMinFreeDiskBytes
                ? Color.FromArgb(185, 28, 28)
                : Color.FromArgb(22, 101, 52);
            AddInfoRow(sysCard, string.Format(CultureInfo.InvariantCulture, "المساحة الحرة ({0}):", _profile.SystemDrive.TrimEnd('\\')),
                string.Format(CultureInfo.InvariantCulture, "{0:0.0} GB", _profile.FreeDiskGb), 110, diskColor);

            Controls.Add(sysCard);

            // 3. Selected Edition & Mode Card
            Panel decisionCard = CreateCardPanel(new Point(20, 248), new Size(540, 92));
            decisionCard.BackColor = (_profile.Channel == Constants.ChannelModern)
                ? Color.FromArgb(236, 250, 245)
                : (_profile.Channel == Constants.ChannelWin7X64)
                    ? Color.FromArgb(239, 246, 255)
                    : Color.FromArgb(254, 249, 235);

            Label lblDecHeader = new Label();
            lblDecHeader.Text = "قرار التثبيت الذكي";
            lblDecHeader.Font = CreateUiFont(9.8f, FontStyle.Bold);
            lblDecHeader.ForeColor = Color.FromArgb(15, 65, 80);
            lblDecHeader.TextAlign = ContentAlignment.MiddleLeft;
            lblDecHeader.Location = new Point(14, 8);
            lblDecHeader.Size = new Size(512, 24);
            decisionCard.Controls.Add(lblDecHeader);

            string editionDetail = (_profile.Channel == Constants.ChannelModern)
                ? _profile.EditionLabel + " (Modern x64)"
                : (_profile.Channel == Constants.ChannelWin7X64)
                    ? _profile.EditionLabel + " (Win7/8 x64)"
                    : _profile.EditionLabel + " (Universal LTS 32-bit)";
            AddInfoRow(decisionCard, "النسخة المختارة:", editionDetail, 38, Color.FromArgb(13, 76, 92));

            string modeDetail = FormatModeDetail();
            _lblModeValue = AddInfoRow(decisionCard, "وضع التثبيت:", modeDetail, 64, Color.FromArgb(30, 64, 175));

            Controls.Add(decisionCard);

            // 4. Progress & Status Area
            _lblStatus = new Label();
            _lblStatus.Text = (_profile.Mode == "offline")
                ? "تم العثور على ملف محلي — جاري التحقق من توفر إصدار أحدث على الإنترنت..."
                : "جاري التحقق من أحدث إصدار رسمي على GitHub Releases...";
            _lblStatus.Font = CreateUiFont(9.5f, FontStyle.Bold);
            _lblStatus.ForeColor = Color.FromArgb(15, 23, 42);
            _lblStatus.Location = new Point(22, 352);
            _lblStatus.Size = new Size(536, 22);
            Controls.Add(_lblStatus);

            _progressBar = new ProgressBar();
            _progressBar.Location = new Point(20, 378);
            _progressBar.Size = new Size(540, 22);
            _progressBar.Minimum = 0;
            _progressBar.Maximum = 100;
            _progressBar.Style = ProgressBarStyle.Continuous;
            Controls.Add(_progressBar);

            _lblDetail = new Label();
            _lblDetail.Text = "اضغط على «بدء التثبيت الآن» للمتابعة.";
            _lblDetail.Font = CreateUiFont(8.8f, FontStyle.Regular);
            _lblDetail.ForeColor = Color.FromArgb(71, 85, 105);
            _lblDetail.Location = new Point(22, 404);
            _lblDetail.Size = new Size(536, 20);
            Controls.Add(_lblDetail);

            // 5. Action Buttons
            _btnStart = new Button();
            _btnStart.Text = "بدء التثبيت الآن";
            _btnStart.Font = CreateUiFont(9.8f, FontStyle.Bold);
            _btnStart.BackColor = Color.FromArgb(13, 122, 104);
            _btnStart.ForeColor = Color.White;
            _btnStart.FlatStyle = FlatStyle.Flat;
            _btnStart.FlatAppearance.BorderSize = 0;
            _btnStart.Size = new Size(160, 34);
            _btnStart.Location = new Point(20, 428);
            _btnStart.Click += OnStartClicked;
            Controls.Add(_btnStart);

            _btnRetry = new Button();
            _btnRetry.Text = "إعادة المحاولة";
            _btnRetry.Font = CreateUiFont(9.5f, FontStyle.Regular);
            _btnRetry.BackColor = Color.FromArgb(226, 232, 240);
            _btnRetry.ForeColor = Color.FromArgb(30, 41, 59);
            _btnRetry.FlatStyle = FlatStyle.Flat;
            _btnRetry.FlatAppearance.BorderColor = Color.FromArgb(148, 163, 184);
            _btnRetry.Size = new Size(125, 34);
            _btnRetry.Location = new Point(190, 428);
            _btnRetry.Enabled = false;
            _btnRetry.Click += OnStartClicked;
            Controls.Add(_btnRetry);

            _btnCancel = new Button();
            _btnCancel.Text = "إلغاء";
            _btnCancel.Font = CreateUiFont(9.5f, FontStyle.Regular);
            _btnCancel.BackColor = Color.White;
            _btnCancel.ForeColor = Color.FromArgb(185, 28, 28);
            _btnCancel.FlatStyle = FlatStyle.Flat;
            _btnCancel.FlatAppearance.BorderColor = Color.FromArgb(248, 113, 113);
            _btnCancel.Size = new Size(110, 34);
            _btnCancel.Location = new Point(450, 428);
            _btnCancel.Click += OnCancelClicked;
            Controls.Add(_btnCancel);

            Shown += OnFormShown;
            FormClosing += OnFormClosing;
        }

        private string FormatModeDetail()
        {
            if (_profile.Mode == "offline")
            {
                return _profile.ModeLabel + " — " + _profile.OfflineFileName;
            }
            if (!string.IsNullOrEmpty(_profile.OnlineVersion))
            {
                if (_profile.OnlinePreferredOverOffline && !string.IsNullOrEmpty(_profile.OfflineVersion))
                {
                    return string.Format(
                        CultureInfo.InvariantCulture,
                        "{0} — v{1} (أحدث من المحلي v{2})",
                        _profile.ModeLabel,
                        _profile.OnlineVersion,
                        _profile.OfflineVersion);
                }
                return string.Format(
                    CultureInfo.InvariantCulture,
                    "{0} — v{1} (GitHub Releases — SHA-256)",
                    _profile.ModeLabel,
                    _profile.OnlineVersion);
            }
            return _profile.ModeLabel + " (GitHub Releases — TLS 1.2 + SHA-256)";
        }

        private void OnFormShown(object sender, EventArgs e)
        {
            _onlineCheckThread = new Thread(CheckOnlineManifestInBackground);
            _onlineCheckThread.IsBackground = true;
            _onlineCheckThread.Start();
        }

        private void CheckOnlineManifestInBackground()
        {
            try
            {
                ChannelReleaseInfo online = OnlineReleaseClient.TryFetchChannelFromManifest(_manifestUrl, _profile.Channel, 6000);
                if (online != null)
                {
                    bool switchedToOnline = OnlineReleaseClient.ApplyOnlineManifestComparison(_profile, online);
                    UpdateDecisionFromOnlineCheckSafe(switchedToOnline, true);
                }
                else
                {
                    UpdateDecisionFromOnlineCheckSafe(false, false);
                }
            }
            catch
            {
                UpdateDecisionFromOnlineCheckSafe(false, false);
            }
            finally
            {
                try { _onlineCheckDone.Set(); } catch { }
            }
        }

        private void UpdateDecisionFromOnlineCheckSafe(bool switchedToOnline, bool onlineReachable)
        {
            if (IsDisposed || !IsHandleCreated) return;
            try
            {
                BeginInvoke((MethodInvoker)delegate
                {
                    if (IsDisposed) return;
                    if (_lblModeValue != null)
                    {
                        _lblModeValue.Text = FormatModeDetail();
                    }
                    if (_isBusy) return;

                    if (switchedToOnline)
                    {
                        _lblStatus.Text = string.Format(
                            CultureInfo.InvariantCulture,
                            "تم اكتشاف إصدار أحدث (v{0}) — سيتم تحميله بدل المحلي القديم (v{1}).",
                            _profile.OnlineVersion,
                            _profile.OfflineVersion ?? string.Empty);
                        _lblStatus.ForeColor = Color.FromArgb(22, 101, 52);
                    }
                    else if (_profile.Mode == "offline")
                    {
                        _lblStatus.Text = onlineReachable && !string.IsNullOrEmpty(_profile.OfflineVersion)
                            ? string.Format(CultureInfo.InvariantCulture, "الملف المحلي مطابق لأحدث إصدار (v{0}) — وضع بدون إنترنت.", _profile.OfflineVersion)
                            : Constants.OfflineFoundMessageAr;
                        _lblStatus.ForeColor = Color.FromArgb(15, 23, 42);
                    }
                    else if (onlineReachable && !string.IsNullOrEmpty(_profile.OnlineVersion))
                    {
                        _lblStatus.Text = string.Format(
                            CultureInfo.InvariantCulture,
                            "جاهز لتحميل أحدث إصدار (v{0}) والتحقق من سلامته عبر SHA-256.",
                            _profile.OnlineVersion);
                        _lblStatus.ForeColor = Color.FromArgb(15, 23, 42);
                    }
                    else
                    {
                        _lblStatus.Text = "جاهز لتحميل النسخة المناسبة والتحقق من سلامتها عبر بصمة SHA-256.";
                        _lblStatus.ForeColor = Color.FromArgb(15, 23, 42);
                    }
                });
            }
            catch { }
        }

        private static Panel CreateCardPanel(Point location, Size size)
        {
            Panel p = new Panel();
            p.Location = location;
            p.Size = size;
            p.BackColor = Color.White;
            p.BorderStyle = BorderStyle.FixedSingle;
            return p;
        }

        private static Label AddInfoRow(Panel parent, string labelText, string valueText, int y, Color valueColor)
        {
            Label lbl = new Label();
            lbl.Text = labelText;
            lbl.Font = CreateUiFont(9.2f, FontStyle.Bold);
            lbl.ForeColor = Color.FromArgb(71, 85, 105);
            lbl.TextAlign = ContentAlignment.MiddleLeft;
            lbl.Location = new Point(346, y);
            lbl.Size = new Size(180, 20);
            parent.Controls.Add(lbl);

            Label val = new Label();
            val.Text = valueText;
            val.Font = CreateUiFont(9.2f, FontStyle.Regular);
            val.ForeColor = valueColor;
            val.TextAlign = ContentAlignment.MiddleLeft;
            val.Location = new Point(14, y);
            val.Size = new Size(326, 20);
            val.AutoEllipsis = true;
            parent.Controls.Add(val);
            return val;
        }

        private static Font CreateUiFont(float size, FontStyle style)
        {
            try
            {
                return new Font("Segoe UI", size, style);
            }
            catch
            {
                return new Font("Tahoma", size, style);
            }
        }

        private void OnStartClicked(object sender, EventArgs e)
        {
            if (_isBusy) return;
            _isBusy = true;
            _cancelRequested = false;
            _btnStart.Enabled = false;
            _btnRetry.Enabled = false;
            _btnCancel.Text = "إلغاء التحميل";
            _progressBar.Value = 0;

            _workerThread = new Thread(RunInstallWorkflow);
            _workerThread.IsBackground = true;
            _workerThread.Start();
        }

        private void OnCancelClicked(object sender, EventArgs e)
        {
            if (_isBusy)
            {
                _cancelRequested = true;
                UpdateUiSafe("جاري إلغاء العملية...", string.Empty, _progressBar.Value, Color.FromArgb(180, 83, 9));
            }
            else
            {
                Close();
            }
        }

        private void OnFormClosing(object sender, FormClosingEventArgs e)
        {
            if (_isBusy)
            {
                _cancelRequested = true;
            }
        }

        private void RunInstallWorkflow()
        {
            try
            {
                if (!_onlineCheckDone.WaitOne(0))
                {
                    UpdateUiSafe("جاري التحقق من توفر إصدار أحدث على الإنترنت...", string.Empty, 5, Color.FromArgb(13, 76, 92));
                    _onlineCheckDone.WaitOne(6500);
                }

                if (_profile.Mode == "offline" && !string.IsNullOrEmpty(_profile.OfflineFile) && File.Exists(_profile.OfflineFile))
                {
                    UpdateUiSafe(Constants.OfflineFoundMessageAr, _profile.OfflineFileName, 15, Color.FromArgb(13, 76, 92));

                    if (!string.IsNullOrEmpty(_profile.OfflineSha256File) && File.Exists(_profile.OfflineSha256File))
                    {
                        UpdateUiSafe("جاري التحقق من سلامة ملف التثبيت المحلي (SHA-256)...", _profile.OfflineFileName, 20, Color.FromArgb(13, 76, 92));
                        HashVerifyResult verify = IntegrityVerifier.VerifyFileWithSidecar(
                            _profile.OfflineFile,
                            _profile.OfflineSha256File,
                            delegate(int pct)
                            {
                                UpdateUiSafe("جاري التحقق من بصمة SHA-256 للملف المحلي...",
                                    string.Format(CultureInfo.InvariantCulture, "{0}%", pct), pct, Color.FromArgb(13, 76, 92));
                            },
                            delegate { return _cancelRequested; });

                        if (!verify.Verified)
                        {
                            FailWorkflow(verify.ErrorMessage, "تم حظر التشغيل بسبب عدم تطابق بصمة التحقق الرقمية.");
                            return;
                        }
                    }

                    LaunchVerifiedInstaller(_profile.OfflineFile);
                    return;
                }

                // Online Mode (GitHub Releases with TLS 1.2 + SHA-256 Verification)
                DownloadOutcome dl = OnlineReleaseClient.DownloadAndVerify(
                    _manifestUrl,
                    _profile.Channel,
                    null,
                    true,
                    delegate(long downloaded, long total, int pct, double bps)
                    {
                        double dlMb = downloaded / (1024.0 * 1024.0);
                        double totalMb = total / (1024.0 * 1024.0);
                        double speedMb = bps / (1024.0 * 1024.0);
                        string detail = total > 0
                            ? string.Format(CultureInfo.InvariantCulture, "{0:0.0} / {1:0.0} MB ({2}%) — {3:0.1} MB/s", dlMb, totalMb, pct, speedMb)
                            : string.Format(CultureInfo.InvariantCulture, "{0:0.0} MB — {1:0.1} MB/s", dlMb, speedMb);
                        UpdateUiSafe("جاري تحميل ملف التثبيت الرسمي...", detail, pct, Color.FromArgb(13, 76, 92));
                    },
                    delegate(string statusText)
                    {
                        UpdateUiSafe(statusText, string.Empty, _progressBar.Value, Color.FromArgb(13, 76, 92));
                    },
                    delegate { return _cancelRequested; });

                if (!dl.Ok || !dl.Verified)
                {
                    FailWorkflow(dl.ErrorMessage ?? "فشل تحميل ملف التثبيت.", "يمكنك الضغط على «إعادة المحاولة» أو استخدام نسخة USB بدون إنترنت.");
                    return;
                }

                LaunchVerifiedInstaller(dl.SavedPath);
            }
            catch (Exception ex)
            {
                FailWorkflow("حدث خطأ غير متوقع: " + ex.Message, "اضغط على «إعادة المحاولة» للمتابعة.");
            }
        }

        private void LaunchVerifiedInstaller(string exePath)
        {
            UpdateUiSafe("تم التحقق بنجاح! جاري تشغيل معالج التثبيت الرسمي...", Path.GetFileName(exePath), 100, Color.FromArgb(22, 101, 52));
            try
            {
                ProcessStartInfo psi = new ProcessStartInfo();
                psi.FileName = exePath;
                psi.WorkingDirectory = Path.GetDirectoryName(exePath) ?? AppDomain.CurrentDomain.BaseDirectory;
                psi.UseShellExecute = true; // Enables Windows UAC elevation prompt for NSIS setup
                Process.Start(psi);

                FinishUiSafe(true);
            }
            catch (Exception ex)
            {
                FailWorkflow("تعذر تشغيل ملف التثبيت: " + ex.Message, "تأكد من الموافقة على صلاحيات المسؤول (UAC) ثم أعد المحاولة.");
            }
        }

        private void FailWorkflow(string statusMsg, string detailMsg)
        {
            UpdateUiSafe(statusMsg, detailMsg, 0, Color.FromArgb(185, 28, 28));
            FinishUiSafe(false);
        }

        private void UpdateUiSafe(string status, string detail, int progress, Color statusColor)
        {
            if (IsDisposed || !IsHandleCreated) return;
            try
            {
                BeginInvoke((MethodInvoker)delegate
                {
                    if (IsDisposed) return;
                    if (!string.IsNullOrEmpty(status))
                    {
                        _lblStatus.Text = status;
                        _lblStatus.ForeColor = statusColor;
                    }
                    if (detail != null)
                    {
                        _lblDetail.Text = detail;
                    }
                    int clamped = Math.Max(0, Math.Min(100, progress));
                    _progressBar.Value = clamped;
                });
            }
            catch { }
        }

        private void FinishUiSafe(bool succeeded)
        {
            if (IsDisposed || !IsHandleCreated) return;
            try
            {
                BeginInvoke((MethodInvoker)delegate
                {
                    if (IsDisposed) return;
                    _isBusy = false;
                    _btnCancel.Text = "إغلاق";
                    if (succeeded)
                    {
                        _btnStart.Enabled = false;
                        _btnRetry.Enabled = false;
                        _lblDetail.Text = "تم تشغيل معالج التثبيت بنجاح. يمكنك إغلاق هذه النافذة.";
                    }
                    else
                    {
                        _btnStart.Enabled = true;
                        _btnRetry.Enabled = true;
                    }
                });
            }
            catch { }
        }
    }

    internal static class Program
    {
        [STAThread]
        public static int Main(string[] args)
        {
            bool tls12Enabled = NativeWin32.ConfigureTls12();
            Dictionary<string, string> flags = ParseArgs(args);

            bool isInspect = flags.ContainsKey("inspect-json");
            bool isTestDecision = flags.ContainsKey("test-decision");
            bool isTestVerifyDownload = flags.ContainsKey("test-verify-download");
            bool isHelp = flags.ContainsKey("help") || flags.ContainsKey("h");

            string manifestUrl = flags.ContainsKey("manifest-url") && !string.IsNullOrEmpty(flags["manifest-url"])
                ? flags["manifest-url"]
                : Constants.DefaultManifestUrl;
            string usbDir = flags.ContainsKey("usb-dir") ? flags["usb-dir"] : null;
            string downloadDir = flags.ContainsKey("download-dir") ? flags["download-dir"] : null;

            if (isHelp || isInspect || isTestDecision || isTestVerifyDownload)
            {
                NativeWin32.EnsureConsoleAttachedForCli();
            }

            if (isHelp)
            {
                WriteUtf8Stdout(
                    "Labryo LIMS Smart Installer CLI Options:\n" +
                    "  --inspect-json [--usb-dir=<dir>] [--manifest-url=<url>] [--check-online]\n" +
                    "  --test-decision --os-major=<N> --os-minor=<N> [--os-build=<N>] --is64=<true|false> [--usb-dir=<dir>] [--verify-offline] [--check-online --manifest-url=<url>]\n" +
                    "  --test-verify-download --manifest-url=<url> [--os-major=<N> --os-minor=<N> --is64=<true|false>] [--download-dir=<dir>] [--no-cache]\n");
                return 0;
            }

            bool checkOnline = flags.ContainsKey("check-online");

            if (isInspect)
            {
                SystemProfile host = SystemInspector.DetectCurrentHost(usbDir);
                if (checkOnline)
                {
                    ChannelReleaseInfo online = OnlineReleaseClient.TryFetchChannelFromManifest(manifestUrl, host.Channel, 6000);
                    OnlineReleaseClient.ApplyOnlineManifestComparison(host, online);
                }
                Dictionary<string, object> payload = ProfileToDictionary(host, manifestUrl, tls12Enabled);
                WriteUtf8Stdout(MiniJson.Stringify(payload) + "\n");
                return 0;
            }

            if (isTestDecision)
            {
                int major = ParseIntFlag(flags, "os-major", 10);
                int minor = ParseIntFlag(flags, "os-minor", 0);
                int build = ParseIntFlag(flags, "os-build", major >= 10 ? 19045 : 7601);
                bool is64 = ParseBoolFlag(flags, "is64", true);

                SystemProfile sim = SystemInspector.BuildSimulatedProfile(major, minor, build, is64, usbDir);
                if (checkOnline)
                {
                    ChannelReleaseInfo online = OnlineReleaseClient.TryFetchChannelFromManifest(manifestUrl, sim.Channel, 6000);
                    OnlineReleaseClient.ApplyOnlineManifestComparison(sim, online);
                }
                Dictionary<string, object> payload = ProfileToDictionary(sim, manifestUrl, tls12Enabled);

                if (flags.ContainsKey("verify-offline") && !string.IsNullOrEmpty(sim.OfflineFile) && !string.IsNullOrEmpty(sim.OfflineSha256File))
                {
                    HashVerifyResult vr = IntegrityVerifier.VerifyFileWithSidecar(sim.OfflineFile, sim.OfflineSha256File, null, null);
                    payload["offlineHashVerified"] = vr.Verified;
                    payload["expectedSha256"] = vr.ExpectedSha256;
                    payload["actualSha256"] = vr.ActualSha256;
                    payload["offlineHashError"] = vr.ErrorMessage;
                    WriteUtf8Stdout(MiniJson.Stringify(payload) + "\n");
                    return vr.Verified ? 0 : 2;
                }

                WriteUtf8Stdout(MiniJson.Stringify(payload) + "\n");
                return 0;
            }

            if (isTestVerifyDownload)
            {
                string channel;
                if (flags.ContainsKey("os-major") || flags.ContainsKey("is64"))
                {
                    int major = ParseIntFlag(flags, "os-major", 10);
                    bool is64 = ParseBoolFlag(flags, "is64", true);
                    channel = SystemInspector.SelectChannel(major, is64);
                }
                else if (flags.ContainsKey("channel") && !string.IsNullOrEmpty(flags["channel"]))
                {
                    channel = flags["channel"].ToLowerInvariant();
                }
                else
                {
                    channel = SystemInspector.DetectCurrentHost(usbDir).Channel;
                }

                bool allowCache = !flags.ContainsKey("no-cache");
                DownloadOutcome outcome = OnlineReleaseClient.DownloadAndVerify(
                    manifestUrl,
                    channel,
                    downloadDir,
                    allowCache,
                    null,
                    null,
                    null);

                Dictionary<string, object> result = new Dictionary<string, object>();
                result["ok"] = outcome.Ok;
                result["verified"] = outcome.Verified;
                result["usedCache"] = outcome.UsedCache;
                result["errorCode"] = outcome.ErrorCode;
                result["error"] = outcome.ErrorMessage;
                result["channel"] = outcome.Channel;
                result["version"] = outcome.Version;
                result["filename"] = outcome.Filename;
                result["downloadUrl"] = outcome.DownloadUrl;
                result["savedPath"] = outcome.SavedPath;
                result["expectedSha256"] = outcome.ExpectedSha256;
                result["actualSha256"] = outcome.ActualSha256;
                result["sizeBytes"] = outcome.SizeBytes;
                result["tls12Enabled"] = tls12Enabled;

                WriteUtf8Stdout(MiniJson.Stringify(result) + "\n");
                if (outcome.Ok && outcome.Verified) return 0;
                return outcome.ErrorCode == "SHA256_MISMATCH" ? 2 : 1;
            }

            // Default: Launch Arabic RTL WinForms GUI
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            SystemProfile detected = SystemInspector.DetectCurrentHost(usbDir);
            Application.Run(new SmartInstallerForm(detected, manifestUrl));
            return 0;
        }

        private static void WriteUtf8Stdout(string text)
        {
            try
            {
                byte[] bytes = new UTF8Encoding(false).GetBytes(text);
                using (Stream stdout = Console.OpenStandardOutput())
                {
                    stdout.Write(bytes, 0, bytes.Length);
                    stdout.Flush();
                }
            }
            catch
            {
                Console.Write(text);
            }
        }

        private static Dictionary<string, object> ProfileToDictionary(SystemProfile p, string manifestUrl, bool tls12Enabled)
        {
            Dictionary<string, object> dict = new Dictionary<string, object>();
            dict["simulated"] = p.Simulated;
            dict["osMajor"] = p.OsMajor;
            dict["osMinor"] = p.OsMinor;
            dict["osBuild"] = p.OsBuild;
            dict["servicePack"] = p.ServicePack;
            dict["osName"] = p.OsName;
            dict["is64BitOS"] = p.Is64BitOS;
            dict["arch"] = p.Arch;
            dict["totalRamBytes"] = p.TotalRamBytes;
            dict["totalRamGb"] = p.TotalRamGb;
            dict["freeDiskBytes"] = p.FreeDiskBytes;
            dict["freeDiskGb"] = p.FreeDiskGb;
            dict["systemDrive"] = p.SystemDrive;
            dict["channel"] = p.Channel;
            dict["editionLabel"] = p.EditionLabel;
            dict["mode"] = p.Mode;
            dict["modeLabel"] = p.ModeLabel;
            dict["usbDir"] = p.UsbDir;
            dict["offlineFile"] = p.OfflineFile;
            dict["offlineFileName"] = p.OfflineFileName;
            dict["offlineVersion"] = p.OfflineVersion;
            dict["offlineSha256File"] = p.OfflineSha256File;
            dict["offlineCandidateCount"] = p.OfflineCandidateCount;
            dict["onlineVersion"] = p.OnlineVersion;
            dict["onlineFilename"] = p.OnlineFilename;
            dict["onlinePreferredOverOffline"] = p.OnlinePreferredOverOffline;
            dict["manifestUrl"] = manifestUrl;
            dict["tls12Enabled"] = tls12Enabled;
            return dict;
        }

        private static Dictionary<string, string> ParseArgs(string[] args)
        {
            Dictionary<string, string> map = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            if (args == null) return map;

            for (int i = 0; i < args.Length; i++)
            {
                string raw = args[i];
                if (string.IsNullOrEmpty(raw)) continue;
                if (!raw.StartsWith("-")) continue;

                string trimmed = raw.TrimStart('-');
                int eq = trimmed.IndexOf('=');
                if (eq > 0)
                {
                    string key = trimmed.Substring(0, eq).Trim();
                    string val = trimmed.Substring(eq + 1).Trim().Trim('"');
                    map[key] = val;
                }
                else
                {
                    string key = trimmed.Trim();
                    if (i + 1 < args.Length && !args[i + 1].StartsWith("-"))
                    {
                        map[key] = args[i + 1].Trim().Trim('"');
                        i++;
                    }
                    else
                    {
                        map[key] = "true";
                    }
                }
            }
            return map;
        }

        private static int ParseIntFlag(Dictionary<string, string> flags, string key, int defaultValue)
        {
            string val;
            int parsed;
            if (flags.TryGetValue(key, out val) && int.TryParse(val, NumberStyles.Integer, CultureInfo.InvariantCulture, out parsed))
            {
                return parsed;
            }
            return defaultValue;
        }

        private static bool ParseBoolFlag(Dictionary<string, string> flags, string key, bool defaultValue)
        {
            string val;
            if (flags.TryGetValue(key, out val) && !string.IsNullOrEmpty(val))
            {
                if (val == "1" || string.Equals(val, "true", StringComparison.OrdinalIgnoreCase) || string.Equals(val, "yes", StringComparison.OrdinalIgnoreCase))
                {
                    return true;
                }
                if (val == "0" || string.Equals(val, "false", StringComparison.OrdinalIgnoreCase) || string.Equals(val, "no", StringComparison.OrdinalIgnoreCase))
                {
                    return false;
                }
            }
            return defaultValue;
        }
    }
}
