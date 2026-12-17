using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Net.Sockets;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Windows.Forms;

namespace MeetPdfCollabLauncher
{
    internal static class Program
    {
        private static Process _serverProcess;
        private static IntPtr _jobHandle = IntPtr.Zero;
        private static StreamWriter _logWriter;
        private static int _port = 3000;
        private static string _stateFile;
        private static string _baseDataDir;
        private static NotifyIcon _trayIcon;
        private static Mutex _instanceMutex;

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern IntPtr CreateJobObject(IntPtr lpJobAttributes, string lpName);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool SetInformationJobObject(IntPtr hJob, int infoType, IntPtr lpJobObjectInfo, uint cbJobObjectInfoLength);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool AssignProcessToJobObject(IntPtr hJob, IntPtr hProcess);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool CloseHandle(IntPtr hObject);

        private const int JobObjectExtendedLimitInformation = 9;
        private const uint JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x00002000;

        [StructLayout(LayoutKind.Sequential)]
        private struct IO_COUNTERS
        {
            public ulong ReadOperationCount;
            public ulong WriteOperationCount;
            public ulong OtherOperationCount;
            public ulong ReadTransferCount;
            public ulong WriteTransferCount;
            public ulong OtherTransferCount;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct JOBOBJECT_BASIC_LIMIT_INFORMATION
        {
            public long PerProcessUserTimeLimit;
            public long PerJobUserTimeLimit;
            public uint LimitFlags;
            public UIntPtr MinimumWorkingSetSize;
            public UIntPtr MaximumWorkingSetSize;
            public uint ActiveProcessLimit;
            public UIntPtr Affinity;
            public uint PriorityClass;
            public uint SchedulingClass;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION
        {
            public JOBOBJECT_BASIC_LIMIT_INFORMATION BasicLimitInformation;
            public IO_COUNTERS IoInfo;
            public UIntPtr ProcessMemoryLimit;
            public UIntPtr JobMemoryLimit;
            public UIntPtr PeakProcessMemoryUsed;
            public UIntPtr PeakJobMemoryUsed;
        }

        [STAThread]
        private static void Main(string[] args)
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            string baseDataDir = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "MeetPdfCollab"
            );
            _baseDataDir = baseDataDir;

            if (args != null && args.Length > 0 && string.Equals(args[0], "--uninstall", StringComparison.OrdinalIgnoreCase))
            {
                RunUninstallCleanup(baseDataDir, false);
                return;
            }

            Directory.CreateDirectory(baseDataDir);
            _stateFile = Path.Combine(baseDataDir, "running-port.txt");

            bool createdNew;
            _instanceMutex = new Mutex(true, "Local\\MeetPdfCollabLauncherMutex", out createdNew);
            if (!createdNew)
            {
                int runningPort = WaitForRunningInstancePort(5000);
                if (runningPort > 0)
                {
                    OpenAppWindow("http://localhost:" + runningPort);
                }
                return;
            }

            // If a previously detached healthy instance is running, open a new window and exit
            int existingPort = CheckRunningInstance();
            if (existingPort > 0)
            {
                OpenAppWindow("http://localhost:" + existingPort);
                ReleaseMutexSafely();
                return;
            }

            try
            {
                string appDir = EnsureExtractedBundle(baseDataDir);
                CleanupOldAppDirs(baseDataDir, appDir);
                _port = PickAvailablePort(3000);

                StartNextServer(appDir, baseDataDir, _port);
                if (!WaitForServerReady(_port, 20000))
                {
                    MessageBox.Show(
                        "Meet PDF Collab server failed to start in time.\nCheck log at:\n" +
                        Path.Combine(baseDataDir, "server.log"),
                        "Meet PDF Collab",
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Error
                    );
                    StopServer();
                    ReleaseMutexSafely();
                    return;
                }

                File.WriteAllText(_stateFile, _port.ToString(), Encoding.UTF8);
                OpenAppWindow("http://localhost:" + _port);
                RunTrayLoop();
            }
            catch (Exception ex)
            {
                MessageBox.Show(
                    "Could not launch Meet PDF Collab:\n\n" + ex.Message,
                    "Meet PDF Collab",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error
                );
                StopServer();
            }
            finally
            {
                ReleaseMutexSafely();
            }
        }

