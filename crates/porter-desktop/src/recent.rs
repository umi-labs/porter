//! Recently opened projects, newest first, kept in `<config dir>/porter/recent.json`.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::vm::verdict::Level;

const MAX: usize = 20;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RecentProject {
    pub path: PathBuf,
    /// Where the project stood when it was last open here. Not read afresh: opening every
    /// project's database to list them would be slow, and can change it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub status: Option<Status>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Status {
    pub level: Level,
    pub title: String,
    pub errors: u64,
    pub warnings: u64,
    /// Errors on the mapping, which are not among the stored issues.
    #[serde(default)]
    pub mapping: u64,
    /// RFC 3339.
    pub at: String,
}

fn file() -> Option<PathBuf> {
    dirs::config_dir().map(|d| d.join("porter").join("recent.json"))
}

pub fn load() -> Vec<RecentProject> {
    file().map(|f| load_from(&f)).unwrap_or_default()
}

/// Moves `path` to the top of the list. A failure to save only costs the list, so it is logged.
pub fn push(path: &Path) {
    let Some(f) = file() else {
        eprintln!("porter-desktop: no config directory; recent projects not saved");
        return;
    };
    if let Err(e) = push_to(&f, path) {
        eprintln!("porter-desktop: could not save {}: {e:#}", f.display());
    }
}

/// Records where the project stands, if it is in the list.
pub fn set_status(path: &Path, status: Status) {
    let Some(f) = file() else { return };
    if let Err(e) = set_status_in(&f, path, status) {
        eprintln!("porter-desktop: could not save {}: {e:#}", f.display());
    }
}

fn set_status_in(file: &Path, path: &Path, status: Status) -> anyhow::Result<()> {
    let path = path.canonicalize().unwrap_or_else(|_| path.to_path_buf());
    let mut list = load_from(file);
    if let Some(r) = list.iter_mut().find(|r| r.path == path) {
        r.status = Some(status);
        save(file, &list)?;
    }
    Ok(())
}

fn save(file: &Path, list: &[RecentProject]) -> anyhow::Result<()> {
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir)?;
    }
    porter_engine::mapping::edit::write_atomic(file, &serde_json::to_string_pretty(list)?)
}

fn load_from(file: &Path) -> Vec<RecentProject> {
    let bytes = match std::fs::read(file) {
        Ok(b) => b,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Vec::new(),
        Err(e) => {
            eprintln!("porter-desktop: could not read {}: {e}", file.display());
            return Vec::new();
        }
    };
    serde_json::from_slice(&bytes).unwrap_or_else(|e| {
        eprintln!("porter-desktop: ignoring corrupt {}: {e}", file.display());
        Vec::new()
    })
}

fn push_to(file: &Path, path: &Path) -> anyhow::Result<()> {
    let path = path.canonicalize().unwrap_or_else(|_| path.to_path_buf());
    let mut list = load_from(file);
    let status = list
        .iter()
        .find(|r| r.path == path)
        .and_then(|r| r.status.clone());
    list.retain(|r| r.path != path);
    list.insert(0, RecentProject { path, status });
    list.truncate(MAX);
    save(file, &list)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recent_dedupes_and_caps() {
        let d = tempfile::tempdir().unwrap();
        let file = d.path().join("porter/recent.json");
        for i in 0..25 {
            push_to(&file, Path::new(&format!("/p/{i}"))).unwrap();
        }
        push_to(&file, Path::new("/p/10")).unwrap();
        let list = load_from(&file);
        assert_eq!(list.len(), MAX);
        assert_eq!(list[0].path, Path::new("/p/10"));
        assert_eq!(list[1].path, Path::new("/p/24"));
        assert_eq!(
            list.iter().filter(|r| r.path == Path::new("/p/10")).count(),
            1
        );
        assert!(!list.iter().any(|r| r.path == Path::new("/p/0")));
    }

    #[test]
    fn recent_survives_corrupt_file() {
        let d = tempfile::tempdir().unwrap();
        let file = d.path().join("recent.json");
        std::fs::write(&file, "{not json").unwrap();
        assert!(load_from(&file).is_empty());
        push_to(&file, Path::new("/p/a")).unwrap();
        assert_eq!(
            load_from(&file),
            vec![RecentProject {
                path: "/p/a".into(),
                status: None,
            }]
        );
    }

    #[test]
    fn a_status_is_kept_when_the_project_is_opened_again() {
        let d = tempfile::tempdir().unwrap();
        let file = d.path().join("recent.json");
        // A list written before statuses existed still reads.
        std::fs::write(&file, r#"[{"path":"/p/a"}]"#).unwrap();
        let status = Status {
            level: Level::Blocked,
            title: "Not ready to apply".into(),
            errors: 3,
            warnings: 0,
            mapping: 0,
            at: "2026-12-22T10:00:00Z".into(),
        };
        set_status_in(&file, Path::new("/p/a"), status.clone()).unwrap();
        push_to(&file, Path::new("/p/b")).unwrap();
        push_to(&file, Path::new("/p/a")).unwrap();
        let list = load_from(&file);
        assert_eq!(list[0].status, Some(status.clone()));
        // A project that is not listed is not added by its status.
        set_status_in(&file, Path::new("/p/zzz"), status).unwrap();
        assert_eq!(load_from(&file).len(), 2);
    }
}
