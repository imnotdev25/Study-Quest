//! Disk sync for Study Quest: mirrors progress to ~/.study-quest/state.json and writes
//! individual Obsidian-ready Markdown notes under ~/.study-quest/notes/<book>/<topic>.md.

use std::collections::HashSet;
use std::path::{Component, Path, PathBuf};
use std::time::UNIX_EPOCH;

use crate::platform;

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteFile {
    pub rel_path: String,
    pub content: String,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageInfo {
    pub dir: String,
    pub state_file: String,
    pub notes_dir: String,
    pub state_exists: bool,
    pub note_count: usize,
    pub last_saved_ms: u64,
}

pub fn base_dir() -> PathBuf {
    platform::home().join(".study-quest")
}

pub fn state_path() -> PathBuf {
    base_dir().join("state.json")
}

pub fn notes_dir() -> PathBuf {
    base_dir().join("notes")
}

fn safe_rel(rel: &str) -> Option<PathBuf> {
    let p = Path::new(rel);
    if p.is_absolute() {
        return None;
    }
    let mut clean = PathBuf::new();
    for c in p.components() {
        match c {
            Component::Normal(seg) => clean.push(seg),
            _ => return None,
        }
    }
    if clean.as_os_str().is_empty() { None } else { Some(clean) }
}

fn write_atomic(path: &Path, contents: &str) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let tmp = path.with_extension("tmp");
    std::fs::write(&tmp, contents).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, path).map_err(|e| e.to_string())
}

fn collect_md(dir: &Path, root: &Path, out: &mut Vec<PathBuf>) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    for e in entries.flatten() {
        let p = e.path();
        if p.is_dir() {
            collect_md(&p, root, out);
        } else if p.extension().map_or(false, |x| x == "md") {
            if let Ok(rel) = p.strip_prefix(root) {
                out.push(rel.to_path_buf());
            }
        }
    }
}

#[tauri::command]
pub fn load_disk_state() -> Result<Option<String>, String> {
    let p = state_path();
    if !p.exists() {
        return Ok(None);
    }
    std::fs::read_to_string(&p).map(Some).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn save_disk_state(state_json: String, notes: Vec<NoteFile>) -> Result<StorageInfo, String> {
    write_atomic(&state_path(), &state_json)?;

    let ndir = notes_dir();
    std::fs::create_dir_all(&ndir).map_err(|e| e.to_string())?;

    let mut wanted = HashSet::new();
    for nf in notes {
        let Some(rel) = safe_rel(&nf.rel_path) else { continue };
        wanted.insert(rel.clone());
        let full = ndir.join(&rel);
        if std::fs::read_to_string(&full).ok().as_deref() != Some(nf.content.as_str()) {
            write_atomic(&full, &nf.content)?;
        }
    }

    let mut existing = Vec::new();
    collect_md(&ndir, &ndir, &mut existing);
    for rel in existing {
        if !wanted.contains(&rel) {
            let _ = std::fs::remove_file(ndir.join(&rel));
        }
    }

    storage_info()
}

#[tauri::command]
pub fn reset_disk_state() -> Result<(), String> {
    let sp = state_path();
    if sp.exists() {
        std::fs::remove_file(&sp).map_err(|e| e.to_string())?;
    }
    let ndir = notes_dir();
    if ndir.exists() {
        std::fs::remove_dir_all(&ndir).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn storage_info() -> Result<StorageInfo, String> {
    let sp = state_path();
    let ndir = notes_dir();
    let mut existing = Vec::new();
    collect_md(&ndir, &ndir, &mut existing);
    let last_saved_ms = std::fs::metadata(&sp)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    Ok(StorageInfo {
        dir: platform::slash(&base_dir()),
        state_file: platform::slash(&sp),
        notes_dir: platform::slash(&ndir),
        state_exists: sp.exists(),
        note_count: existing.len(),
        last_saved_ms,
    })
}

#[tauri::command]
pub fn reveal_notes() -> Result<(), String> {
    let ndir = notes_dir();
    std::fs::create_dir_all(&ndir).map_err(|e| e.to_string())?;
    platform::open(&ndir.to_string_lossy())
}
