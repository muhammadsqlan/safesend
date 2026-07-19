#![cfg_attr(
    all(target_os = "windows", not(debug_assertions)),
    windows_subsystem = "windows"
)]

#[cfg(not(target_os = "windows"))]
fn main() {
    eprintln!("safesend_windows only runs on Windows.");
}

#[cfg(target_os = "windows")]
fn main() -> anyhow::Result<()> {
    windows_app::run()
}

#[cfg(target_os = "windows")]
mod windows_app {
    use anyhow::{anyhow, Context, Result};
    use arboard::Clipboard;
    use safesend_core::{apply_policy, detect_heuristics, ChatGuard, GuardOptions, Settings};
    use std::cell::RefCell;
    use std::env;
    use std::ffi::OsStr;
    use std::fs;
    use std::io::{self, Read};
    use std::mem::{size_of, zeroed};
    use std::os::windows::ffi::OsStrExt;
    use std::path::{Path, PathBuf};
    use std::sync::atomic::{AtomicIsize, Ordering};
    use std::time::Duration;
    use uiautomation::patterns::{UITextPattern, UIValuePattern};
    use uiautomation::{UIAutomation, UIElement};
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::{
        CloseHandle, HINSTANCE, HWND, LPARAM, LRESULT, POINT, RECT, WPARAM,
    };
    use windows::Win32::Graphics::Gdi::{
        BeginPaint, CreateSolidBrush, DeleteObject, DrawTextW, Ellipse, EndPaint, FillRect,
        SelectObject, SetBkMode, SetTextColor, DT_CENTER, DT_SINGLELINE, DT_VCENTER, HGDIOBJ,
        PAINTSTRUCT, TRANSPARENT,
    };
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_QUERY_LIMITED_INFORMATION,
    };
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        RegisterHotKey, SendInput, UnregisterHotKey, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT,
        KEYBD_EVENT_FLAGS, KEYEVENTF_KEYUP, MOD_ALT, MOD_CONTROL, MOD_SHIFT, VIRTUAL_KEY,
        VK_CONTROL, VK_V,
    };
    use windows::Win32::UI::Shell::{
        Shell_NotifyIconW, NIF_ICON, NIF_MESSAGE, NIF_TIP, NIM_ADD, NIM_DELETE, NOTIFYICONDATAW,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        AppendMenuW, CreatePopupMenu, CreateWindowExW, DefWindowProcW, DestroyMenu,
        DispatchMessageW, GetCursorPos, GetForegroundWindow, GetMessageW, GetWindowThreadProcessId,
        HideCaret, LoadCursorW, LoadIconW, PostQuitMessage, RegisterClassW, SetForegroundWindow,
        SetTimer, SetWindowPos, ShowWindow, TrackPopupMenu, TranslateMessage, CS_HREDRAW,
        CS_VREDRAW, HICON, HMENU, IDC_ARROW, IDI_APPLICATION, MF_CHECKED, MF_SEPARATOR, MF_STRING,
        MSG, SW_HIDE, SW_SHOWNA, TPM_BOTTOMALIGN, TPM_LEFTALIGN, WINDOW_EX_STYLE, WM_APP,
        WM_COMMAND, WM_CREATE, WM_DESTROY, WM_HOTKEY, WM_LBUTTONUP, WM_PAINT, WM_RBUTTONUP,
        WM_TIMER, WNDCLASSW, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_OVERLAPPED,
        WS_POPUP,
    };

    const APP_NAME: &str = "SafeSend Desktop";
    const APP_ICON_RESOURCE_ID: usize = 101;
    const WM_TRAY: u32 = WM_APP + 1;
    const TIMER_INLINE: usize = 1;
    const TRAY_UID: u32 = 1;
    const HOTKEY_REDACT: i32 = 1;
    const HOTKEY_REDACT_PASTE: i32 = 2;
    const HOTKEY_TOGGLE: i32 = 3;
    const CMD_TOGGLE_ENABLED: usize = 100;
    const CMD_REDACT: usize = 101;
    const CMD_REDACT_PASTE: usize = 102;
    const CMD_TOGGLE_INLINE: usize = 103;
    const CMD_OPEN_SETTINGS: usize = 104;
    const CMD_RESTART: usize = 105;
    const CMD_TOGGLE_STARTUP: usize = 106;
    const CMD_QUIT: usize = 107;
    static OVERLAY_HANDLE: AtomicIsize = AtomicIsize::new(0);

    thread_local! {
        static APP: RefCell<Option<AppState>> = const { RefCell::new(None) };
    }

    pub fn run() -> Result<()> {
        let args: Vec<String> = env::args().collect();
        if args.iter().any(|arg| arg == "--redact-stdin") {
            return redact_stdin(args.iter().any(|arg| arg == "--heuristics-only"));
        }
        if args.iter().any(|arg| arg == "--smoke") {
            return smoke(
                args.iter().any(|arg| arg == "--heuristics-only"),
                smoke_output_path(&args).as_deref(),
            );
        }
        if args.iter().any(|arg| arg == "--smoke-paste") {
            return smoke_paste(args.iter().any(|arg| arg == "--heuristics-only"));
        }
        unsafe { run_message_loop() }
    }

    fn redact_stdin(heuristics_only: bool) -> Result<()> {
        let mut input = String::new();
        io::stdin().read_to_string(&mut input)?;
        let options = GuardOptions {
            heuristics_only,
            ..Default::default()
        };
        let mut guard = ChatGuard::new(options)?;
        println!("{}", guard.protect(&input)?.text);
        Ok(())
    }

    fn smoke(heuristics_only: bool, output_path: Option<&Path>) -> Result<()> {
        let options = GuardOptions {
            heuristics_only,
            ..Default::default()
        };
        let mut guard = ChatGuard::new(options)?;
        let sample =
            "My name is Alex Rivera and my SSN is 472-81-0094. Email me at alex@example.com.";
        write_smoke_output(&guard.protect(sample)?.text, output_path)?;
        Ok(())
    }

    fn smoke_output_path(args: &[String]) -> Option<PathBuf> {
        args.iter()
            .position(|arg| arg == "--smoke-output")
            .and_then(|index| args.get(index + 1))
            .map(PathBuf::from)
    }

    fn write_smoke_output(text: &str, output_path: Option<&Path>) -> Result<()> {
        if let Some(path) = output_path {
            fs::write(path, text)?;
        } else {
            println!("{text}");
        }
        Ok(())
    }

    fn smoke_paste(heuristics_only: bool) -> Result<()> {
        let options = GuardOptions {
            heuristics_only,
            ..Default::default()
        };
        let mut guard = ChatGuard::new(options)?;
        let sample = "My name is Alex Rivera and my SSN is 472-81-0094.";
        let redacted = guard.protect(sample)?.text;
        Clipboard::new()?.set_text(redacted.clone())?;
        send_ctrl_v();
        println!("{redacted}");
        Ok(())
    }

    unsafe fn run_message_loop() -> Result<()> {
        let hmodule = GetModuleHandleW(None)?;
        let hinstance = HINSTANCE(hmodule.0);
        let class_name = wide("SafeSendDesktopWindow");
        let wc = WNDCLASSW {
            hCursor: LoadCursorW(None, IDC_ARROW)?,
            hIcon: load_app_icon()?,
            hInstance: hinstance,
            lpszClassName: PCWSTR(class_name.as_ptr()),
            lpfnWndProc: Some(wnd_proc),
            style: CS_HREDRAW | CS_VREDRAW,
            ..Default::default()
        };
        RegisterClassW(&wc);

        let hwnd = CreateWindowExW(
            WINDOW_EX_STYLE(0),
            PCWSTR(class_name.as_ptr()),
            PCWSTR(wide(APP_NAME).as_ptr()),
            WS_OVERLAPPED,
            0,
            0,
            0,
            0,
            None,
            None,
            Some(hinstance),
            None,
        )?;

        let overlay = CreateWindowExW(
            WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
            PCWSTR(class_name.as_ptr()),
            PCWSTR(wide("S").as_ptr()),
            WS_POPUP,
            0,
            0,
            28,
            28,
            None,
            None,
            Some(hinstance),
            None,
        )?;
        OVERLAY_HANDLE.store(overlay.0 as isize, Ordering::Relaxed);
        let _ = ShowWindow(overlay, SW_HIDE);

        APP.with(|slot| {
            *slot.borrow_mut() =
                Some(AppState::new(hwnd, overlay).expect("failed to initialize SafeSend"));
        });
        add_tray_icon(hwnd)?;
        register_hotkeys(hwnd);
        SetTimer(Some(hwnd), TIMER_INLINE, 650, None);

        let mut msg = MSG::default();
        while GetMessageW(&mut msg, None, 0, 0).into() {
            let _ = TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
        Ok(())
    }

    unsafe extern "system" fn wnd_proc(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
    ) -> LRESULT {
        if hwnd.0 as isize == OVERLAY_HANDLE.load(Ordering::Relaxed) {
            return match msg {
                WM_LBUTTONUP => {
                    APP.with(|slot| {
                        if let Ok(mut borrowed) = slot.try_borrow_mut() {
                            if let Some(app) = borrowed.as_mut() {
                                let _ = app.redact_inline_editor();
                            }
                        }
                    });
                    LRESULT(0)
                }
                WM_PAINT => {
                    paint_overlay(hwnd);
                    LRESULT(0)
                }
                _ => DefWindowProcW(hwnd, msg, wparam, lparam),
            };
        }

        let mut handled = false;
        let result = LRESULT(0);
        APP.with(|slot| {
            let mut borrowed = slot.borrow_mut();
            if let Some(app) = borrowed.as_mut() {
                match msg {
                    WM_CREATE => handled = true,
                    WM_TIMER if wparam.0 == TIMER_INLINE => {
                        app.poll_inline();
                        handled = true;
                    }
                    WM_HOTKEY => {
                        match wparam.0 as i32 {
                            HOTKEY_REDACT => {
                                let _ = app.redact_clipboard(false);
                            }
                            HOTKEY_REDACT_PASTE => {
                                let _ = app.redact_clipboard(true);
                            }
                            HOTKEY_TOGGLE => app.toggle_enabled(),
                            _ => {}
                        }
                        handled = true;
                    }
                    WM_COMMAND => {
                        app.handle_command(wparam.0 & 0xffff);
                        handled = true;
                    }
                    WM_TRAY
                        if lparam.0 as u32 == WM_RBUTTONUP || lparam.0 as u32 == WM_LBUTTONUP =>
                    {
                        show_tray_menu(hwnd, app);
                        handled = true;
                    }
                    WM_DESTROY => {
                        remove_tray_icon(hwnd);
                        let _ = UnregisterHotKey(Some(hwnd), HOTKEY_REDACT);
                        let _ = UnregisterHotKey(Some(hwnd), HOTKEY_REDACT_PASTE);
                        let _ = UnregisterHotKey(Some(hwnd), HOTKEY_TOGGLE);
                        PostQuitMessage(0);
                        handled = true;
                    }
                    _ => {}
                }
            }
        });
        if handled {
            result
        } else {
            DefWindowProcW(hwnd, msg, wparam, lparam)
        }
    }

    struct AppState {
        hwnd: HWND,
        overlay_hwnd: HWND,
        settings: Settings,
        guard: ChatGuard,
        inline: InlineAssist,
        status: String,
    }

    impl AppState {
        fn new(hwnd: HWND, overlay_hwnd: HWND) -> Result<Self> {
            let settings = load_settings();
            let guard = build_guard(&settings)?;
            Ok(Self {
                hwnd,
                overlay_hwnd,
                settings,
                guard,
                inline: InlineAssist::new()?,
                status: "Ready".to_string(),
            })
        }

        fn restart_guard(&mut self) {
            match build_guard(&self.settings) {
                Ok(guard) => {
                    self.guard = guard;
                    self.status = "Ready".to_string();
                }
                Err(error) => {
                    self.status = format!("Engine error: {error}");
                }
            }
        }

        fn toggle_enabled(&mut self) {
            self.settings.enabled = !self.settings.enabled;
            let _ = save_settings(&self.settings);
            self.hide_overlay();
        }

        fn toggle_inline(&mut self) {
            self.settings.inline_assist_enabled = !self.settings.inline_assist_enabled;
            self.inline.reset();
            let _ = save_settings(&self.settings);
            self.hide_overlay();
        }

        fn toggle_startup(&mut self) {
            self.settings.launch_at_login = !self.settings.launch_at_login;
            if set_launch_at_login(self.settings.launch_at_login).is_err() {
                self.settings.launch_at_login = !self.settings.launch_at_login;
            }
            let _ = save_settings(&self.settings);
        }

        fn handle_command(&mut self, command: usize) {
            match command {
                CMD_TOGGLE_ENABLED => self.toggle_enabled(),
                CMD_REDACT => {
                    let _ = self.redact_clipboard(false);
                }
                CMD_REDACT_PASTE => {
                    let _ = self.redact_clipboard(true);
                }
                CMD_TOGGLE_INLINE => self.toggle_inline(),
                CMD_OPEN_SETTINGS => {
                    let _ = open_settings();
                }
                CMD_RESTART => self.restart_guard(),
                CMD_TOGGLE_STARTUP => self.toggle_startup(),
                CMD_QUIT => unsafe {
                    let _ = windows::Win32::UI::WindowsAndMessaging::DestroyWindow(self.hwnd);
                },
                _ => {}
            }
        }

        fn redact_clipboard(&mut self, paste_after: bool) -> Result<()> {
            if !self.settings.enabled {
                return Ok(());
            }
            let mut clipboard = Clipboard::new()?;
            let text = clipboard
                .get_text()
                .context("clipboard does not contain text")?;
            if text.trim().is_empty() {
                return Ok(());
            }
            self.status = "Redacting".to_string();
            let protected = self.guard.protect(&text)?;
            clipboard.set_text(protected.text)?;
            self.status = "Ready".to_string();
            if paste_after {
                send_ctrl_v();
            }
            Ok(())
        }

        fn poll_inline(&mut self) {
            if !self.settings.enabled || !self.settings.inline_assist_enabled {
                self.hide_overlay();
                return;
            }
            let Some(snapshot) = self.inline.focused_snapshot() else {
                self.hide_overlay();
                return;
            };
            if snapshot.text.trim().is_empty() {
                self.hide_overlay();
                return;
            }

            let has_findings = self.quick_or_model_scan(&snapshot.text).unwrap_or(false);
            if has_findings {
                unsafe {
                    let _ = SetWindowPos(
                        self.overlay_hwnd,
                        None,
                        snapshot.icon_x,
                        snapshot.icon_y,
                        28,
                        28,
                        windows::Win32::UI::WindowsAndMessaging::SWP_NOACTIVATE,
                    );
                    let _ = ShowWindow(self.overlay_hwnd, SW_SHOWNA);
                }
                self.inline.active = Some(snapshot);
            } else {
                self.hide_overlay();
            }
        }

        fn quick_or_model_scan(&mut self, text: &str) -> Result<bool> {
            let keep = self.settings.guard.keep_set();
            if !apply_policy(&detect_heuristics(text), &keep).is_empty() {
                return Ok(true);
            }
            if self.settings.guard.heuristics_only {
                return Ok(false);
            }
            Ok(self.guard.scan(text)?.has_findings)
        }

        fn redact_inline_editor(&mut self) -> Result<()> {
            let Some(snapshot) = self.inline.active.clone() else {
                self.hide_overlay();
                return Ok(());
            };
            self.status = "Redacting".to_string();
            let protected = self.guard.protect(&snapshot.text)?;
            if protected.text == snapshot.text {
                self.hide_overlay();
                return Ok(());
            }
            self.inline.replace_active(&snapshot, &protected.text)?;
            self.status = "Ready".to_string();
            self.hide_overlay();
            Ok(())
        }

        fn hide_overlay(&mut self) {
            unsafe {
                let _ = ShowWindow(self.overlay_hwnd, SW_HIDE);
            }
            self.inline.active = None;
        }
    }

    fn build_guard(settings: &Settings) -> Result<ChatGuard> {
        ChatGuard::new(settings.guard.clone())
    }

    #[derive(Clone)]
    struct FocusSnapshot {
        element: UIElement,
        text: String,
        icon_x: i32,
        icon_y: i32,
    }

    struct InlineAssist {
        automation: UIAutomation,
        active: Option<FocusSnapshot>,
        last_signature: String,
    }

    impl InlineAssist {
        fn new() -> Result<Self> {
            Ok(Self {
                automation: UIAutomation::new().map_err(|err| anyhow!("{err}"))?,
                active: None,
                last_signature: String::new(),
            })
        }

        fn reset(&mut self) {
            self.active = None;
            self.last_signature.clear();
        }

        fn focused_snapshot(&mut self) -> Option<FocusSnapshot> {
            if is_browser_foreground() {
                return None;
            }
            let element = self.automation.get_focused_element().ok()?;
            if element.is_password().unwrap_or(false) || !element.is_enabled().unwrap_or(false) {
                return None;
            }
            let text = read_element_text(&element)?;
            let signature = format!(
                "{}:{}:{}:{}:{}",
                element.get_process_id().unwrap_or_default(),
                element.get_automation_id().unwrap_or_default(),
                element.get_classname().unwrap_or_default(),
                element.get_name().unwrap_or_default(),
                text
            );
            if signature == self.last_signature {
                return self.active.clone();
            }
            let point = element.get_clickable_point().ok()??;
            self.last_signature = signature;
            Some(FocusSnapshot {
                element,
                text,
                icon_x: point.get_x() + 16,
                icon_y: point.get_y() - 14,
            })
        }

        fn replace_active(&mut self, snapshot: &FocusSnapshot, value: &str) -> Result<()> {
            if let Ok(pattern) = snapshot.element.get_pattern::<UIValuePattern>() {
                if !pattern.is_readonly().unwrap_or(false) {
                    pattern.set_value(value).map_err(|err| anyhow!("{err}"))?;
                    return Ok(());
                }
            }

            snapshot
                .element
                .set_focus()
                .map_err(|err| anyhow!("{err}"))?;
            if let Ok(pattern) = snapshot.element.get_pattern::<UITextPattern>() {
                if let Ok(range) = pattern.get_document_range() {
                    let _ = range.select();
                }
            }
            paste_text_preserving_clipboard(value)
        }
    }

    fn read_element_text(element: &UIElement) -> Option<String> {
        if let Ok(pattern) = element.get_pattern::<UIValuePattern>() {
            if let Ok(value) = pattern.get_value() {
                return Some(value);
            }
        }
        if let Ok(pattern) = element.get_pattern::<UITextPattern>() {
            if let Ok(range) = pattern.get_document_range() {
                if let Ok(value) = range.get_text(i32::MAX) {
                    return Some(value.trim_end_matches('\r').to_string());
                }
            }
        }
        None
    }

    fn is_browser_foreground() -> bool {
        let Some(name) = foreground_process_name() else {
            return false;
        };
        matches!(
            name.to_ascii_lowercase().as_str(),
            "chrome.exe" | "msedge.exe" | "firefox.exe" | "brave.exe" | "opera.exe" | "vivaldi.exe"
        )
    }

    fn foreground_process_name() -> Option<String> {
        unsafe {
            let hwnd = GetForegroundWindow();
            if hwnd.0.is_null() {
                return None;
            }
            let mut pid = 0u32;
            GetWindowThreadProcessId(hwnd, Some(&mut pid));
            if pid == 0 {
                return None;
            }
            let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
            let mut buffer = vec![0u16; 32768];
            let mut len = buffer.len() as u32;
            let ok = QueryFullProcessImageNameW(
                handle,
                windows::Win32::System::Threading::PROCESS_NAME_FORMAT(0),
                windows::core::PWSTR(buffer.as_mut_ptr()),
                &mut len,
            )
            .is_ok();
            let _ = CloseHandle(handle);
            if !ok {
                return None;
            }
            let path = String::from_utf16_lossy(&buffer[..len as usize]);
            PathBuf::from(path)
                .file_name()
                .and_then(|name| name.to_str())
                .map(|name| name.to_string())
        }
    }

    fn load_settings() -> Settings {
        let path = settings_path();
        fs::read_to_string(&path)
            .ok()
            .and_then(|raw| serde_json::from_str(&raw).ok())
            .unwrap_or_default()
    }

    fn save_settings(settings: &Settings) -> Result<()> {
        let path = settings_path();
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        fs::write(path, serde_json::to_string_pretty(settings)?)?;
        Ok(())
    }

    fn settings_path() -> PathBuf {
        dirs::config_dir()
            .or_else(dirs::data_dir)
            .unwrap_or_else(|| env::current_dir().unwrap_or_else(|_| PathBuf::from(".")))
            .join("SafeSend Desktop")
            .join("settings.json")
    }

    fn open_settings() -> Result<()> {
        let path = settings_path();
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        if !path.exists() {
            save_settings(&Settings::default())?;
        }
        std::process::Command::new("notepad.exe")
            .arg(path)
            .spawn()?;
        Ok(())
    }

    fn set_launch_at_login(enabled: bool) -> Result<()> {
        let exe = env::current_exe()?;
        let key = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";
        let status = if enabled {
            std::process::Command::new("reg.exe")
                .args([
                    "add",
                    key,
                    "/v",
                    "SafeSendDesktop",
                    "/t",
                    "REG_SZ",
                    "/d",
                    &format!("\"{}\"", exe.display()),
                    "/f",
                ])
                .status()?
        } else {
            std::process::Command::new("reg.exe")
                .args(["delete", key, "/v", "SafeSendDesktop", "/f"])
                .status()?
        };
        if status.success() {
            Ok(())
        } else {
            Err(anyhow!("could not update launch-at-login setting"))
        }
    }

    fn paste_text_preserving_clipboard(value: &str) -> Result<()> {
        let mut clipboard = Clipboard::new()?;
        let previous = clipboard.get_text().ok();
        clipboard.set_text(value.to_string())?;
        send_ctrl_v();
        if let Some(previous) = previous {
            std::thread::sleep(Duration::from_millis(80));
            let _ = clipboard.set_text(previous);
        }
        Ok(())
    }

    fn send_ctrl_v() {
        unsafe {
            let inputs = [
                key_input(VK_CONTROL, false),
                key_input(VK_V, false),
                key_input(VK_V, true),
                key_input(VK_CONTROL, true),
            ];
            let _ = SendInput(&inputs, size_of::<INPUT>() as i32);
        }
    }

    fn key_input(key: VIRTUAL_KEY, up: bool) -> INPUT {
        INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT {
                    wVk: key,
                    wScan: 0,
                    dwFlags: if up {
                        KEYEVENTF_KEYUP
                    } else {
                        KEYBD_EVENT_FLAGS(0)
                    },
                    time: 0,
                    dwExtraInfo: 0,
                },
            },
        }
    }

    unsafe fn add_tray_icon(hwnd: HWND) -> Result<()> {
        let mut nid = NOTIFYICONDATAW {
            cbSize: size_of::<NOTIFYICONDATAW>() as u32,
            hWnd: hwnd,
            uID: TRAY_UID,
            uFlags: NIF_MESSAGE | NIF_ICON | NIF_TIP,
            uCallbackMessage: WM_TRAY,
            hIcon: load_app_icon().unwrap_or(HICON(std::ptr::null_mut())),
            ..Default::default()
        };
        copy_wide_fixed(APP_NAME, &mut nid.szTip);
        Shell_NotifyIconW(NIM_ADD, &nid).ok()?;
        Ok(())
    }

    unsafe fn remove_tray_icon(hwnd: HWND) {
        let nid = NOTIFYICONDATAW {
            cbSize: size_of::<NOTIFYICONDATAW>() as u32,
            hWnd: hwnd,
            uID: TRAY_UID,
            ..Default::default()
        };
        let _ = Shell_NotifyIconW(NIM_DELETE, &nid);
    }

    unsafe fn load_app_icon() -> windows::core::Result<HICON> {
        let hmodule = GetModuleHandleW(None)?;
        let hinstance = HINSTANCE(hmodule.0);
        LoadIconW(Some(hinstance), PCWSTR(APP_ICON_RESOURCE_ID as *const u16))
            .or_else(|_| LoadIconW(None, IDI_APPLICATION))
    }

    unsafe fn register_hotkeys(hwnd: HWND) {
        let _ = RegisterHotKey(
            Some(hwnd),
            HOTKEY_REDACT,
            MOD_CONTROL | MOD_ALT,
            b'R' as u32,
        );
        let _ = RegisterHotKey(
            Some(hwnd),
            HOTKEY_REDACT_PASTE,
            MOD_CONTROL | MOD_ALT,
            b'V' as u32,
        );
        let _ = RegisterHotKey(
            Some(hwnd),
            HOTKEY_TOGGLE,
            MOD_CONTROL | MOD_ALT | MOD_SHIFT,
            b'R' as u32,
        );
    }

    unsafe fn show_tray_menu(hwnd: HWND, app: &AppState) {
        let menu = CreatePopupMenu().unwrap_or(HMENU(std::ptr::null_mut()));
        append_menu(
            menu,
            CMD_TOGGLE_ENABLED,
            if app.settings.enabled {
                "Enabled"
            } else {
                "Disabled"
            },
            app.settings.enabled,
        );
        append_menu(menu, CMD_REDACT, "Redact Clipboard", false);
        append_menu(menu, CMD_REDACT_PASTE, "Redact and Paste", false);
        append_menu(
            menu,
            CMD_TOGGLE_INLINE,
            "Inline Assist",
            app.settings.inline_assist_enabled,
        );
        append_menu(
            menu,
            CMD_TOGGLE_STARTUP,
            "Launch at Login",
            app.settings.launch_at_login,
        );
        let _ = AppendMenuW(menu, MF_SEPARATOR, 0, PCWSTR::null());
        append_menu(menu, CMD_OPEN_SETTINGS, "Settings", false);
        append_menu(menu, CMD_RESTART, "Restart Engine", false);
        let _ = AppendMenuW(menu, MF_SEPARATOR, 0, PCWSTR::null());
        append_menu(menu, CMD_QUIT, "Quit", false);

        let mut pt = POINT::default();
        let _ = GetCursorPos(&mut pt);
        let _ = SetForegroundWindow(hwnd);
        let _ = TrackPopupMenu(
            menu,
            TPM_LEFTALIGN | TPM_BOTTOMALIGN,
            pt.x,
            pt.y,
            None,
            hwnd,
            None,
        );
        let _ = DestroyMenu(menu);
    }

    unsafe fn append_menu(menu: HMENU, id: usize, label: &str, checked: bool) {
        let flags = if checked {
            MF_STRING | MF_CHECKED
        } else {
            MF_STRING
        };
        let text = wide(label);
        let _ = AppendMenuW(menu, flags, id, PCWSTR(text.as_ptr()));
    }

    unsafe fn paint_overlay(hwnd: HWND) {
        let mut ps: PAINTSTRUCT = zeroed();
        let hdc = BeginPaint(hwnd, &mut ps);
        let rect = RECT {
            left: 0,
            top: 0,
            right: 28,
            bottom: 28,
        };
        let bg = CreateSolidBrush(windows::Win32::Foundation::COLORREF(0x00ffffff));
        FillRect(hdc, &rect, bg);
        let border = CreateSolidBrush(windows::Win32::Foundation::COLORREF(0x005a7119));
        let old = SelectObject(hdc, HGDIOBJ(border.0));
        let _ = Ellipse(hdc, 2, 2, 26, 26);
        SelectObject(hdc, old);
        let _ = DeleteObject(HGDIOBJ(bg.0));
        let _ = DeleteObject(HGDIOBJ(border.0));
        SetBkMode(hdc, TRANSPARENT);
        SetTextColor(hdc, windows::Win32::Foundation::COLORREF(0x005a7119));
        let mut text = wide("S");
        let mut text_rect = rect;
        DrawTextW(
            hdc,
            &mut text[..1],
            &mut text_rect,
            DT_CENTER | DT_VCENTER | DT_SINGLELINE,
        );
        let _ = HideCaret(Some(hwnd));
        let _ = EndPaint(hwnd, &ps);
    }

    fn wide(value: &str) -> Vec<u16> {
        OsStr::new(value)
            .encode_wide()
            .chain(std::iter::once(0))
            .collect()
    }

    fn copy_wide_fixed<const N: usize>(value: &str, target: &mut [u16; N]) {
        let encoded = wide(value);
        let count = encoded.len().min(N);
        target[..count].copy_from_slice(&encoded[..count]);
        if count == N {
            target[N - 1] = 0;
        }
    }
}
