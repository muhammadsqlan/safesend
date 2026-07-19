use std::env;
use std::path::PathBuf;
use std::process::Command;

fn main() {
    println!("cargo:rerun-if-changed=resources/safesend.rc");
    println!("cargo:rerun-if-changed=resources/safesend.ico");

    if env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("windows") {
        return;
    }

    if env::var("CARGO_CFG_TARGET_ENV").as_deref() != Ok("gnu") {
        panic!("SafeSend Windows resources currently require the GNU Windows toolchain");
    }

    let out_dir = PathBuf::from(env::var_os("OUT_DIR").expect("OUT_DIR is set by Cargo"));
    let resource = out_dir.join("safesend-resource.o");
    let windres = env::var_os("WINDRES").unwrap_or_else(|| "x86_64-w64-mingw32-windres.exe".into());
    let status = Command::new(windres)
        .args(["--input-format=rc", "--output-format=coff"])
        .arg("resources/safesend.rc")
        .arg(&resource)
        .status()
        .expect("failed to start windres");

    if !status.success() {
        panic!("windres failed with {status}");
    }

    println!("cargo:rustc-link-arg={}", resource.display());
}
