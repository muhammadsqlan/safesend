package com.safesend.android.service;

import android.accessibilityservice.AccessibilityService;
import android.accessibilityservice.AccessibilityServiceInfo;
import android.content.Context;
import android.graphics.PixelFormat;
import android.graphics.Rect;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.Settings;
import android.text.InputType;
import android.text.TextUtils;
import android.util.Log;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import android.widget.Button;

import com.safesend.android.R;
import com.safesend.android.core.ModelInstaller;
import com.safesend.android.core.NativeGuard;
import com.safesend.android.data.AppPreferences;

import java.io.File;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class SafeSendAccessibilityService extends AccessibilityService {
    private static final String TAG = "SafeSendService";
    private static final long SCAN_DEBOUNCE_MS = 360L;
    private static final long UNDO_WINDOW_MS = 8_000L;
    private static final int MAX_TEXT_LENGTH = 6_000;

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final ExecutorService worker = Executors.newSingleThreadExecutor(runnable -> {
        Thread thread = new Thread(runnable, "SafeSendDetector");
        thread.setPriority(Thread.NORM_PRIORITY - 1);
        return thread;
    });

    private WindowManager windowManager;
    private WindowManager.LayoutParams overlayParams;
    private Button overlayButton;
    private boolean overlayAttached;
    private boolean destroyed;
    private boolean modelReady;
    private NativeGuard guard;
    private int generation;
    private AccessibilityNodeInfo candidateNode;
    private String candidateText;
    private String candidatePackage;
    private int candidateCount;
    private UndoState undoState;
    private long suppressUntil;
    private String suppressedText;
    private String appliedScopeSignature;

    @Override
    protected void onServiceConnected() {
        super.onServiceConnected();
        windowManager = (WindowManager) getSystemService(Context.WINDOW_SERVICE);
        refreshServiceScope();
        initializeModel();
    }

    @Override
    public void onAccessibilityEvent(AccessibilityEvent event) {
        if (destroyed || event == null) {
            return;
        }
        if (isDefaultInputMethodPackage(stringValue(event.getPackageName()))) {
            return;
        }
        refreshServiceScope();

        AccessibilityNodeInfo node = resolveEditableNode(event);
        if (node == null) {
            if (event.getEventType() == AccessibilityEvent.TYPE_VIEW_CLICKED) {
                clearCandidate();
                if (undoState == null) {
                    hideOverlay();
                }
            } else if (event.getEventType() == AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) {
                String eventPackage = stringValue(event.getPackageName());
                if (!eventPackage.equals(candidatePackage)) {
                    clearCandidate();
                    if (undoState == null) {
                        hideOverlay();
                    }
                }
            }
            return;
        }

        String packageName = stringValue(node.getPackageName());
        String text = stringValue(node.getText());
        if (!allowsNode(node, packageName) || !isScannableText(text)) {
            node.recycle();
            clearCandidate();
            if (undoState == null) {
                hideOverlay();
            }
            return;
        }

        if (undoState != null) {
            if (undoState.packageName.equals(packageName) && undoState.protectedText.equals(text)) {
                node.recycle();
                return;
            }
            clearUndo(false);
        }

        if (SystemClock.uptimeMillis() < suppressUntil && text.equals(suppressedText)) {
            node.recycle();
            return;
        }

        replaceCandidate(node, text, packageName);
        scheduleScan(text, packageName);
    }

    @Override
    public void onInterrupt() {
        clearCandidate();
        clearUndo(false);
        hideOverlay();
    }

    @Override
    public void onDestroy() {
        destroyed = true;
        generation++;
        mainHandler.removeCallbacksAndMessages(null);
        clearCandidate();
        clearUndo(false);
        removeOverlay();
        worker.shutdownNow();
        if (guard != null) {
            guard.close();
            guard = null;
        }
        super.onDestroy();
    }

    private void initializeModel() {
        worker.execute(() -> {
            NativeGuard loaded = null;
            try {
                File modelDirectory = ModelInstaller.ensureInstalled(getApplicationContext());
                loaded = new NativeGuard(modelDirectory, false);
                Log.i(TAG, "On-device Rampart model is ready");
            } catch (Throwable modelError) {
                Log.e(TAG, "Rampart model failed; using structured local detection", modelError);
                try {
                    File modelDirectory = new File(getNoBackupFilesDir(), "heuristics");
                    loaded = new NativeGuard(modelDirectory, true);
                } catch (Throwable fallbackError) {
                    Log.e(TAG, "SafeSend native detector could not start", fallbackError);
                }
            }

            NativeGuard finalLoaded = loaded;
            mainHandler.post(() -> {
                if (destroyed) {
                    if (finalLoaded != null) {
                        finalLoaded.close();
                    }
                    return;
                }
                guard = finalLoaded;
                modelReady = finalLoaded != null;
                if (modelReady) {
                    scanFocusedField();
                }
            });
        });
    }

    private void scanFocusedField() {
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) {
            return;
        }
        AccessibilityNodeInfo focused = root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT);
        root.recycle();
        if (focused == null || !isEligibleEditableNode(focused)) {
            if (focused != null) {
                focused.recycle();
            }
            return;
        }
        String packageName = stringValue(focused.getPackageName());
        String text = stringValue(focused.getText());
        if (!allowsNode(focused, packageName) || !isScannableText(text)) {
            focused.recycle();
            return;
        }
        replaceCandidate(focused, text, packageName);
        scheduleScan(text, packageName);
    }

    private void scheduleScan(String text, String packageName) {
        generation++;
        int scanGeneration = generation;
        mainHandler.removeCallbacks(scanRunnable);
        if (!modelReady || guard == null) {
            if (undoState == null) {
                hideOverlay();
            }
            return;
        }
        pendingScan = new ScanRequest(scanGeneration, text, packageName);
        mainHandler.postDelayed(scanRunnable, SCAN_DEBOUNCE_MS);
    }

    private ScanRequest pendingScan;
    private final Runnable scanRunnable = () -> {
        ScanRequest request = pendingScan;
        if (request == null || guard == null || destroyed) {
            return;
        }
        worker.execute(() -> {
            int count;
            try {
                count = guard.scanCount(request.text);
            } catch (Throwable error) {
                Log.e(TAG, "Text scan failed", error);
                count = 0;
            }
            int finalCount = count;
            mainHandler.post(() -> {
                if (destroyed
                        || request.generation != generation
                        || !request.text.equals(candidateText)
                        || !request.packageName.equals(candidatePackage)
                        || undoState != null) {
                    return;
                }
                candidateCount = finalCount;
                if (finalCount > 0) {
                    showProtectOverlay(finalCount);
                } else {
                    hideOverlay();
                }
            });
        });
    };

    private void protectCandidate() {
        if (guard == null || candidateNode == null || candidateText == null || candidateCount <= 0) {
            return;
        }
        final String original = candidateText;
        final String packageName = candidatePackage;
        final int actionGeneration = ++generation;
        overlayButton.setEnabled(false);
        overlayButton.setText(R.string.protecting);
        overlayButton.setCompoundDrawablesRelativeWithIntrinsicBounds(
                R.drawable.ic_shield_white,
                0,
                0,
                0
        );

        worker.execute(() -> {
            String protectedText;
            try {
                protectedText = guard.protect(original);
            } catch (Throwable error) {
                Log.e(TAG, "Text protection failed", error);
                protectedText = original;
            }
            String result = protectedText;
            mainHandler.post(() -> applyProtectedText(
                    actionGeneration,
                    packageName,
                    original,
                    result
            ));
        });
    }

    private void applyProtectedText(
            int actionGeneration,
            String packageName,
            String original,
            String protectedText
    ) {
        if (destroyed || actionGeneration != generation || TextUtils.equals(original, protectedText)) {
            hideOverlay();
            return;
        }
        AccessibilityNodeInfo target = currentFocusedEditableNode(packageName, original);
        if (target == null && candidateNode != null) {
            target = AccessibilityNodeInfo.obtain(candidateNode);
        }
        if (target == null) {
            hideOverlay();
            return;
        }

        Bundle arguments = new Bundle();
        arguments.putCharSequence(
                AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE,
                protectedText
        );
        boolean changed = target.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, arguments);
        if (!changed) {
            target.recycle();
            hideOverlay();
            return;
        }

        clearCandidate();
        undoState = new UndoState(
                packageName,
                original,
                protectedText,
                AccessibilityNodeInfo.obtain(target)
        );
        target.recycle();
        showUndoOverlay();
        mainHandler.postDelayed(undoExpiryRunnable, UNDO_WINDOW_MS);
    }

    private void undoProtection() {
        UndoState state = undoState;
        if (state == null) {
            return;
        }
        AccessibilityNodeInfo target = currentFocusedEditableNode(
                state.packageName,
                state.protectedText
        );
        if (target == null) {
            target = AccessibilityNodeInfo.obtain(state.node);
        }
        Bundle arguments = new Bundle();
        arguments.putCharSequence(
                AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE,
                state.originalText
        );
        target.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, arguments);
        target.recycle();
        suppressedText = state.originalText;
        suppressUntil = SystemClock.uptimeMillis() + 1_200L;
        clearUndo(true);
    }

    private final Runnable undoExpiryRunnable = () -> clearUndo(true);

    private void showProtectOverlay(int count) {
        ensureOverlay();
        positionOverlay(candidateNode);
        overlayButton.setBackgroundResource(R.drawable.bg_overlay_protect);
        overlayButton.setTextColor(getColor(R.color.safe_white));
        overlayButton.setText(getString(R.string.protect_count, count));
        overlayButton.setContentDescription(getString(R.string.protect_count, count));
        overlayButton.setCompoundDrawablesRelativeWithIntrinsicBounds(
                R.drawable.ic_shield_white,
                0,
                0,
                0
        );
        overlayButton.setCompoundDrawablePadding(dp(8));
        overlayButton.setEnabled(true);
        overlayButton.setOnClickListener(view -> protectCandidate());
        overlayButton.setVisibility(View.VISIBLE);
        overlayButton.announceForAccessibility(getString(R.string.protect_count, count));
    }

    private void showUndoOverlay() {
        ensureOverlay();
        positionOverlay(undoState == null ? null : undoState.node);
        overlayButton.setBackgroundResource(R.drawable.bg_overlay_undo);
        overlayButton.setTextColor(getColor(R.color.safe_green_dark));
        overlayButton.setText(R.string.undo);
        overlayButton.setContentDescription(getString(R.string.undo));
        overlayButton.setCompoundDrawablesRelativeWithIntrinsicBounds(0, 0, 0, 0);
        overlayButton.setEnabled(true);
        overlayButton.setOnClickListener(view -> undoProtection());
        overlayButton.setVisibility(View.VISIBLE);
        overlayButton.announceForAccessibility(getString(R.string.undo));
    }

    private void ensureOverlay() {
        if (overlayAttached || windowManager == null) {
            return;
        }
        overlayButton = new Button(this);
        overlayButton.setAllCaps(false);
        overlayButton.setMinHeight(dp(56));
        overlayButton.setMinWidth(dp(112));
        overlayButton.setPadding(dp(18), 0, dp(18), 0);
        overlayButton.setTextSize(15f);
        overlayButton.setTextAlignment(View.TEXT_ALIGNMENT_CENTER);
        overlayButton.setElevation(dp(10));
        overlayButton.setStateListAnimator(null);

        overlayParams = new WindowManager.LayoutParams(
                WindowManager.LayoutParams.WRAP_CONTENT,
                WindowManager.LayoutParams.WRAP_CONTENT,
                WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
                        | WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL,
                PixelFormat.TRANSLUCENT
        );
        overlayParams.gravity = Gravity.END | Gravity.TOP;
        overlayParams.x = dp(16);
        overlayParams.y = dp(96);
        overlayParams.setTitle("SafeSend protection");
        windowManager.addView(overlayButton, overlayParams);
        overlayAttached = true;
    }

    private void positionOverlay(AccessibilityNodeInfo node) {
        if (!overlayAttached || overlayButton == null || overlayParams == null || node == null) {
            return;
        }
        Rect bounds = new Rect();
        node.getBoundsInScreen(bounds);
        int desiredY = bounds.top - dp(68);
        if (desiredY < dp(72)) {
            desiredY = bounds.bottom + dp(8);
        }
        int maximumY = getResources().getDisplayMetrics().heightPixels - dp(72);
        overlayParams.y = Math.max(dp(72), Math.min(desiredY, maximumY));
        windowManager.updateViewLayout(overlayButton, overlayParams);
    }

    private void hideOverlay() {
        if (overlayButton != null) {
            overlayButton.setVisibility(View.GONE);
        }
    }

    private void removeOverlay() {
        if (overlayAttached && overlayButton != null && windowManager != null) {
            windowManager.removeView(overlayButton);
        }
        overlayAttached = false;
        overlayButton = null;
        overlayParams = null;
    }

    private AccessibilityNodeInfo resolveEditableNode(AccessibilityEvent event) {
        AccessibilityNodeInfo source = event.getSource();
        if (source != null && isEligibleEditableNode(source)) {
            AccessibilityNodeInfo copy = AccessibilityNodeInfo.obtain(source);
            source.recycle();
            return copy;
        }
        if (source != null) {
            source.recycle();
        }
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) {
            return null;
        }
        AccessibilityNodeInfo focused = root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT);
        root.recycle();
        if (focused != null && isEligibleEditableNode(focused)) {
            return focused;
        }
        if (focused != null) {
            focused.recycle();
        }
        return null;
    }

    private AccessibilityNodeInfo currentFocusedEditableNode(String packageName, String expectedText) {
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) {
            return null;
        }
        AccessibilityNodeInfo focused = root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT);
        root.recycle();
        if (focused == null) {
            return null;
        }
        if (!isEligibleEditableNode(focused)
                || !packageName.equals(stringValue(focused.getPackageName()))
                || !expectedText.equals(stringValue(focused.getText()))) {
            focused.recycle();
            return null;
        }
        return focused;
    }

    private boolean isEligibleEditableNode(AccessibilityNodeInfo node) {
        if (!node.isEditable() || !node.isEnabled() || !node.isVisibleToUser() || node.isPassword()) {
            return false;
        }
        boolean canSetText = node.getActionList().contains(
                AccessibilityNodeInfo.AccessibilityAction.ACTION_SET_TEXT
        );
        return canSetText && !isSensitiveField(node);
    }

    private boolean allowsNode(AccessibilityNodeInfo node, String packageName) {
        if (TextUtils.isEmpty(packageName)) {
            return false;
        }
        if (getPackageName().equals(packageName)) {
            String viewId = stringValue(node.getViewIdResourceName());
            return viewId.endsWith(":id/test_input") || viewId.endsWith("/test_input");
        }
        return AppPreferences.allowsPackage(this, packageName);
    }

    private boolean isSensitiveField(AccessibilityNodeInfo node) {
        int inputType = node.getInputType();
        int variation = inputType & InputType.TYPE_MASK_VARIATION;
        int inputClass = inputType & InputType.TYPE_MASK_CLASS;
        if (inputClass == InputType.TYPE_CLASS_TEXT
                && (variation == InputType.TYPE_TEXT_VARIATION_PASSWORD
                || variation == InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD
                || variation == InputType.TYPE_TEXT_VARIATION_WEB_PASSWORD)) {
            return true;
        }
        if (inputClass == InputType.TYPE_CLASS_NUMBER
                && variation == InputType.TYPE_NUMBER_VARIATION_PASSWORD) {
            return true;
        }

        String metadata = (stringValue(node.getViewIdResourceName()) + " "
                + stringValue(node.getHintText()) + " "
                + stringValue(node.getContentDescription())).toLowerCase(Locale.ROOT);
        String[] blockedTerms = {
                "password", "passwd", "passcode", "one-time", "one time", "otp",
                "verification code", "security code", "pin_code", "pincode", "cvv", "cvc",
                "card number", "credit card", "debit card", "expiry", "expiration"
        };
        for (String term : blockedTerms) {
            if (metadata.contains(term)) {
                return true;
            }
        }
        return false;
    }

    private boolean isScannableText(String text) {
        return !TextUtils.isEmpty(text)
                && text.trim().length() >= 4
                && text.length() <= MAX_TEXT_LENGTH;
    }

    private boolean isDefaultInputMethodPackage(String packageName) {
        if (TextUtils.isEmpty(packageName)) {
            return false;
        }
        String defaultInputMethod = Settings.Secure.getString(
                getContentResolver(),
                Settings.Secure.DEFAULT_INPUT_METHOD
        );
        return defaultInputMethod != null && defaultInputMethod.startsWith(packageName + "/");
    }

    private void replaceCandidate(AccessibilityNodeInfo node, String text, String packageName) {
        if (candidateNode != null) {
            candidateNode.recycle();
        }
        candidateNode = node;
        candidateText = text;
        candidatePackage = packageName;
        candidateCount = 0;
    }

    private void clearCandidate() {
        generation++;
        pendingScan = null;
        mainHandler.removeCallbacks(scanRunnable);
        if (candidateNode != null) {
            candidateNode.recycle();
            candidateNode = null;
        }
        candidateText = null;
        candidatePackage = null;
        candidateCount = 0;
    }

    private void clearUndo(boolean hide) {
        mainHandler.removeCallbacks(undoExpiryRunnable);
        if (undoState != null) {
            undoState.node.recycle();
            undoState = null;
        }
        if (hide) {
            hideOverlay();
        }
    }

    private void refreshServiceScope() {
        String scope = AppPreferences.getScope(this);
        Set<String> selected = AppPreferences.getSelectedPackages(this);
        List<String> packages = new ArrayList<>(selected);
        packages.add(getPackageName());
        packages.sort(String::compareTo);
        String signature = scope + ":" + TextUtils.join(",", packages);
        if (signature.equals(appliedScopeSignature)) {
            return;
        }

        AccessibilityServiceInfo info = getServiceInfo();
        if (info == null) {
            return;
        }
        info.packageNames = AppPreferences.SCOPE_SELECTED.equals(scope)
                ? packages.toArray(new String[0])
                : null;
        setServiceInfo(info);
        appliedScopeSignature = signature;
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private static String stringValue(CharSequence value) {
        return value == null ? "" : value.toString();
    }

    private static final class ScanRequest {
        final int generation;
        final String text;
        final String packageName;

        ScanRequest(int generation, String text, String packageName) {
            this.generation = generation;
            this.text = text;
            this.packageName = packageName;
        }
    }

    private static final class UndoState {
        final String packageName;
        final String originalText;
        final String protectedText;
        final AccessibilityNodeInfo node;

        UndoState(
                String packageName,
                String originalText,
                String protectedText,
                AccessibilityNodeInfo node
        ) {
            this.packageName = packageName;
            this.originalText = originalText;
            this.protectedText = protectedText;
            this.node = node;
        }
    }
}
