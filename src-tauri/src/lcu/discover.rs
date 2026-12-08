//! Где запущен клиент LoL и как к нему обратиться: порт и пароль LCU API.
//!
//! 1. Процесс `LeagueClientUx.exe`: из его командной строки берутся `--app-port` и `--remoting-auth-token`.
//! 2. Запасной путь — `lockfile` в папке установки LoL (`LeagueClient:<pid>:<port>:<пароль>:https`): папка из
//!    пути к exe процесса, из `--install-directory`, из настроек Riot Client или стандартная.
//!
//! Пароль ([`Credentials::token`]) не печатается: `Debug` показывает только порт и pid.

use std::fmt;
use std::path::{Path, PathBuf};

/// Имя процесса интерфейса клиента: именно он держит LCU API.
pub const UX_PROCESS: &str = "LeagueClientUx.exe";

#[derive(Clone, PartialEq, Eq)]
pub struct Credentials {
    pub port: u16,
    /// Пароль для Basic-авторизации (`riot:<token>`). Только в заголовок запроса.
    pub token: String,
    pub pid: Option<u32>,
    /// Откуда взяли: командная строка процесса или lockfile.
    pub source: &'static str,
}

impl fmt::Debug for Credentials {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "Credentials {{ port: {}, pid: {:?}, source: {}, token: *** }}", self.port, self.pid, self.source)
    }
}

/// Разбить командную строку Windows на аргументы: пробелы вне кавычек разделяют, кавычки снимаются.
pub fn split_command_line(cmd: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut quoted = false;
    let mut any = false;
    for c in cmd.chars() {
        match c {
            '"' => {
                quoted = !quoted;
                any = true;
            }
            c if c.is_whitespace() && !quoted => {
                if any {
                    out.push(std::mem::take(&mut cur));
                    any = false;
                }
            }
            c => {
                cur.push(c);
                any = true;
            }
        }
    }
    if any {
        out.push(cur);
    }
    out
}

/// Значение аргумента `--name=value` (последнее, если повторяется).
pub fn arg_value<'a>(args: &'a [String], name: &str) -> Option<&'a str> {
    let prefix = format!("--{name}=");
    args.iter().rev().find_map(|a| a.strip_prefix(prefix.as_str()))
}

/// Порт и пароль из командной строки `LeagueClientUx.exe`.
pub fn from_command_line(cmd: &str, pid: Option<u32>) -> Option<Credentials> {
    let args = split_command_line(cmd);
    let port: u16 = arg_value(&args, "app-port")?.trim().parse().ok().filter(|&p| p > 0)?;
    let token = arg_value(&args, "remoting-auth-token")?.trim();
    if token.is_empty() {
        return None;
    }
    Some(Credentials { port, token: token.to_string(), pid, source: "командная строка" })
}

/// Папка установки из `--install-directory` (если клиент её передал).
pub fn install_dir_from_command_line(cmd: &str) -> Option<PathBuf> {
    let args = split_command_line(cmd);
    arg_value(&args, "install-directory").map(|d| PathBuf::from(d.trim_end_matches(['\\', '/'])))
}

/// Разбор lockfile: `LeagueClient:<pid>:<port>:<пароль>:<протокол>`.
pub fn parse_lockfile(text: &str) -> Option<Credentials> {
    let parts: Vec<&str> = text.trim().split(':').collect();
    let [_name, pid, port, token, proto] = parts.as_slice() else { return None };
    if !proto.eq_ignore_ascii_case("https") || token.is_empty() {
        return None;
    }
    let port: u16 = port.parse().ok().filter(|&p| p > 0)?;
    Some(Credentials { port, token: token.to_string(), pid: pid.parse().ok(), source: "lockfile" })
}

/// `product_install_full_path` из настроек Riot Client
/// (`C:\ProgramData\Riot Games\Metadata\league_of_legends.live\league_of_legends.live.product_settings.yaml`).
pub fn install_dir_from_product_settings(yaml: &str) -> Option<PathBuf> {
    yaml.lines().find_map(|l| {
        let v = l.trim().strip_prefix("product_install_full_path:")?.trim().trim_matches(['"', '\'']);
        (!v.is_empty()).then(|| PathBuf::from(v))
    })
}

