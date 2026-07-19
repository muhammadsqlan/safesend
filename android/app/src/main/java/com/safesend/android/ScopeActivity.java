package com.safesend.android;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.os.Bundle;
import android.view.View;
import android.widget.ArrayAdapter;
import android.widget.ListView;
import android.widget.RadioButton;
import android.widget.RadioGroup;
import android.widget.TextView;

import com.safesend.android.data.AppPreferences;

import java.text.Collator;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

public final class ScopeActivity extends Activity {
    private final List<AppEntry> apps = new ArrayList<>();
    private ListView appList;
    private TextView appListLabel;
    private TextView scopeError;
    private RadioButton selectedAppsRadio;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_scope);

        RadioGroup radioGroup = findViewById(R.id.scope_radio_group);
        RadioButton allAppsRadio = findViewById(R.id.all_apps_radio);
        selectedAppsRadio = findViewById(R.id.selected_apps_radio);
        appList = findViewById(R.id.app_list);
        appListLabel = findViewById(R.id.app_list_label);
        scopeError = findViewById(R.id.scope_error);

        loadApps();
        ArrayAdapter<String> adapter = new ArrayAdapter<>(
                this,
                android.R.layout.simple_list_item_multiple_choice,
                labelsForApps()
        );
        appList.setAdapter(adapter);

        Set<String> selectedPackages = AppPreferences.getSelectedPackages(this);
        for (int index = 0; index < apps.size(); index++) {
            appList.setItemChecked(index, selectedPackages.contains(apps.get(index).packageName));
        }

        boolean selectedMode = AppPreferences.SCOPE_SELECTED.equals(AppPreferences.getScope(this));
        radioGroup.check(selectedMode ? R.id.selected_apps_radio : R.id.all_apps_radio);
        renderListEnabled(selectedMode);

        radioGroup.setOnCheckedChangeListener((group, checkedId) -> {
            renderListEnabled(checkedId == R.id.selected_apps_radio);
            scopeError.setVisibility(View.GONE);
        });
        appList.setOnItemClickListener((parent, view, position, id) ->
                scopeError.setVisibility(View.GONE)
        );
        findViewById(R.id.save_scope_button).setOnClickListener(view -> saveAndClose());
    }

    private void loadApps() {
        Intent launcherIntent = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER);
        List<ResolveInfo> resolved = getPackageManager().queryIntentActivities(
                launcherIntent,
                PackageManager.MATCH_ALL
        );
        Map<String, AppEntry> unique = new LinkedHashMap<>();
        for (ResolveInfo info : resolved) {
            if (info.activityInfo == null || getPackageName().equals(info.activityInfo.packageName)) {
                continue;
            }
            String packageName = info.activityInfo.packageName;
            String label = String.valueOf(info.loadLabel(getPackageManager()));
            unique.putIfAbsent(packageName, new AppEntry(label, packageName));
        }
        apps.addAll(unique.values());
        Collator collator = Collator.getInstance(Locale.getDefault());
        apps.sort(Comparator.comparing(entry -> entry.label, collator));
    }

    private List<String> labelsForApps() {
        List<String> labels = new ArrayList<>();
        for (AppEntry app : apps) {
            labels.add(app.label);
        }
        return labels;
    }

    private void renderListEnabled(boolean enabled) {
        appList.setEnabled(enabled);
        appList.setAlpha(enabled ? 1f : 0.45f);
        appListLabel.setAlpha(enabled ? 1f : 0.45f);
    }

    private void saveAndClose() {
        boolean selectedMode = selectedAppsRadio.isChecked();
        Set<String> selected = new HashSet<>();
        for (int index = 0; index < apps.size(); index++) {
            if (appList.isItemChecked(index)) {
                selected.add(apps.get(index).packageName);
            }
        }
        if (selectedMode && selected.isEmpty()) {
            scopeError.setVisibility(View.VISIBLE);
            scopeError.announceForAccessibility(getString(R.string.select_apps_prompt));
            return;
        }
        AppPreferences.saveScope(
                this,
                selectedMode ? AppPreferences.SCOPE_SELECTED : AppPreferences.SCOPE_ALL,
                selected
        );
        finish();
    }

    private static final class AppEntry {
        final String label;
        final String packageName;

        AppEntry(String label, String packageName) {
            this.label = label;
            this.packageName = packageName;
        }
    }
}
