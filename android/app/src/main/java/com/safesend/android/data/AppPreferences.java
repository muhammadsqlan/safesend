package com.safesend.android.data;

import android.content.Context;
import android.content.SharedPreferences;

import java.util.Collections;
import java.util.HashSet;
import java.util.Set;

public final class AppPreferences {
    public static final String SCOPE_ALL = "all";
    public static final String SCOPE_SELECTED = "selected";

    private static final String FILE_NAME = "safesend_preferences";
    private static final String KEY_DISCLOSURE_ACCEPTED = "disclosure_accepted";
    private static final String KEY_SCOPE = "scope";
    private static final String KEY_SELECTED_PACKAGES = "selected_packages";

    private AppPreferences() {
    }

    private static SharedPreferences preferences(Context context) {
        return context.getSharedPreferences(FILE_NAME, Context.MODE_PRIVATE);
    }

    public static boolean hasAcceptedDisclosure(Context context) {
        return preferences(context).getBoolean(KEY_DISCLOSURE_ACCEPTED, false);
    }

    public static void acceptDisclosure(Context context) {
        preferences(context).edit().putBoolean(KEY_DISCLOSURE_ACCEPTED, true).apply();
    }

    public static String getScope(Context context) {
        return preferences(context).getString(KEY_SCOPE, SCOPE_ALL);
    }

    public static Set<String> getSelectedPackages(Context context) {
        Set<String> stored = preferences(context).getStringSet(
                KEY_SELECTED_PACKAGES,
                Collections.emptySet()
        );
        return new HashSet<>(stored == null ? Collections.emptySet() : stored);
    }

    public static void saveScope(Context context, String scope, Set<String> packages) {
        preferences(context)
                .edit()
                .putString(KEY_SCOPE, scope)
                .putStringSet(KEY_SELECTED_PACKAGES, new HashSet<>(packages))
                .apply();
    }

    public static boolean allowsPackage(Context context, String packageName) {
        if (!SCOPE_SELECTED.equals(getScope(context))) {
            return true;
        }
        return getSelectedPackages(context).contains(packageName);
    }
}