        private static int WaitForRunningInstancePort(int timeoutMs)
        {
            Stopwatch sw = Stopwatch.StartNew();
            while (sw.ElapsedMilliseconds < timeoutMs)
            {
                int port = CheckRunningInstance();
                if (port > 0) return port;
                Thread.Sleep(200);
            }
            return 0;
        }

        private static int CheckRunningInstance()
        {
            try
            {
                if (!File.Exists(_stateFile)) return 0;
                int port;
                if (!int.TryParse(File.ReadAllText(_stateFile).Trim(), out port)) return 0;
                if (IsMeetHealthReady(port, 800)) return port;
            }
            catch
            {
                // Stale state file
            }
            return 0;
        }

        private static string EnsureExtractedBundle(string baseDataDir)
        {
            Assembly asm = Assembly.GetExecutingAssembly();
            using (Stream resStream = asm.GetManifestResourceStream("app-bundle.zip"))
            {
                if (resStream == null)
                {
                    throw new InvalidOperationException("Embedded app-bundle.zip resource is missing.");
                }

                string hash;
                using (SHA256 sha = SHA256.Create())
                {
                    byte[] hashBytes = sha.ComputeHash(resStream);
                    hash = BitConverter.ToString(hashBytes).Replace("-", "").Substring(0, 12).ToLowerInvariant();
                }

                string appDir = Path.Combine(baseDataDir, "app-" + hash);
                string marker = Path.Combine(appDir, ".extracted.ok");
                if (File.Exists(marker))
                {
                    return appDir;
                }

                string tempDir = Path.Combine(baseDataDir, "tmp-" + Guid.NewGuid().ToString("N"));
                Directory.CreateDirectory(tempDir);

                resStream.Position = 0;
                using (ZipArchive archive = new ZipArchive(resStream, ZipArchiveMode.Read))
                {
                    archive.ExtractToDirectory(tempDir);
                }

                if (Directory.Exists(appDir))
                {
                    Directory.Delete(appDir, true);
                }
                Directory.Move(tempDir, appDir);
                File.WriteAllText(marker, DateTime.UtcNow.ToString("o"));
                return appDir;
            }
        }

        private static int PickAvailablePort(int preferred)
        {
            if (IsPortFree(preferred)) return preferred;
            TcpListener listener = new TcpListener(IPAddress.Loopback, 0);
            listener.Start();
            int freePort = ((IPEndPoint)listener.LocalEndpoint).Port;
            listener.Stop();
            return freePort;
        }

        private static bool IsPortFree(int port)
        {
            TcpListener listener = null;
            try
            {
                listener = new TcpListener(IPAddress.Loopback, port);
                listener.Start();
                return true;
            }
            catch
            {
                return false;
            }
            finally
            {
                if (listener != null)
                {
                    try { listener.Stop(); } catch { }
                }
            }
        }

        private static void StartNextServer(string appDir, string baseDataDir, int port)
        {
            string nodeExe = Path.Combine(appDir, "node.exe");
            string serverJs = Path.Combine(appDir, "server.js");
            if (!File.Exists(nodeExe) || !File.Exists(serverJs))
            {
                throw new FileNotFoundException("Bundled server runtime not found in " + appDir);
            }

            ProcessStartInfo psi = new ProcessStartInfo
            {
                FileName = nodeExe,
                Arguments = "\"" + serverJs + "\"",
                WorkingDirectory = appDir,
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true
            };

            // Bind localhost by default for security; users can override HOSTNAME in .env.local
            psi.EnvironmentVariables["PORT"] = port.ToString();
            psi.EnvironmentVariables["HOSTNAME"] = "127.0.0.1";
            psi.EnvironmentVariables["NODE_ENV"] = "production";

            // Load optional .env.local placed next to the EXE (for LiveKit Cloud keys, etc.)
            string exeDir = AppDomain.CurrentDomain.BaseDirectory;
            string envFile = Path.Combine(exeDir, ".env.local");
            if (File.Exists(envFile))
            {
                foreach (string rawLine in File.ReadAllLines(envFile))
                {
                    string line = rawLine.Trim();
                    if (string.IsNullOrEmpty(line) || line.StartsWith("#")) continue;
                    int eq = line.IndexOf('=');
                    if (eq <= 0) continue;
                    string key = line.Substring(0, eq).Trim();
                    string val = line.Substring(eq + 1).Trim().Trim('"');
                    psi.EnvironmentVariables[key] = val;
                }
            }

            string logPath = Path.Combine(baseDataDir, "server.log");
            RotateLogIfTooLarge(logPath, 2 * 1024 * 1024);
            _logWriter = new StreamWriter(logPath, false, Encoding.UTF8) { AutoFlush = true };

            _serverProcess = new Process { StartInfo = psi, EnableRaisingEvents = true };
            _serverProcess.OutputDataReceived += (s, e) => { if (e.Data != null && _logWriter != null) try { _logWriter.WriteLine(e.Data); } catch { } };
            _serverProcess.ErrorDataReceived += (s, e) => { if (e.Data != null && _logWriter != null) try { _logWriter.WriteLine("[ERR] " + e.Data); } catch { } };

            _serverProcess.Start();
            AttachKillOnCloseJob(_serverProcess);
            _serverProcess.BeginOutputReadLine();
            _serverProcess.BeginErrorReadLine();
        }