/// Папки, где может лежать lockfile, по убыванию надёжности.
fn lockfile_dirs(exe: Option<&Path>, cmd: Option<&str>) -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    if let Some(d) = exe.and_then(Path::parent) {
        dirs.push(d.to_path_buf());
    }
    if let Some(d) = cmd.and_then(install_dir_from_command_line) {
        dirs.push(d);
    }
    let program_data = std::env::var("ProgramData").unwrap_or_else(|_| r"C:\ProgramData".into());
    let settings = Path::new(&program_data).join(r"Riot Games\Metadata\league_of_legends.live\league_of_legends.live.product_settings.yaml");
    if let Some(d) = std::fs::read_to_string(settings).ok().as_deref().and_then(install_dir_from_product_settings) {
        dirs.push(d);
    }
    dirs.push(PathBuf::from(r"C:\Riot Games\League of Legends"));
    dirs.dedup();
    dirs
}

/// Найти запущенный клиент. None — клиента нет (или он ещё не создал lockfile).
/// Без запущенного процесса lockfile не читаем: после падения клиента он может остаться и врать.
pub fn find() -> Option<Credentials> {
    let proc = sys::find_process(UX_PROCESS)?;
    if let Some(c) = proc.command_line.as_deref().and_then(|cmd| from_command_line(cmd, Some(proc.pid))) {
        return Some(c);
    }
    for dir in lockfile_dirs(proc.exe.as_deref(), proc.command_line.as_deref()) {
        if let Ok(text) = std::fs::read_to_string(dir.join("lockfile")) {
            if let Some(c) = parse_lockfile(&text) {
                return Some(c);
            }
        }
    }
    None
}

/// Процесс клиента ещё жив.
pub fn alive(pid: u32) -> bool {
    sys::process_alive(pid)
}

pub struct ProcessInfo {
    pub pid: u32,
    pub exe: Option<PathBuf>,
    pub command_line: Option<String>,
}

#[cfg(windows)]
mod sys {
    use std::ffi::c_void;
    use std::path::PathBuf;

    use windows_sys::Wdk::System::Threading::{NtQueryInformationProcess, ProcessCommandLineInformation};
    use windows_sys::Win32::Foundation::{CloseHandle, HANDLE, INVALID_HANDLE_VALUE, STILL_ACTIVE};
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS};
    use windows_sys::Win32::System::Threading::{GetExitCodeProcess, OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION};

    use super::ProcessInfo;

    struct Handle(HANDLE);

    impl Drop for Handle {
        fn drop(&mut self) {
            if !self.0.is_null() && self.0 != INVALID_HANDLE_VALUE {
                unsafe { CloseHandle(self.0) };
            }
        }
    }

    fn wide_to_string(w: &[u16]) -> String {
        let end = w.iter().position(|&c| c == 0).unwrap_or(w.len());
        String::from_utf16_lossy(&w[..end])
    }

    pub fn find_process(name: &str) -> Option<ProcessInfo> {
        let pid = unsafe {
            let snap = Handle(CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0));
            if snap.0 == INVALID_HANDLE_VALUE {
                return None;
            }
            let mut e: PROCESSENTRY32W = std::mem::zeroed();
            e.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
            let mut found = None;
            let mut ok = Process32FirstW(snap.0, &mut e) != 0;
            while ok {
                if wide_to_string(&e.szExeFile).eq_ignore_ascii_case(name) {
                    found = Some(e.th32ProcessID);
                    break;
                }
                ok = Process32NextW(snap.0, &mut e) != 0;
            }
            found?
        };
        let h = Handle(unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) });
        if h.0.is_null() {
            // Нет прав (клиент запущен от администратора) — пусть сработает запасной путь с lockfile.
            return Some(ProcessInfo { pid, exe: None, command_line: None });
        }
        Some(ProcessInfo { pid, exe: image_path(&h), command_line: command_line(&h) })
    }

    fn image_path(h: &Handle) -> Option<PathBuf> {
        let mut buf = vec![0u16; 1024];
        let mut len = buf.len() as u32;
        let ok = unsafe { QueryFullProcessImageNameW(h.0, PROCESS_NAME_WIN32, buf.as_mut_ptr(), &mut len) } != 0;
        ok.then(|| PathBuf::from(String::from_utf16_lossy(&buf[..len as usize])))
    }

    /// Командная строка процесса (NtQueryInformationProcess, ProcessCommandLineInformation — Windows 8.1+).
    fn command_line(h: &Handle) -> Option<String> {
        #[repr(C)]
        struct UnicodeString {
            length: u16,
            maximum_length: u16,
            buffer: *const u16,
        }
        let mut need = 0u32;
        unsafe { NtQueryInformationProcess(h.0, ProcessCommandLineInformation, std::ptr::null_mut(), 0, &mut need) };
        if need == 0 || need > 1 << 20 {
            return None;
        }
        // u64 — чтобы буфер был выровнен под структуру с указателем.
        let mut buf = vec![0u64; (need as usize).div_ceil(8)];
        let status = unsafe { NtQueryInformationProcess(h.0, ProcessCommandLineInformation, buf.as_mut_ptr() as *mut c_void, need, &mut need) };
        if status < 0 {
            return None;
        }
        let us = unsafe { &*(buf.as_ptr() as *const UnicodeString) };
        if us.buffer.is_null() || us.length == 0 {
            return None;
        }
        let s = unsafe { std::slice::from_raw_parts(us.buffer, us.length as usize / 2) };
        Some(String::from_utf16_lossy(s))
    }

    pub fn process_alive(pid: u32) -> bool {
        let h = Handle(unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) });
        if h.0.is_null() {
            return false;
        }
        let mut code = 0u32;
        let ok = unsafe { GetExitCodeProcess(h.0, &mut code) } != 0;
        ok && code == STILL_ACTIVE as u32
    }
}

