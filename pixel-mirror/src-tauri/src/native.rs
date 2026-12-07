#[cfg(windows)]
mod windows {
    use std::ffi::c_void;
    use std::ptr::{null, null_mut};
    use std::thread;
    use std::time::Duration;
    use tauri::{AppHandle, Manager};

    type Hwnd = *mut c_void;
    type Hrgn = *mut c_void;

    #[link(name = "user32")]
    extern "system" {
        fn FindWindowW(class: *const u16, title: *const u16) -> Hwnd;
        fn GetWindowThreadProcessId(window: Hwnd, process: *mut u32) -> u32;
        fn SetWindowPos(window: Hwnd, after: Hwnd, x: i32, y: i32, width: i32, height: i32, flags: u32) -> i32;
        fn SetWindowRgn(window: Hwnd, region: Hrgn, redraw: i32) -> i32;
        fn ShowWindow(window: Hwnd, command: i32) -> i32;
        fn IsWindow(window: Hwnd) -> i32;
    }
    #[link(name = "gdi32")]
    extern "system" {
        fn CreateRectRgn(left: i32, top: i32, right: i32, bottom: i32) -> Hrgn;
        fn CreateRoundRectRgn(left: i32, top: i32, right: i32, bottom: i32, ellipse_width: i32, ellipse_height: i32) -> Hrgn;
        fn CombineRgn(destination: Hrgn, source1: Hrgn, source2: Hrgn, mode: i32) -> i32;
        fn DeleteObject(object: Hrgn) -> i32;
    }

    const TOPMOST: Hwnd = -1isize as Hwnd;
    const SWP_NOACTIVATE: u32 = 0x0010;
    const SWP_SHOWWINDOW: u32 = 0x0040;
    const RGN_DIFF: i32 = 4;

    fn stream_window(pid: u32) -> Option<Hwnd> {
        let title: Vec<u16> = "Pixel Mirror Screen".encode_utf16().chain(Some(0)).collect();
        let window = unsafe { FindWindowW(null(), title.as_ptr()) };
        if window.is_null() { return None; }
        let mut owner = 0;
        unsafe { GetWindowThreadProcessId(window, &mut owner); }
        (owner == pid).then_some(window)
    }

    fn set_ring(window: Hwnd, width: i32, height: i32, scale: f64, cutout: bool) {
        unsafe {
            if !cutout {
                SetWindowRgn(window, null_mut(), 1);
                return;
            }
            let outer = CreateRectRgn(0, 0, width, height);
            let left = (15.0 * scale).round() as i32;
            let top = (20.0 * scale).round() as i32;
            let right = width - (69.0 * scale).round() as i32;
            let bottom = height - (20.0 * scale).round() as i32;
            let radius = (80.0 * scale).round() as i32;
            let hole = CreateRoundRectRgn(left, top, right, bottom, radius, radius);
            if !outer.is_null() && !hole.is_null() {
                CombineRgn(outer, outer, hole, RGN_DIFF);
                if SetWindowRgn(window, outer, 1) == 0 { DeleteObject(outer); }
            } else if !outer.is_null() { DeleteObject(outer); }
            if !hole.is_null() { DeleteObject(hole); }
        }
    }

    // Keep scrcpy as a native, input-capable window behind the transparent bezel.
    // The bezel's window region excludes the screen so touch and keyboard input
    // reach scrcpy directly. No video is decoded or copied in the Tauri webview.
    pub fn start_alignment(app: AppHandle, process_id: impl Fn() -> Option<u32> + Send + 'static) {
        thread::spawn(move || {
            let mut last: Option<(i32, i32, i32, i32, u32)> = None;
            let mut ring_cut = false;
            loop {
                let Some(phone) = app.get_webview_window("phone") else { break; };
                let Ok(hwnd) = phone.hwnd() else { break; };
                let phone_hwnd = hwnd.0 as Hwnd;
                if unsafe { IsWindow(phone_hwnd) } == 0 { break; }
                let pid = process_id();
                let stream = pid.and_then(stream_window);
                let shown = phone.is_visible().unwrap_or(false);
                let position = phone.outer_position().ok();
                let size = phone.inner_size().ok();
                let scale = phone.scale_factor().unwrap_or(1.0);
                if let (Some(position), Some(size)) = (position, size) {
                    let compact = (size.width as f64 / scale) < 300.0;
                    let dimensions = (position.x, position.y, size.width as i32, size.height as i32, pid.unwrap_or(0));
                    if let Some(stream) = stream {
                        if !shown || compact {
                            unsafe { ShowWindow(stream, 0); }
                            if ring_cut { set_ring(phone_hwnd, size.width as i32, size.height as i32, scale, false); ring_cut = false; }
                        } else if last != Some(dimensions) || !ring_cut {
                            let x = position.x + (15.0 * scale).round() as i32;
                            let y = position.y + (20.0 * scale).round() as i32;
                            let width = size.width as i32 - (84.0 * scale).round() as i32;
                            let height = size.height as i32 - (40.0 * scale).round() as i32;
                            unsafe {
                                SetWindowPos(stream, TOPMOST, x, y, width, height, SWP_NOACTIVATE | SWP_SHOWWINDOW);
                                SetWindowPos(phone_hwnd, TOPMOST, position.x, position.y, size.width as i32, size.height as i32, SWP_NOACTIVATE);
                            }
                            set_ring(phone_hwnd, size.width as i32, size.height as i32, scale, true);
                            ring_cut = true;
                        }
                    } else if ring_cut {
                        set_ring(phone_hwnd, size.width as i32, size.height as i32, scale, false);
                        ring_cut = false;
                    }
                    last = Some(dimensions);
                }
                thread::sleep(Duration::from_millis(180));
            }
        });
    }
}

#[cfg(windows)]
pub use windows::start_alignment;