        private static void CleanupOldAppDirs(string baseDataDir, string activeAppDir)
        {
            try
            {
                foreach (string dir in Directory.GetDirectories(baseDataDir, "app-*"))
                {
                    if (string.Equals(Path.GetFullPath(dir), Path.GetFullPath(activeAppDir), StringComparison.OrdinalIgnoreCase))
                    {
                        continue;
                    }
                    try { Directory.Delete(dir, true); } catch { }
                }
                foreach (string tmp in Directory.GetDirectories(baseDataDir, "tmp-*"))
                {
                    try { Directory.Delete(tmp, true); } catch { }
                }
            }
            catch { }
        }

        private static void RotateLogIfTooLarge(string logPath, long maxBytes)
        {
            try
            {
                if (File.Exists(logPath) && new FileInfo(logPath).Length > maxBytes)
                {
                    string prev = logPath + ".prev";
                    if (File.Exists(prev)) File.Delete(prev);
                    File.Move(logPath, prev);
                }
            }
            catch { }
        }

        private static void AttachKillOnCloseJob(Process proc)
        {
            try
            {
                _jobHandle = CreateJobObject(IntPtr.Zero, null);
                if (_jobHandle == IntPtr.Zero) return;

                JOBOBJECT_EXTENDED_LIMIT_INFORMATION info = new JOBOBJECT_EXTENDED_LIMIT_INFORMATION();
                info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;

                int size = Marshal.SizeOf(typeof(JOBOBJECT_EXTENDED_LIMIT_INFORMATION));
                IntPtr ptr = Marshal.AllocHGlobal(size);
                try
                {
                    Marshal.StructureToPtr(info, ptr, false);
                    if (SetInformationJobObject(_jobHandle, JobObjectExtendedLimitInformation, ptr, (uint)size))
                    {
                        AssignProcessToJobObject(_jobHandle, proc.Handle);
                    }
                }
                finally
                {
                    Marshal.FreeHGlobal(ptr);
                }
            }
            catch { }
        }

        private static void RunUninstallCleanup(string baseDataDir, bool showDialog)
        {
            StopServer();
            ReleaseMutexSafely();
            try
            {
                foreach (Process p in Process.GetProcessesByName("node"))
                {
                    try
                    {
                        if (p.MainModule != null && p.MainModule.FileName.IndexOf("MeetPdfCollab", StringComparison.OrdinalIgnoreCase) >= 0)
                        {
                            p.Kill();
                            p.WaitForExit(3000);
                        }
                    }
                    catch { }
                }
            }
            catch { }

            try
            {
                if (Directory.Exists(baseDataDir))
                {
                    Directory.Delete(baseDataDir, true);
                }
            }
            catch { }

            if (showDialog)
            {
                MessageBox.Show(
                    "Meet PDF Collab local runtime and cache files were removed from:\n" + baseDataDir +
                    "\n\nYou may now delete this executable.",
                    "Meet PDF Collab Uninstall",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Information
                );
            }
        }

        private static bool WaitForServerReady(int port, int timeoutMs)
        {
            Stopwatch sw = Stopwatch.StartNew();
            while (sw.ElapsedMilliseconds < timeoutMs)
            {
                if (_serverProcess != null && _serverProcess.HasExited) return false;
                if (IsMeetHealthReady(port, 800)) return true;
                Thread.Sleep(200);
            }
            return false;
        }

