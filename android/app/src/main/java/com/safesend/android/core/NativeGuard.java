package com.safesend.android.core;

import java.io.File;

public final class NativeGuard implements AutoCloseable {
    static {
        System.loadLibrary("onnxruntime");
        System.loadLibrary("safesend_android");
    }

    private long handle;

    public NativeGuard(File modelDirectory, boolean heuristicsOnly) {
        handle = nativeCreate(modelDirectory.getAbsolutePath(), heuristicsOnly);
        if (handle == 0) {
            throw new IllegalStateException("SafeSend native guard did not start");
        }
    }

    public synchronized int scanCount(String text) {
        ensureOpen();
        return nativeScanCount(handle, text);
    }

    public synchronized String protect(String text) {
        ensureOpen();
        return nativeProtect(handle, text);
    }

    private void ensureOpen() {
        if (handle == 0) {
            throw new IllegalStateException("SafeSend native guard is closed");
        }
    }

    @Override
    public synchronized void close() {
        if (handle != 0) {
            nativeDestroy(handle);
            handle = 0;
        }
    }

    private static native long nativeCreate(String modelDirectory, boolean heuristicsOnly);

    private static native int nativeScanCount(long handle, String text);

    private static native String nativeProtect(long handle, String text);

    private static native void nativeDestroy(long handle);
}
