use notify::{RecommendedWatcher, RecursiveMode};
use notify_debouncer_mini::{new_debouncer, DebounceEventResult, Debouncer};
use serde::Serialize;
use std::{
    env, fs,
    path::{Path, PathBuf},
    sync::Mutex,
    time::Duration,
};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_window_state::StateFlags;

type FileWatch = Mutex<Option<Debouncer<RecommendedWatcher>>>;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DirEntryItem {
    name: String,
    path: String,
    is_dir: bool,
}

fn extension(path: &Path) -> String {
    path.extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
}

fn is_markdown(path: &Path) -> bool {
    matches!(
        extension(path).as_str(),
        "md" | "markdown" | "mdown" | "mkd"
    )
}

fn normalized(path: &Path) -> Result<String, String> {
    dunce::canonicalize(path)
        .map(|p| p.to_string_lossy().into_owned())
        .map_err(|e| format!("{}: {e}", path.display()))
}

#[tauri::command(async)]
fn read_markdown_file(path: String) -> Result<String, String> {
    if !is_markdown(Path::new(&path)) {
        return Err("请选择 Markdown 文件".into());
    }
    let mut text = fs::read_to_string(path).map_err(|e| e.to_string())?;
    if text.starts_with('\u{feff}') {
        text.remove(0);
    }
    Ok(text)
}

#[tauri::command(async)]
fn write_markdown_file(path: String, content: String) -> Result<(), String> {
    let target = Path::new(&path);
    if !is_markdown(target) {
        return Err("仅允许写入 Markdown 文件".into());
    }
    fs::write(target, content).map_err(|e| e.to_string())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SearchHit {
    path: String,
    name: String,
    line: usize,
    snippet: String,
}

const MAX_SEARCH_FILES: usize = 500;
const MAX_SEARCH_HITS: usize = 100;
const MAX_FILE_BYTES: u64 = 4 * 1024 * 1024;

fn is_skipped_dir(name: &str) -> bool {
    name.starts_with('.')
        || matches!(
            name.to_ascii_lowercase().as_str(),
            "node_modules" | "target" | "dist" | "build" | "__pycache__" | "vendor"
        )
}

fn search_walk(
    dir: &Path,
    needle: &str,
    files_seen: &mut usize,
    hits: &mut Vec<SearchHit>,
) {
    if hits.len() >= MAX_SEARCH_HITS || *files_seen >= MAX_SEARCH_FILES {
        return;
    }
    let Ok(read_dir) = fs::read_dir(dir) else {
        return;
    };
    for entry in read_dir.flatten() {
        if hits.len() >= MAX_SEARCH_HITS || *files_seen >= MAX_SEARCH_FILES {
            break;
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        if is_skipped_dir(&name) {
            continue;
        }
        let path = entry.path();
        let Ok(kind) = entry.file_type() else {
            continue;
        };
        if kind.is_dir() {
            search_walk(&path, needle, files_seen, hits);
        } else if kind.is_file() && is_markdown(&path) {
            if entry.metadata().map(|m| m.len()).unwrap_or(u64::MAX) > MAX_FILE_BYTES {
                continue;
            }
            *files_seen += 1;
            let Ok(content) = fs::read_to_string(&path) else {
                continue;
            };
            let mut file_hits = 0usize;
            for (idx, line) in content.lines().enumerate() {
                if line.to_lowercase().contains(needle) {
                    let trimmed = line.trim();
                    let snippet: String = trimmed.chars().take(120).collect();
                    hits.push(SearchHit {
                        path: path.to_string_lossy().into_owned(),
                        name: name.clone(),
                        line: idx + 1,
                        snippet,
                    });
                    file_hits += 1;
                    if file_hits >= 5 || hits.len() >= MAX_SEARCH_HITS {
                        break;
                    }
                }
            }
        }
    }
}

#[tauri::command(async)]
fn search_dir_markdown(dir: String, query: String) -> Result<Vec<SearchHit>, String> {
    let needle = query.trim().to_lowercase();
    if needle.is_empty() {
        return Ok(Vec::new());
    }
    let root = Path::new(&dir);
    if !root.is_dir() {
        return Ok(Vec::new());
    }
    let mut hits = Vec::new();
    let mut files_seen = 0usize;
    search_walk(root, &needle, &mut files_seen, &mut hits);
    Ok(hits)
}

#[tauri::command(async)]
fn list_dir_entries(dir: String) -> Result<Vec<DirEntryItem>, String> {
    let mut items = Vec::new();
    for entry in fs::read_dir(dir).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let name = entry.file_name().to_string_lossy().into_owned();
        if is_skipped_dir(&name) {
            continue;
        }
        let path = entry.path();
        let kind = entry.file_type().map_err(|e| e.to_string())?;
        if kind.is_dir() || (kind.is_file() && is_markdown(&path)) {
            items.push(DirEntryItem {
                name,
                path: path.to_string_lossy().into_owned(),
                is_dir: kind.is_dir(),
            });
        }
    }
    items.sort_by_cached_key(|item| (!item.is_dir, item.name.to_lowercase()));
    Ok(items)
}

const MAX_LIST_FILES: usize = 2000;

#[tauri::command(async)]
fn list_dir_markdown(dir: String) -> Result<Vec<String>, String> {
    // 复用单层列表的跳过规则和文件类型检查，避免跟随符号链接。
    let mut dirs = vec![dir.clone()];
    let mut files = Vec::new();
    'walk: while let Some(current) = dirs.pop() {
        let children = match list_dir_entries(current.clone()) {
            Ok(items) => items,
            Err(error) if current == dir => return Err(error),
            Err(_) => continue,
        };
        for item in children {
            if item.is_dir {
                dirs.push(item.path);
            } else {
                files.push(item.path);
                if files.len() >= MAX_LIST_FILES {
                    break 'walk;
                }
            }
        }
    }
    files.sort_by_cached_key(|path| path.to_lowercase());
    Ok(files)
}

