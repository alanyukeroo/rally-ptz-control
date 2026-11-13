fn main() {
    // The UVC code is shared with the Node helper (helper/native).
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        cc::Build::new()
            .file("../../helper/native/uvc_core.c")
            .flag("-Wno-deprecated-declarations")
            .compile("uvc_core");
        println!("cargo:rerun-if-changed=../../helper/native/uvc_core.c");
        println!("cargo:rerun-if-changed=../../helper/native/uvc_core.h");
        println!("cargo:rustc-link-lib=framework=IOKit");
        println!("cargo:rustc-link-lib=framework=CoreFoundation");
    }
    tauri_build::build()
}
