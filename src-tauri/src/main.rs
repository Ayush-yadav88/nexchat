#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
use tauri::Manager;
use tauri_plugin_deep_link::DeepLinkExt;
fn main() {
    tauri::Builder::default()
        // NexChat media permission: only the trusted main local app, not external pages.
        .on_permission_request(|webview, kind| {
            use tauri::webview::{PermissionKind, PermissionResponse};
            let trusted = webview.label() == "main" && webview.url().is_ok_and(|url| {
                (url.scheme() == "tauri" && url.host_str() == Some("localhost"))
                || (cfg!(debug_assertions) && url.scheme() == "http" && url.host_str() == Some("127.0.0.1") && url.port() == Some(1420))
            });
            match kind {
                PermissionKind::Camera | PermissionKind::Microphone if trusted => PermissionResponse::Allow,
                PermissionKind::Camera | PermissionKind::Microphone => PermissionResponse::Deny,
                _ => PermissionResponse::Default,
            }
        })
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.show(); let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_deep_link::init())
        .setup(|app| {
            #[cfg(target_os = "linux")]
            if cfg!(debug_assertions) {
                if let Err(e) = app.deep_link().register_all() {
                    eprintln!("Deep link registration failed: {e}");
                }
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("NexChat failed to start");
}
