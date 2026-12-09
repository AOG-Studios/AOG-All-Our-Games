using System.Drawing;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;
using SteamKit2;
using SteamKit2.Authentication;

internal sealed record SteamLoginResult(string SteamId, string AccountName, string RefreshToken);

internal sealed class SteamLoginForm : Form
{
    private readonly SteamClient _client = new();
    private readonly CallbackManager _callbacks;
    private readonly SteamUser _user;
    private readonly Panel _loginPanel = new();
    private readonly Panel _guardPanel = new();
    private readonly TextBox _username = new();
    private readonly TextBox _password = new();
    private readonly TextBox _guardCode = new();
    private readonly Panel _footer = new();
    private readonly Label _status = new();
    private readonly Label _loginError = new();
    private readonly Label _guardTitle = new();
    private readonly Label _guardMessage = new();
    private readonly Button _continue = new();
    private readonly Button _guardContinue = new();
    private readonly Button _guardCancel = new();
    private readonly PictureBox _steamLogo = new();
    private readonly Icon? _aogIcon;
    private readonly Icon? _steamIcon;
    private TaskCompletionSource<string>? _guardCodeRequest;
    private TaskCompletionSource<bool>? _deviceConfirmationRequest;
    private string? _submittedUsername;
    private string? _submittedPassword;
    private string? _refreshToken;
    private volatile bool _closing;
    private int _connected;
    private int _connectionStarted;
    private int _callbackLoopStarted;
    private int _credentialsSubmitted;
    private int _authenticationStarted;

    public SteamLoginResult? Result { get; private set; }

    public void DisconnectSteamClient()
    {
        try
        {
            Task.Run(_client.Disconnect).GetAwaiter().GetResult();
        }
        catch (Exception exception)
        {
            Console.Error.WriteLine($"Steam login connection cleanup failed: {exception}");
        }
    }

    public SteamLoginForm()
    {
        _callbacks = new CallbackManager(_client);
        _user = _client.GetHandler<SteamUser>()
            ?? throw new InvalidOperationException("SteamKit did not provide the Steam user handler.");
        _aogIcon = TryLoadAogIcon();
        _steamIcon = TryLoadSteamIcon();
        InitializeWindow();

        _callbacks.Subscribe<SteamClient.ConnectedCallback>(connected =>
        {
            Volatile.Write(ref _connected, 1);
            SetStatus("Connected to Steam. Enter your account details.");
            Program.Emit("status", new { message = "Sign-in ready" });
            if (Volatile.Read(ref _credentialsSubmitted) == 1)
            {
                _ = AuthenticateAsync();
            }
        });

        _callbacks.Subscribe<SteamUser.LoggedOnCallback>(OnLoggedOn);
        _callbacks.Subscribe<SteamClient.DisconnectedCallback>(_ =>
        {
            Volatile.Write(ref _connected, 0);
            Volatile.Write(ref _connectionStarted, 0);
            if (!_closing && Result is null)
            {
                ResetLogin("Steam disconnected. Check your connection and try again.");
            }
        });

        Shown += (_, _) =>
        {
            SetDarkTitleBar();
            StartSteamConnection();
        };
        FormClosing += (_, _) =>
        {
            _closing = true;
            _guardCodeRequest?.TrySetCanceled();
            _deviceConfirmationRequest?.TrySetCanceled();
        };
        FormClosed += (_, _) =>
        {
            _steamLogo.Image?.Dispose();
            _aogIcon?.Dispose();
            _steamIcon?.Dispose();
        };
    }

