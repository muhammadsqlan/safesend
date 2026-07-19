package com.safesend.android;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;
import android.provider.Settings;
import android.widget.Button;
import android.widget.CheckBox;

import com.safesend.android.data.AppPreferences;

public final class DisclosureActivity extends Activity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_disclosure);

        CheckBox consent = findViewById(R.id.consent_checkbox);
        Button openSettings = findViewById(R.id.open_settings_button);
        consent.setOnCheckedChangeListener((button, checked) -> openSettings.setEnabled(checked));
        openSettings.setOnClickListener(view -> {
            AppPreferences.acceptDisclosure(this);
            startActivity(new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS));
            finish();
        });
    }
}
