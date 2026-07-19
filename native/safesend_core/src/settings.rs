use crate::labels::{PiiLabel, ALL_LABELS};
use crate::policy::default_keep_set;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ReplacementStyle {
    #[default]
    Typed,
    Category,
    Dummy,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GuardOptions {
    #[serde(default)]
    pub heuristics_only: bool,
    #[serde(default = "default_replacement_style")]
    pub replacement_style: ReplacementStyle,
    #[serde(default = "default_redact_labels")]
    pub redact_labels: Vec<PiiLabel>,
    #[serde(default)]
    pub keep_labels: Vec<PiiLabel>,
    #[serde(default = "default_min_score")]
    pub min_score: f32,
    #[serde(default)]
    pub model_dir: Option<PathBuf>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Settings {
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default = "default_true")]
    pub inline_assist_enabled: bool,
    #[serde(flatten)]
    pub guard: GuardOptions,
    #[serde(default = "default_redact_shortcut")]
    pub redact_shortcut: String,
    #[serde(default = "default_redact_paste_shortcut")]
    pub redact_paste_shortcut: String,
    #[serde(default = "default_toggle_shortcut")]
    pub toggle_shortcut: String,
    #[serde(default)]
    pub launch_at_login: bool,
}

impl Default for GuardOptions {
    fn default() -> Self {
        Self {
            heuristics_only: false,
            replacement_style: ReplacementStyle::Typed,
            redact_labels: default_redact_labels(),
            keep_labels: Vec::new(),
            min_score: default_min_score(),
            model_dir: None,
        }
    }
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            enabled: true,
            inline_assist_enabled: true,
            guard: GuardOptions::default(),
            redact_shortcut: default_redact_shortcut(),
            redact_paste_shortcut: default_redact_paste_shortcut(),
            toggle_shortcut: default_toggle_shortcut(),
            launch_at_login: false,
        }
    }
}

impl GuardOptions {
    pub fn keep_set(&self) -> HashSet<PiiLabel> {
        if !self.keep_labels.is_empty() {
            return self.keep_labels.iter().copied().collect();
        }
        ALL_LABELS
            .iter()
            .copied()
            .filter(|label| !self.redact_labels.contains(label))
            .collect()
    }

    pub fn aliases(&self) -> HashMap<PiiLabel, String> {
        match self.replacement_style {
            ReplacementStyle::Typed => HashMap::new(),
            ReplacementStyle::Dummy => ALL_LABELS
                .iter()
                .copied()
                .map(|label| (label, "DUMMY".to_string()))
                .collect(),
            ReplacementStyle::Category => [
                (PiiLabel::GivenName, "NAME"),
                (PiiLabel::Surname, "NAME"),
                (PiiLabel::Email, "EMAIL"),
                (PiiLabel::Phone, "PHONE"),
                (PiiLabel::Url, "URL"),
                (PiiLabel::TaxId, "TAX_ID"),
                (PiiLabel::BankAccount, "BANK_ACCOUNT"),
                (PiiLabel::RoutingNumber, "ROUTING"),
                (PiiLabel::GovernmentId, "GOV_ID"),
                (PiiLabel::Passport, "PASSPORT"),
                (PiiLabel::DriversLicense, "LICENSE"),
                (PiiLabel::BuildingNumber, "ADDRESS"),
                (PiiLabel::StreetName, "ADDRESS"),
                (PiiLabel::SecondaryAddress, "ADDRESS"),
                (PiiLabel::City, "CITY"),
                (PiiLabel::State, "STATE"),
                (PiiLabel::ZipCode, "ZIP"),
                (PiiLabel::Ssn, "SSN"),
                (PiiLabel::CreditCard, "CARD"),
                (PiiLabel::IpAddress, "IP"),
            ]
            .into_iter()
            .map(|(label, alias)| (label, alias.to_string()))
            .collect(),
        }
    }
}

fn default_true() -> bool {
    true
}

fn default_replacement_style() -> ReplacementStyle {
    ReplacementStyle::Typed
}

fn default_min_score() -> f32 {
    0.4
}

fn default_redact_shortcut() -> String {
    "Ctrl+Alt+R".to_string()
}

fn default_redact_paste_shortcut() -> String {
    "Ctrl+Alt+V".to_string()
}

fn default_toggle_shortcut() -> String {
    "Ctrl+Alt+Shift+R".to_string()
}

fn default_redact_labels() -> Vec<PiiLabel> {
    let keep = default_keep_set();
    ALL_LABELS
        .iter()
        .copied()
        .filter(|label| !keep.contains(label))
        .collect()
}