    private void InitializeWindow()
    {
        Text = "Connect Steam to AOG";
        StartPosition = FormStartPosition.CenterScreen;
        FormBorderStyle = FormBorderStyle.FixedDialog;
        MaximizeBox = false;
        MinimizeBox = false;
        ShowInTaskbar = true;
        ClientSize = new Size(560, 460);
        BackColor = Color.FromArgb(26, 26, 32);
        ForeColor = Color.FromArgb(244, 244, 246);
        Font = new Font("Segoe UI", 9F, FontStyle.Regular, GraphicsUnit.Point);

        if (_aogIcon is not null)
        {
            Icon = _aogIcon;
        }
        if (_steamIcon is not null)
        {
            _steamLogo.Image = _steamIcon.ToBitmap();
        }

        var header = new Panel
        {
            Dock = DockStyle.Top,
            Height = 76,
            BackColor = Color.FromArgb(34, 34, 41),
            Padding = new Padding(30, 0, 20, 0),
        };
        _steamLogo.SetBounds(30, 20, 36, 36);
        _steamLogo.SizeMode = PictureBoxSizeMode.Zoom;
        var title = new Label
        {
            AutoSize = true,
            Location = new Point(80, 17),
            Font = new Font(Font.FontFamily, 11F, FontStyle.Bold, GraphicsUnit.Point),
            ForeColor = Color.FromArgb(242, 243, 245),
            Text = "Connect Steam to AOG",
        };
        var subtitle = new Label
        {
            AutoSize = true,
            Location = new Point(80, 42),
            ForeColor = Color.FromArgb(184, 184, 192),
            Text = "Sign in to sync your library",
        };
        header.Controls.AddRange([_steamLogo, title, subtitle]);

        _loginPanel.Dock = DockStyle.Fill;
        _loginPanel.Padding = new Padding(30, 18, 30, 16);
        _loginPanel.BackColor = BackColor;
        var introduction = new Label
        {
            AutoSize = false,
            Location = new Point(30, 16),
            Size = new Size(500, 32),
            ForeColor = Color.FromArgb(184, 184, 192),
            Text = "Your account is authenticated by Steam. AOG never stores your password.",
        };
        var usernameLabel = CreateFieldLabel("Steam username", 30, 45);
        _username.SetBounds(30, 72, 500, 38);
        StyleTextBox(_username);
        var passwordLabel = CreateFieldLabel("Password", 30, 106);
        _password.SetBounds(30, 133, 500, 38);
        _password.UseSystemPasswordChar = true;
        StyleTextBox(_password);
        _loginError.SetBounds(30, 178, 500, 38);
        _loginError.ForeColor = Color.FromArgb(225, 160, 148);
        _loginError.Visible = false;
        _status.SetBounds(30, 221, 500, 30);
        _status.ForeColor = Color.FromArgb(184, 184, 192);
        _status.Text = "Connecting to Steam…";
        _continue.Text = "Continue";
        _continue.SetBounds(426, 263, 104, 38);
        StylePrimaryButton(_continue);
        _continue.Click += (_, _) => SubmitCredentials();
        _password.KeyDown += (_, eventArgs) =>
        {
            if (eventArgs.KeyCode == Keys.Enter)
            {
                eventArgs.SuppressKeyPress = true;
                SubmitCredentials();
            }
        };
        _loginPanel.Controls.AddRange(
        [
            introduction,
            usernameLabel,
            _username,
            passwordLabel,
            _password,
            _loginError,
            _status,
            _continue,
        ]);

        _guardPanel.Dock = DockStyle.Fill;
        _guardPanel.Padding = new Padding(30, 29, 30, 18);
        _guardPanel.BackColor = BackColor;
        _guardTitle.SetBounds(30, 31, 500, 26);
        _guardTitle.Font = new Font(Font, FontStyle.Bold);
        _guardTitle.ForeColor = Color.FromArgb(244, 244, 246);
        _guardMessage.SetBounds(30, 70, 500, 66);
        _guardMessage.ForeColor = Color.FromArgb(184, 184, 192);
        _guardMessage.Text = "Enter the Steam Guard code to continue.";
        _guardCode.SetBounds(30, 153, 500, 38);
        StyleTextBox(_guardCode);
        _guardCode.KeyDown += (_, eventArgs) =>
        {
            if (eventArgs.KeyCode == Keys.Enter)
            {
                eventArgs.SuppressKeyPress = true;
                SubmitGuardCode();
            }
        };
        _guardContinue.Text = "Continue";
        _guardContinue.SetBounds(426, 211, 104, 38);
        StylePrimaryButton(_guardContinue);
        _guardContinue.Click += (_, _) =>
        {
            if (_deviceConfirmationRequest is not null)
            {
                SubmitDeviceConfirmation();
            }
            else
            {
                SubmitGuardCode();
            }
        };
        _guardCancel.Text = "Back";
        _guardCancel.SetBounds(332, 211, 84, 38);
        StyleSecondaryButton(_guardCancel);
        _guardCancel.Click += (_, _) => CancelGuardCode();
        _guardPanel.Controls.AddRange([_guardTitle, _guardMessage, _guardCode, _guardCancel, _guardContinue]);
        _guardPanel.Visible = false;

        _footer.Dock = DockStyle.Bottom;
        _footer.Height = 65;
        _footer.BackColor = Color.FromArgb(34, 34, 41);
        _footer.Padding = new Padding(30, 0, 30, 0);
        var forgotPassword = new LinkLabel
        {
            AutoSize = true,
            Text = "Forgot your password?",
            LinkColor = Color.FromArgb(184, 184, 192),
            ActiveLinkColor = Color.FromArgb(244, 244, 246),
            Location = new Point(30, 24),
        };
        forgotPassword.LinkClicked += (_, _) =>
        {
            System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(
                "https://help.steampowered.com/"
            ) { UseShellExecute = true });
        };
        _footer.Controls.Add(forgotPassword);

