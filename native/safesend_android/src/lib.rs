use jni::objects::{JClass, JString};
use jni::sys::{jboolean, jint, jlong, jstring};
use jni::JNIEnv;
use safesend_core::{ChatGuard, GuardOptions, ReplacementStyle};
use std::path::PathBuf;
use std::ptr;
use std::sync::Mutex;

struct NativeGuard {
    guard: Mutex<ChatGuard>,
}

fn throw(env: &mut JNIEnv, message: impl AsRef<str>) {
    let _ = env.throw_new("java/lang/IllegalStateException", message.as_ref());
}

fn to_rust_string(env: &mut JNIEnv, value: &JString) -> Result<String, String> {
    env.get_string(value)
        .map(|text| text.into())
        .map_err(|error| format!("could not read Java string: {error}"))
}

unsafe fn guard_from_handle<'a>(handle: jlong) -> Result<&'a NativeGuard, &'static str> {
    if handle == 0 {
        return Err("SafeSend native guard is not initialized");
    }
    // SAFETY: handles are created by Box::into_raw in nativeCreate and remain
    // valid until the matching nativeDestroy call.
    unsafe { (handle as *const NativeGuard).as_ref() }
        .ok_or("SafeSend native guard handle is invalid")
}

#[no_mangle]
pub extern "system" fn Java_com_safesend_android_core_NativeGuard_nativeCreate(
    mut env: JNIEnv,
    _class: JClass,
    model_dir: JString,
    heuristics_only: jboolean,
) -> jlong {
    let model_dir = match to_rust_string(&mut env, &model_dir) {
        Ok(path) => path,
        Err(error) => {
            throw(&mut env, error);
            return 0;
        }
    };
    let options = GuardOptions {
        heuristics_only: heuristics_only != 0,
        replacement_style: ReplacementStyle::Typed,
        model_dir: Some(PathBuf::from(model_dir)),
        ..GuardOptions::default()
    };
    match ChatGuard::new(options) {
        Ok(guard) => Box::into_raw(Box::new(NativeGuard {
            guard: Mutex::new(guard),
        })) as jlong,
        Err(error) => {
            throw(
                &mut env,
                format!("SafeSend model could not start: {error:#}"),
            );
            0
        }
    }
}

#[no_mangle]
pub extern "system" fn Java_com_safesend_android_core_NativeGuard_nativeScanCount(
    mut env: JNIEnv,
    _class: JClass,
    handle: jlong,
    text: JString,
) -> jint {
    let text = match to_rust_string(&mut env, &text) {
        Ok(text) => text,
        Err(error) => {
            throw(&mut env, error);
            return -1;
        }
    };
    let guard = match unsafe { guard_from_handle(handle) } {
        Ok(guard) => guard,
        Err(error) => {
            throw(&mut env, error);
            return -1;
        }
    };
    let guard = match guard.guard.lock() {
        Ok(guard) => guard,
        Err(_) => {
            throw(&mut env, "SafeSend native guard lock was poisoned");
            return -1;
        }
    };
    match guard.scan(&text) {
        Ok(result) => result.count.min(jint::MAX as usize) as jint,
        Err(error) => {
            throw(&mut env, format!("SafeSend could not scan text: {error:#}"));
            -1
        }
    }
}

#[no_mangle]
pub extern "system" fn Java_com_safesend_android_core_NativeGuard_nativeProtect(
    mut env: JNIEnv,
    _class: JClass,
    handle: jlong,
    text: JString,
) -> jstring {
    let text = match to_rust_string(&mut env, &text) {
        Ok(text) => text,
        Err(error) => {
            throw(&mut env, error);
            return ptr::null_mut();
        }
    };
    let guard = match unsafe { guard_from_handle(handle) } {
        Ok(guard) => guard,
        Err(error) => {
            throw(&mut env, error);
            return ptr::null_mut();
        }
    };
    let mut guard = match guard.guard.lock() {
        Ok(guard) => guard,
        Err(_) => {
            throw(&mut env, "SafeSend native guard lock was poisoned");
            return ptr::null_mut();
        }
    };
    match guard.protect(&text) {
        Ok(result) => match env.new_string(result.text) {
            Ok(value) => value.into_raw(),
            Err(error) => {
                throw(
                    &mut env,
                    format!("could not return protected text: {error}"),
                );
                ptr::null_mut()
            }
        },
        Err(error) => {
            throw(
                &mut env,
                format!("SafeSend could not protect text: {error:#}"),
            );
            ptr::null_mut()
        }
    }
}

#[no_mangle]
pub extern "system" fn Java_com_safesend_android_core_NativeGuard_nativeDestroy(
    _env: JNIEnv,
    _class: JClass,
    handle: jlong,
) {
    if handle != 0 {
        // SAFETY: this is the sole owner reconstructed from nativeCreate.
        unsafe { drop(Box::from_raw(handle as *mut NativeGuard)) };
    }
}
