package com.safesend.android;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;
import android.provider.Settings;
import android.view.View;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;

import com.safesend.android.core.AccessibilityStatus;
import com.safesend.android.core.ModelInstaller;
import com.safesend.android.data.AppPreferences;

import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class MainActivity extends Activity {
    private final ExecutorService preparationExecutor = Executors.newSingleThreadExecutor();
    private LinearLayout statusCard;
    private TextView statusTitle;
    private TextView statusDetail;
    private TextView scopeValue;
    private Button setupButton;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);

        statusCard = findViewById(R.id.status_card);
        statusTitle = findViewById(R.id.status_title);
        statusDetail = findViewById(R.id.status_detail);
        scopeValue = findViewById(R.id.scope_value);
        setupButton = findViewById(R.id.setup_button);

        setupButton.setOnClickListener(view -> openSetup());
        findViewById(R.id.change_scope_button).setOnClickListener(
                view -> startActivity(new Intent(this, ScopeActivity.class))
        );

        EditText testInput = findViewById(R.id.test_input);
        if (savedInstanceState == null && testInput.getText().length() == 0) {
            testInput.setText(R.string.test_hint);
            testInput.setSelection(testInput.length());
        }

        if (!AppPreferences.hasAcceptedDisclosure(this) && savedInstanceState == null) {
            startActivity(new Intent(this, DisclosureActivity.class));
        }

        preparationExecutor.execute(() -> {
            try {
                ModelInstaller.ensureInstalled(getApplicationContext());
            } catch (Exception ignored) {
                // The service retries and reports model-start failures through its state.
            }
        });
    }

    @Override
    protected void onResume() {
        super.onResume();
        renderState();
    }

    private void openSetup() {
        if (!AppPreferences.hasAcceptedDisclosure(this)) {
            startActivity(new Intent(this, DisclosureActivity.class));
            return;
        }
        startActivity(new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS));
    }

    private void renderState() {
        boolean enabled = AccessibilityStatus.isEnabled(this);
        statusTitle.setText(enabled ? R.string.service_on : R.string.service_off);
        statusDetail.setText(enabled ? R.string.service_on_detail : R.string.service_off_detail);
        statusCard.setBackgroundResource(enabled ? R.drawable.bg_status_on : R.drawable.bg_card);
        setupButton.setVisibility(enabled ? View.GONE : View.VISIBLE);

        if (AppPreferences.SCOPE_SELECTED.equals(AppPreferences.getScope(this))) {
            Set<String> packages = AppPreferences.getSelectedPackages(this);
            scopeValue.setText(packages.size() == 1
                    ? "1 selected app"
                    : packages.size() + " selected apps");
        } else {
            scopeValue.setText(R.string.scope_all_apps);
        }
    }

    @Override
    protected void onDestroy() {
        preparationExecutor.shutdownNow();
        super.onDestroy();
    }
}