        private static bool IsMeetHealthReady(int port, int timeoutMs)
        {
            try
            {
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + port + "/api/health");
                req.Method = "GET";
                req.Timeout = timeoutMs;
                using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
                {
                    if ((int)resp.StatusCode != 200) return false;
                    using (StreamReader reader = new StreamReader(resp.GetResponseStream(), Encoding.UTF8))
                    {
                        string body = reader.ReadToEnd();
                        return body.IndexOf("meet-pdf-collab", StringComparison.Ordinal) >= 0;
                    }
                }
            }
            catch
            {
                return false;
            }
        }

        private static void OpenAppWindow(string url)
        {
            string[] candidates = new[]
            {
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), @"Google\Chrome\Application\chrome.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), @"Google\Chrome\Application\chrome.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), @"Microsoft\Edge\Application\msedge.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), @"Microsoft\Edge\Application\msedge.exe")
            };

            foreach (string browser in candidates)
            {
                if (File.Exists(browser))
                {
                    Process.Start(new ProcessStartInfo
                    {
                        FileName = browser,
                        Arguments = "--app=\"" + url + "\" --window-size=1280,820",
                        UseShellExecute = false
                    });
                    return;
                }
            }

            Process.Start(new ProcessStartInfo { FileName = url, UseShellExecute = true });
        }

        private static void RunTrayLoop()
        {
            ContextMenu menu = new ContextMenu();
            menu.MenuItems.Add("Open Meet PDF Collab", (s, e) => OpenAppWindow("http://localhost:" + _port));
            menu.MenuItems.Add("Copy Local URL (localhost:" + _port + ")", (s, e) =>
            {
                try { Clipboard.SetText("http://localhost:" + _port); } catch { }
            });
            menu.MenuItems.Add("-");
            menu.MenuItems.Add("Uninstall / Clean Local Data", (s, e) =>
            {
                DialogResult res = MessageBox.Show(
                    "Stop the server and remove extracted app cache from AppData?",
                    "Meet PDF Collab",
                    MessageBoxButtons.YesNo,
                    MessageBoxIcon.Question
                );
                if (res == DialogResult.Yes)
                {
                    RunUninstallCleanup(_baseDataDir, true);
                    Application.Exit();
                }
            });
            menu.MenuItems.Add("Stop Server & Exit", (s, e) =>
            {
                StopServer();
                Application.Exit();
            });

            _trayIcon = new NotifyIcon
            {
                Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath),
                Text = "Meet PDF Collab (localhost:" + _port + ")",
                ContextMenu = menu,
                Visible = true
            };
            _trayIcon.DoubleClick += (s, e) => OpenAppWindow("http://localhost:" + _port);
            _trayIcon.ShowBalloonTip(
                2500,
                "Meet PDF Collab is running",
                "Local meeting server ready on http://localhost:" + _port,
                ToolTipIcon.Info
            );

            Application.ApplicationExit += (s, e) => StopServer();
            Application.Run();
        }

        private static void StopServer()
        {
            try
            {
                if (_trayIcon != null)
                {
                    _trayIcon.Visible = false;
                    _trayIcon.Dispose();
                    _trayIcon = null;
                }
            }
            catch { }

            try
            {
                if (!string.IsNullOrEmpty(_stateFile) && File.Exists(_stateFile))
                {
                    File.Delete(_stateFile);
                }
            }
            catch { }

            try
            {
                if (_serverProcess != null && !_serverProcess.HasExited)
                {
                    _serverProcess.Kill();
                }
            }
            catch { }

            try
            {
                if (_jobHandle != IntPtr.Zero)
                {
                    CloseHandle(_jobHandle);
                    _jobHandle = IntPtr.Zero;
                }
            }
            catch { }

            try
            {
                if (_logWriter != null)
                {
                    _logWriter.Dispose();
                    _logWriter = null;
                }
            }
            catch { }
        }

        private static void ReleaseMutexSafely()
        {
            try
            {
                if (_instanceMutex != null)
                {
                    _instanceMutex.ReleaseMutex();
                    _instanceMutex.Dispose();
                    _instanceMutex = null;
                }
            }
            catch { }
        }
    }
}
