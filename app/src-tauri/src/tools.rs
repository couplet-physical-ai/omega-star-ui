//! `tool_run`: allow-listed local CLIs for helper-backed pages (only `orb` for now).

use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use serde::Serialize;

pub const ALLOWED: &[&str] = &["orb"];
pub const TIMEOUT: Duration = Duration::from_secs(10 * 60);

#[derive(Serialize, Debug)]
pub struct ToolResult {
    pub code: i32,
    pub stdout: String,
    pub stderr: String,
}

fn home() -> Option<PathBuf> {
    std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")).map(PathBuf::from)
}

/// Where to look: PATH, then the usual install dirs a GUI app's PATH misses.
pub fn search_dirs() -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = std::env::var_os("PATH").map(|p| std::env::split_paths(&p).collect()).unwrap_or_default();
    if let Some(h) = home() {
        dirs.push(h.join(".local/bin"));
    }
    dirs.push("/opt/homebrew/bin".into());
    dirs.push("/usr/local/bin".into());
    dirs
}

fn candidates(name: &str) -> Vec<String> {
    if cfg!(windows) {
        vec![format!("{name}.exe"), format!("{name}.cmd"), name.to_string()]
    } else {
        vec![name.to_string()]
    }
}

/// The full path of an allow-listed tool, if it is installed.
pub fn resolve_in(name: &str, dirs: &[PathBuf]) -> Option<PathBuf> {
    for d in dirs {
        for c in candidates(name) {
            let p = d.join(&c);
            if is_executable(&p) {
                return Some(p);
            }
        }
    }
    None
}

fn is_executable(p: &Path) -> bool {
    let Ok(m) = std::fs::metadata(p) else { return false };
    if !m.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        m.permissions().mode() & 0o111 != 0
    }
    #[cfg(not(unix))]
    true
}

pub async fn run(tool: &str, args: &[String], cwd: Option<&str>) -> Result<ToolResult, String> {
    if !ALLOWED.contains(&tool) {
        return Err(format!("{tool} is not an allowed tool (allowed: {})", ALLOWED.join(", ")));
    }
    let dirs = search_dirs();
    let exe = resolve_in(tool, &dirs).ok_or_else(|| format!("{tool} is not installed (looked on PATH, ~/.local/bin, /opt/homebrew/bin, /usr/local/bin)"))?;
    let mut cmd = tokio::process::Command::new(&exe);
    cmd.args(args).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).kill_on_drop(true);
    // The tool may itself call things on those extra dirs (its interpreter, git…).
    if let Ok(path) = std::env::join_paths(&dirs) {
        cmd.env("PATH", path);
    }
    if let Some(c) = cwd.filter(|c| !c.is_empty()) {
        cmd.current_dir(c);
    }
    #[cfg(windows)]
    {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    tracing::info!("tool_run {} {:?}", exe.display(), args);
    let out = match tokio::time::timeout(TIMEOUT, cmd.output()).await {
        Ok(r) => r.map_err(|e| format!("running {}: {e}", exe.display()))?,
        Err(_) => return Err(format!("{tool} took longer than {} minutes and was stopped", TIMEOUT.as_secs() / 60)),
    };
    Ok(ToolResult {
        code: out.status.code().unwrap_or(-1),
        stdout: String::from_utf8_lossy(&out.stdout).into_owned(),
        stderr: String::from_utf8_lossy(&out.stderr).into_owned(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn refuses_unlisted_tools() {
        let e = run("rm", &["-rf".into(), "/".into()], None).await.unwrap_err();
        assert!(e.contains("not an allowed tool"));
    }

    #[cfg(unix)]
    #[test]
    fn resolves_from_extra_dirs() {
        use std::os::unix::fs::PermissionsExt;
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("orb");
        std::fs::write(&p, "#!/bin/sh\necho hi\n").unwrap();
        assert!(resolve_in("orb", &[d.path().to_path_buf()]).is_none(), "not executable yet");
        std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o755)).unwrap();
        assert_eq!(resolve_in("orb", &[d.path().to_path_buf()]), Some(p));
    }
}
