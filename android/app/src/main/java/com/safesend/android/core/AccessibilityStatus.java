package com.safesend.android.core;

import android.accessibilityservice.AccessibilityServiceInfo;
import android.content.Context;
import android.view.accessibility.AccessibilityManager;

import com.safesend.android.service.SafeSendAccessibilityService;

import java.util.List;

public final class AccessibilityStatus {
    private AccessibilityStatus() {
    }

    public static boolean isEnabled(Context context) {
        AccessibilityManager manager = (AccessibilityManager) context.getSystemService(
                Context.ACCESSIBILITY_SERVICE
        );
        if (manager == null || !manager.isEnabled()) {
            return false;
        }
        List<AccessibilityServiceInfo> services = manager.getEnabledAccessibilityServiceList(
                AccessibilityServiceInfo.FEEDBACK_ALL_MASK
        );
        String expectedPackage = context.getPackageName();
        String expectedClass = SafeSendAccessibilityService.class.getName();
        for (AccessibilityServiceInfo service : services) {
            if (service.getResolveInfo() == null || service.getResolveInfo().serviceInfo == null) {
                continue;
            }
            if (expectedPackage.equals(service.getResolveInfo().serviceInfo.packageName)
                    && expectedClass.equals(service.getResolveInfo().serviceInfo.name)) {
                return true;
            }
        }
        return false;
    }
}