#[tauri::command(async)]
fn resolve_local_path(app: AppHandle, base_dir: String, target: String) -> Result<String, String> {
    let path = normalized(&Path::new(&base_dir).join(target))?;
    // 本地图像逐个授权，不向 WebView 开放整个磁盘。
    if matches!(
        extension(Path::new(&path)).as_str(),
        "png" | "jpg" | "jpeg" | "webp" | "gif" | "avif" | "svg" | "bmp"
    ) {
        app.asset_protocol_scope()
            .allow_file(&path)
            .map_err(|e| e.to_string())?;
    }
    Ok(path)
}

#[tauri::command]
fn watch_file(app: AppHandle, state: State<'_, FileWatch>, path: String) -> Result<(), String> {
    let file = PathBuf::from(&path);
    let dir = file.parent().ok_or("文件路径无效")?.to_owned();
    // 编辑器可能用重命名替换原文件，监听父目录以保留后续通知。
    let mut watcher = new_debouncer(
        Duration::from_millis(200),
        move |result: DebounceEventResult| match result {
            Ok(events) if events.iter().any(|e| e.path == file) => {
                let _ = app.emit("file-changed", &path);
            }
            Err(e) => eprintln!("watch: {e}"),
            _ => {}
        },
    )
    .map_err(|e| e.to_string())?;
    watcher
        .watcher()
        .watch(&dir, RecursiveMode::NonRecursive)
        .map_err(|e| e.to_string())?;
    *state.lock().map_err(|e| e.to_string())? = Some(watcher);
    Ok(())
}

#[tauri::command]
fn unwatch_file(state: State<'_, FileWatch>) -> Result<(), String> {
    state.lock().map_err(|e| e.to_string())?.take();
    Ok(())
}

fn startup_files(args: impl Iterator<Item = String>, cwd: &Path) -> Vec<String> {
    args.skip(1)
        .map(|arg| cwd.join(arg))
        .filter(|p| is_markdown(p) && p.is_file())
        .filter_map(|p| normalized(&p).ok())
        .collect()
}

#[tauri::command(async)]
fn get_startup_files() -> Vec<String> {
    startup_files(env::args(), &env::current_dir().unwrap_or_default())
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            let files = startup_files(args.into_iter(), Path::new(&cwd));
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.show();
                let _ = window.unminimize();
                let _ = window.set_focus();
                if !files.is_empty() {
                    let _ = window.emit("open-files", files);
                }
            }
        }))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(StateFlags::all() & !StateFlags::DECORATIONS)
                .build(),
        )
        .manage(FileWatch::default())
        .invoke_handler(tauri::generate_handler![
            read_markdown_file,
            write_markdown_file,
            list_dir_entries,
            list_dir_markdown,
            search_dir_markdown,
            resolve_local_path,
            watch_file,
            unwatch_file,
            get_startup_files
        ])
        .run(tauri::generate_context!())
        .expect("failed to run vekmd");
}

#[cfg(test)]
mod tests;
