use std::sync::Mutex;

use serde::Serialize;
use tauri::{Manager, RunEvent};
use tauri_plugin_shell::{process::{CommandChild, CommandEvent}, ShellExt};
use tokio::sync::watch;

#[derive(Clone, Serialize)]
struct BackendInfo {
  port: u16,
  token: String,
}

struct Backend {
  info: watch::Receiver<Option<BackendInfo>>,
  child: Mutex<Option<CommandChild>>,
}

/// Returns the Go sidecar's port and auth token, waiting until it has started.
#[tauri::command]
async fn backend_info(state: tauri::State<'_, Backend>) -> Result<BackendInfo, String> {
  let mut rx = state.info.clone();
  let info = rx
    .wait_for(|v| v.is_some())
    .await
    .map_err(|_| "backend exited before reporting its port".to_string())?;
  Ok(info.clone().unwrap())
}

/// Stops the Go sidecar before an update installs: Windows can't replace a running .exe.
/// The window relaunches (and starts a new sidecar) once the installer is done.
#[tauri::command]
fn stop_backend(state: tauri::State<'_, Backend>) {
  if let Some(child) = state.child.lock().unwrap().take() {
    let _ = child.kill();
  }
}

fn spawn_backend(app: &tauri::AppHandle) -> Result<Backend, Box<dyn std::error::Error>> {
  let data_dir = app.path().app_data_dir()?;
  std::fs::create_dir_all(&data_dir)?;
  let db = data_dir.join("drt.db");
  let token = uuid::Uuid::new_v4().to_string();

  let (mut rx, child) = app
    .shell()
    .sidecar("drt-server")?
    .args(["-db", &db.to_string_lossy(), "-token", &token])
    .spawn()?;

  let (tx, info) = watch::channel(None);
  tauri::async_runtime::spawn(async move {
    while let Some(event) = rx.recv().await {
      match event {
        CommandEvent::Stdout(line) => {
          let line = String::from_utf8_lossy(&line);
          if let Some(port) = line.trim().strip_prefix("PORT=").and_then(|p| p.parse().ok()) {
            let _ = tx.send(Some(BackendInfo { port, token: token.clone() }));
          }
        }
        CommandEvent::Stderr(line) => log::warn!("drt-server: {}", String::from_utf8_lossy(&line)),
        CommandEvent::Terminated(status) => {
          log::error!("drt-server exited: {:?}", status.code);
          break;
        }
        _ => {}
      }
    }
  });

  Ok(Backend { info, child: Mutex::new(Some(child)) })
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  tauri::Builder::default()
    .plugin(tauri_plugin_shell::init())
    .plugin(tauri_plugin_updater::Builder::new().build())
    .plugin(tauri_plugin_process::init())
    .setup(|app| {
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }
      let backend = spawn_backend(app.handle())?;
      app.manage(backend);
      Ok(())
    })
    .invoke_handler(tauri::generate_handler![backend_info, stop_backend])
    .build(tauri::generate_context!())
    .expect("error while building tauri application")
    .run(|app, event| {
      if let RunEvent::Exit = event {
        if let Some(child) = app.state::<Backend>().child.lock().unwrap().take() {
          let _ = child.kill();
        }
      }
    });
}