        Controls.Add(_loginPanel);
        Controls.Add(_guardPanel);
        Controls.Add(_footer);
        Controls.Add(header);
        AcceptButton = _continue;
    }

    private void StartSteamConnection()
    {
        if (Interlocked.Exchange(ref _connectionStarted, 1) == 1)
        {
            return;
        }

        Program.Emit("status", new { message = "Connecting to Steam…" });
        if (Interlocked.Exchange(ref _callbackLoopStarted, 1) == 0)
        {
            var callbackThread = new Thread(ProcessCallbacks)
            {
                IsBackground = true,
                Name = "AOG Steam callbacks",
            };
            callbackThread.Start();
        }

        try
        {
            _client.Connect();
        }
        catch (Exception exception)
        {
            Volatile.Write(ref _connectionStarted, 0);
            ResetLogin(DescribeLoginError(exception));
        }
    }

    private void ProcessCallbacks()
    {
        try
        {
            while (!_closing)
            {
                _callbacks.RunWaitCallbacks(TimeSpan.FromMilliseconds(300));
            }
        }
        catch (Exception exception)
        {
            if (!_closing)
            {
                Volatile.Write(ref _connected, 0);
                Volatile.Write(ref _connectionStarted, 0);
                ResetLogin(DescribeLoginError(exception));
            }
        }
    }

    private void SubmitCredentials()
    {
        if (Volatile.Read(ref _authenticationStarted) == 1)
        {
            return;
        }

        var username = _username.Text.Trim();
        var password = _password.Text;
        if (string.IsNullOrWhiteSpace(username) || string.IsNullOrEmpty(password))
        {
            ResetLogin("Enter both your Steam username and password.");
            return;
        }

        _submittedUsername = username;
        _submittedPassword = password;
        _password.Clear();
        _loginError.Visible = false;
        _continue.Enabled = false;
        Volatile.Write(ref _credentialsSubmitted, 1);
        SetStatus(Volatile.Read(ref _connected) == 1
            ? "Starting secure Steam sign-in…"
            : "Connecting to Steam…");

        if (Volatile.Read(ref _connected) == 1)
        {
            _ = AuthenticateAsync();
        }
        else
        {
            StartSteamConnection();
        }
    }

    private async Task AuthenticateAsync()
    {
        if (Interlocked.Exchange(ref _authenticationStarted, 1) == 1)
        {
            return;
        }

        var username = _submittedUsername;
        var password = _submittedPassword;
        _submittedPassword = null;
        if (string.IsNullOrWhiteSpace(username) || string.IsNullOrEmpty(password))
        {
            ResetLogin("Enter both your Steam username and password.");
            return;
        }

        var details = new AuthSessionDetails
        {
            Username = username,
            Password = password,
            IsPersistentSession = true,
            DeviceFriendlyName = "AOG",
            Authenticator = new SteamFormAuthenticator(this),
        };

        try
        {
            Program.Emit("status", new { message = "Verifying Steam account…" });
            SetStatus("Verifying Steam account…");
            var session = await _client.Authentication
                .BeginAuthSessionViaCredentialsAsync(details)
                .ConfigureAwait(false);
            details.Password = null;
            password = string.Empty;

            var authentication = await session.PollingWaitForResultAsync().ConfigureAwait(false);
            _submittedUsername = authentication.AccountName;
            _refreshToken = authentication.RefreshToken;
            SetStatus("Completing Steam sign-in…");
            _user.LogOn(new SteamUser.LogOnDetails
            {
                Username = authentication.AccountName,
                AccessToken = authentication.RefreshToken,
                LoginID = Program.CreateSteamLoginId(),
            });
        }
        catch (Exception exception)
        {
            details.Password = null;
            password = string.Empty;
            ResetLogin(DescribeLoginError(exception));
        }
    }

    private void OnLoggedOn(SteamUser.LoggedOnCallback callback)
    {
        if (callback.Result != EResult.OK)
        {
            ResetLogin($"Steam rejected the sign-in ({callback.Result}). Check your details and try again.");
            return;
        }

        var steamId = _client.SteamID?.ConvertToUInt64().ToString();
        if (string.IsNullOrWhiteSpace(steamId) ||
            string.IsNullOrWhiteSpace(_submittedUsername) ||
            string.IsNullOrWhiteSpace(_refreshToken))
        {
            ResetLogin("Steam did not return a complete account session. Try again.");
            return;
        }

        Result = new SteamLoginResult(steamId, _submittedUsername, _refreshToken);
        _refreshToken = null;
        Program.Emit("status", new { message = "Steam sign-in approved. Preparing your library…" });
        OnUi(() =>
        {
            DialogResult = DialogResult.OK;
            Close();
        });
    }

    private Task<string> RequestGuardCodeAsync(string title, string message, bool incorrect)
    {
        var request = new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
        OnUi(() =>
        {
            ClientSize = new Size(560, 400);
            _footer.Visible = false;
            _guardCodeRequest?.TrySetCanceled();
            _guardCodeRequest = request;
            _loginPanel.Visible = false;
            _guardPanel.Visible = true;
            _guardTitle.Text = title;
            _guardMessage.Text = incorrect
                ? "That code was not accepted. Enter a new code and try again."
                : message;
            _guardCode.Clear();
            _guardCancel.Text = "Back";
            _guardCancel.SetBounds(332, 211, 84, 38);
            _guardCode.Visible = true;
            _guardContinue.Visible = true;
            _guardCancel.Visible = true;
            _guardCode.Focus();
            SetStatus("Waiting for Steam Guard code…");
        });
        Program.Emit("status", new { message = "Steam Guard verification is required." });
        return request.Task;
    }

    private Task<bool> WaitForDeviceConfirmationAsync()
    {
        var request = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        OnUi(() =>
        {
            ClientSize = new Size(560, 430);
            _footer.Visible = false;
            _loginPanel.Visible = false;
            _guardPanel.Visible = true;
            _deviceConfirmationRequest?.TrySetResult(false);
            _deviceConfirmationRequest = request;
            _guardTitle.Text = "Approve Steam sign-in";
            _guardMessage.SetBounds(30, 70, 500, 120);
            _guardMessage.Text =
                "Approve this sign-in in Steam Mobile.\n\n" +
                "If unavailable, go back and use a code instead.\n\n" +
                "Select Continue after approval.";
            _guardCode.Visible = false;
            _guardContinue.Text = "Continue";
            _guardContinue.SetBounds(426, 245, 104, 38);
            _guardContinue.Visible = true;
            _guardCancel.Text = "Cancel";
            _guardCancel.SetBounds(332, 245, 84, 38);
            _guardCancel.Visible = true;
            SetStatus("Approve in Steam Mobile, then continue.");
        });
        Program.Emit("status", new { message = "Approve in Steam Mobile." });
        return request.Task;
    }

    private void SubmitDeviceConfirmation()
    {
        var request = _deviceConfirmationRequest;
        if (request is null)
        {
            return;
        }

        _deviceConfirmationRequest = null;
        _guardContinue.Enabled = false;
        _guardCancel.Enabled = false;
        SetStatus("Checking Steam Guard approval…");
        request.TrySetResult(true);
    }

    private void SubmitGuardCode()
    {
        var code = _guardCode.Text.Trim();
        if (string.IsNullOrWhiteSpace(code))
        {
            _guardMessage.Text = "Enter the code from your Steam email or mobile authenticator.";
            return;
        }

        var request = _guardCodeRequest;
        _guardCodeRequest = null;
        _guardCode.Clear();
        _guardPanel.Visible = false;
        SetStatus("Verifying Steam Guard code…");
        request?.TrySetResult(code);
    }

    private void CancelGuardCode()
    {
        var confirmation = _deviceConfirmationRequest;
        if (confirmation is not null)
        {
            _deviceConfirmationRequest = null;
            confirmation.TrySetResult(false);
            DialogResult = DialogResult.Cancel;
            Close();
            return;
        }

        if (_guardCodeRequest is null)
        {
            DialogResult = DialogResult.Cancel;
            Close();
            return;
        }

        _guardCodeRequest?.TrySetCanceled();
        _guardCodeRequest = null;
        _deviceConfirmationRequest?.TrySetResult(false);
        _deviceConfirmationRequest = null;
        ResetLogin("Steam Guard sign-in was cancelled.");
    }

    private void ResetLogin(string message)
    {
        _guardCodeRequest?.TrySetCanceled();
        _guardCodeRequest = null;
        _submittedPassword = null;
        _refreshToken = null;
        Volatile.Write(ref _credentialsSubmitted, 0);
        Interlocked.Exchange(ref _authenticationStarted, 0);
        OnUi(() =>
        {
            ClientSize = new Size(560, 460);
            _footer.Visible = true;
            _guardPanel.Visible = false;
            _loginPanel.Visible = true;
            _guardMessage.SetBounds(30, 70, 500, 66);
            _guardContinue.Text = "Continue";
            _guardContinue.SetBounds(426, 211, 104, 38);
            _guardContinue.Enabled = true;
            _guardCancel.Enabled = true;
            _password.Clear();
            _continue.Enabled = true;
            _loginError.Text = message;
            _loginError.Visible = true;
            _status.Text = "Sign in to continue.";
            _password.Focus();
        });
        Program.Emit("status", new { message });
    }

    private void SetStatus(string message)
    {
        OnUi(() => _status.Text = message);
    }

    private void OnUi(Action action)
    {
        if (_closing || IsDisposed || Disposing)
        {
            return;
        }

        if (InvokeRequired)
        {
            try
            {
                BeginInvoke(action);
            }
            catch (InvalidOperationException)
            {
                if (!_closing && !IsDisposed)
                {
                    throw;
                }
            }
            return;
        }

        action();
    }

    private void SetDarkTitleBar()
    {
        var enabled = 1;
        if (DwmSetWindowAttribute(Handle, 20, ref enabled, sizeof(int)) != 0)
        {
            DwmSetWindowAttribute(Handle, 19, ref enabled, sizeof(int));
        }
    }

    [DllImport("dwmapi.dll", ExactSpelling = true)]
    private static extern int DwmSetWindowAttribute(
        IntPtr window,
        int attribute,
        ref int value,
        int valueSize
    );

    private static Label CreateFieldLabel(string text, int x, int y) => new()
    {
        AutoSize = true,
        Location = new Point(x, y + 7),
        ForeColor = Color.FromArgb(173, 177, 184),
        Text = text,
    };

    private static void StyleTextBox(TextBox textBox)
    {
        textBox.BackColor = Color.FromArgb(34, 34, 41);
        textBox.ForeColor = Color.FromArgb(244, 244, 246);
        textBox.BorderStyle = BorderStyle.FixedSingle;
        textBox.Font = new Font("Segoe UI", 10F, FontStyle.Regular, GraphicsUnit.Point);
    }

    private static void StylePrimaryButton(Button button)
    {
        button.FlatStyle = FlatStyle.Flat;
        button.FlatAppearance.BorderColor = Color.FromArgb(224, 225, 229);
        button.FlatAppearance.BorderSize = 1;
        button.FlatAppearance.MouseOverBackColor = Color.FromArgb(255, 255, 255);
        button.FlatAppearance.MouseDownBackColor = Color.FromArgb(224, 225, 229);
        button.BackColor = Color.FromArgb(242, 243, 245);
        button.ForeColor = Color.FromArgb(31, 32, 36);
        button.Cursor = Cursors.Hand;
    }

    private static void StyleSecondaryButton(Button button)
    {
        button.FlatStyle = FlatStyle.Flat;
        button.FlatAppearance.BorderColor = Color.FromArgb(87, 89, 95);
        button.FlatAppearance.MouseOverBackColor = Color.FromArgb(58, 59, 64);
        button.FlatAppearance.MouseDownBackColor = Color.FromArgb(42, 43, 48);
        button.BackColor = Color.FromArgb(48, 49, 53);
        button.ForeColor = Color.FromArgb(220, 222, 226);
        button.Cursor = Cursors.Hand;
    }

    private static Icon? TryLoadAogIcon()
    {
        var path = Path.Combine(AppContext.BaseDirectory, "aog.ico");
        return File.Exists(path) ? new Icon(path) : null;
    }

    private static Icon? TryLoadSteamIcon()
    {
        var steamPath = Registry.CurrentUser.OpenSubKey(@"Software\Valve\Steam")
            ?.GetValue("SteamPath") as string;
        var candidates = new[]
        {
            string.IsNullOrWhiteSpace(steamPath) ? null : Path.Combine(steamPath, "steam.exe"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "Steam", "steam.exe"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "Steam", "steam.exe"),
        };

        foreach (var path in candidates)
        {
            if (path is not null && File.Exists(path))
            {
                return Icon.ExtractAssociatedIcon(path);
            }
        }

        return null;
    }

    private static string DescribeLoginError(Exception exception)
    {
        var root = exception.GetBaseException();
        if (root is AuthenticationException authError)
        {
            return $"Steam sign-in failed ({authError.Result}). Check your username, password, or Steam Guard code.";
        }

        var message = root.Message.Replace('\r', ' ').Replace('\n', ' ').Trim();
        if (message.Length > 160)
        {
            message = message[..160];
        }
        return string.IsNullOrWhiteSpace(message)
            ? $"Steam sign-in failed ({root.GetType().Name})."
            : $"Steam sign-in failed: {message}";
    }

    private sealed class SteamFormAuthenticator(SteamLoginForm form) : IAuthenticator
    {
        public Task<string> GetDeviceCodeAsync(bool previousCodeWasIncorrect) =>
            form.RequestGuardCodeAsync(
                "Steam mobile authenticator",
                "Enter the code from your Steam mobile authenticator.",
                previousCodeWasIncorrect
            );

        public Task<string> GetEmailCodeAsync(string email, bool previousCodeWasIncorrect) =>
            form.RequestGuardCodeAsync(
                "Steam Guard email code",
                $"Enter the Steam Guard code sent to {email}.",
                previousCodeWasIncorrect
            );

        public Task<bool> AcceptDeviceConfirmationAsync() =>
            form.WaitForDeviceConfirmationAsync();
    }
}