#[cfg(not(windows))]
mod sys {
    use super::ProcessInfo;

    pub fn find_process(_name: &str) -> Option<ProcessInfo> {
        None
    }

    pub fn process_alive(_pid: u32) -> bool {
        false
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Командная строка как у настоящего LeagueClientUx.exe (сокращена; пароль и id фиктивные).
    const CMD: &str = r#""D:/Riot Games/League of Legends/LeagueClientUx.exe" "--riotclient-auth-token=FakeRiotClientToken0" "--riotclient-app-port=50630" "--no-rads" "--disable-self-update" "--region=EUW" "--locale=ru_RU" "--remoting-auth-token=FAKE-token_123abcXYZ" "--respawn-command=LeagueClient.exe" "--respawn-display-name=League of Legends" "--app-port=50638" "--install-directory=D:\Riot Games\League of Legends\" "--app-name=LeagueClient" "--ux-name=LeagueClientUx" "--app-pid=3900" "--no-proxy-server" "--ignore-certificate-errors""#;

    #[test]
    fn command_line_gives_port_and_token() {
        let c = from_command_line(CMD, Some(2728)).expect("credentials");
        assert_eq!(c.port, 50638, "порт LCU, а не Riot Client (riotclient-app-port)");
        assert_eq!(c.token, "FAKE-token_123abcXYZ", "пароль LCU, а не Riot Client");
        assert_eq!(c.pid, Some(2728));
        assert_eq!(install_dir_from_command_line(CMD), Some(PathBuf::from(r"D:\Riot Games\League of Legends")));
    }

    #[test]
    fn command_line_without_args_or_unquoted() {
        assert_eq!(from_command_line(r#""C:\LeagueClientUx.exe" "--region=EUW""#, None), None);
        assert_eq!(from_command_line("LeagueClientUx.exe --app-port=0 --remoting-auth-token=x", None), None);
        assert_eq!(from_command_line("LeagueClientUx.exe --app-port=123 --remoting-auth-token=", None), None);
        // Без кавычек тоже разбирается.
        let c = from_command_line("LeagueClientUx.exe --app-port=4321 --remoting-auth-token=abc", None).unwrap();
        assert_eq!((c.port, c.token.as_str()), (4321, "abc"));
    }

    #[test]
    fn split_respects_quotes() {
        assert_eq!(split_command_line(r#"a "b c" d"e f"g  """#), vec!["a", "b c", "de fg", ""]);
    }

    #[test]
    fn lockfile_parsing() {
        let c = parse_lockfile("LeagueClient:3900:50638:FAKE-lock_Password0:https\n").expect("lockfile");
        assert_eq!((c.port, c.token.as_str(), c.pid, c.source), (50638, "FAKE-lock_Password0", Some(3900), "lockfile"));
        assert_eq!(parse_lockfile("LeagueClient:3900:50638:pw:http"), None, "только https");
        assert_eq!(parse_lockfile("LeagueClient:3900:notaport:pw:https"), None);
        assert_eq!(parse_lockfile("garbage"), None);
        assert_eq!(parse_lockfile(""), None);
    }

    #[test]
    fn debug_hides_token() {
        let c = parse_lockfile("LeagueClient:1:2:SECRET-VALUE:https").unwrap();
        let s = format!("{c:?}");
        assert!(!s.contains("SECRET-VALUE"), "{s}");
        assert!(s.contains("port: 2"));
    }

    #[test]
    fn product_settings_install_path() {
        let yaml = "product_install_full_path: \"D:/Riot Games/League of Legends\"\nproduct_install_root: \"D:/Riot Games\"\n";
        assert_eq!(install_dir_from_product_settings(yaml), Some(PathBuf::from("D:/Riot Games/League of Legends")));
        assert_eq!(install_dir_from_product_settings("other: 1"), None);
    }
}
