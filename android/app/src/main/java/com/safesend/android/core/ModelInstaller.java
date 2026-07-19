package com.safesend.android.core;

import android.content.Context;
import android.content.res.AssetManager;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;

public final class ModelInstaller {
    private static final String MODEL_VERSION = "rampart-q4-v1";
    private static final Object LOCK = new Object();

    private ModelInstaller() {
    }

    public static File ensureInstalled(Context context) throws IOException {
        synchronized (LOCK) {
            File root = new File(context.getNoBackupFilesDir(), MODEL_VERSION);
            File marker = new File(root, ".ready");
            if (marker.isFile()) {
                return root;
            }

            File onnxDir = new File(root, "onnx");
            if (!onnxDir.exists() && !onnxDir.mkdirs()) {
                throw new IOException("Could not create SafeSend model directory");
            }
            copyAsset(context.getAssets(), "model/tokenizer.json", new File(root, "tokenizer.json"));
            copyAsset(
                    context.getAssets(),
                    "model/onnx/model_q4.onnx",
                    new File(onnxDir, "model_q4.onnx")
            );
            if (!marker.createNewFile() && !marker.isFile()) {
                throw new IOException("Could not finish SafeSend model installation");
            }
            return root;
        }
    }

    private static void copyAsset(AssetManager assets, String assetPath, File destination)
            throws IOException {
        File partial = new File(destination.getParentFile(), destination.getName() + ".part");
        try (InputStream input = assets.open(assetPath, AssetManager.ACCESS_STREAMING);
             FileOutputStream output = new FileOutputStream(partial, false)) {
            byte[] buffer = new byte[64 * 1024];
            int read;
            while ((read = input.read(buffer)) != -1) {
                output.write(buffer, 0, read);
            }
            output.getFD().sync();
        }
        if (destination.exists() && !destination.delete()) {
            throw new IOException("Could not replace " + destination.getName());
        }
        if (!partial.renameTo(destination)) {
            throw new IOException("Could not install " + destination.getName());
        }
    }
}
