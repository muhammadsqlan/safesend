use crate::heuristics::detect_heuristics;
use crate::labels::{PiiLabel, Span};
use crate::model::ModelDetector;
use crate::policy::apply_policy;
use crate::premask::{premask, project_masked_span};
use crate::session::{ScrubResult, SessionEntityTable};
use crate::settings::GuardOptions;
use anyhow::Result;
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScanResult {
    pub has_findings: bool,
    pub count: usize,
    pub labels: Vec<PiiLabel>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProtectResult {
    pub text: String,
    pub placeholders: Vec<String>,
    pub labels: Vec<PiiLabel>,
}

pub struct ChatGuard {
    options: GuardOptions,
    model: Option<ModelDetector>,
    table: SessionEntityTable,
}

impl ChatGuard {
    pub fn new(options: GuardOptions) -> Result<Self> {
        let model = if options.heuristics_only {
            None
        } else {
            Some(ModelDetector::load(
                options.model_dir.as_deref(),
                options.min_score,
            )?)
        };
        let table = SessionEntityTable::new(options.aliases(), options.keep_set());
        Ok(Self {
            options,
            model,
            table,
        })
    }

    pub fn scan(&self, text: &str) -> Result<ScanResult> {
        let spans = self.detect(text)?;
        let redactable = apply_policy(&spans, &self.options.keep_set());
        let labels: BTreeSet<PiiLabel> = redactable.iter().map(|span| span.label).collect();
        Ok(ScanResult {
            has_findings: !redactable.is_empty(),
            count: redactable.len(),
            labels: labels.into_iter().collect(),
        })
    }

    pub fn protect(&mut self, text: &str) -> Result<ProtectResult> {
        let spans = self.detect(text)?;
        let labels: BTreeSet<PiiLabel> = apply_policy(&spans, &self.options.keep_set())
            .iter()
            .map(|span| span.label)
            .collect();
        let ScrubResult { text, placeholders } = self.table.scrub(text, &spans);
        Ok(ProtectResult {
            text,
            placeholders,
            labels: labels.into_iter().collect(),
        })
    }

    pub fn reveal(&self, text: &str) -> String {
        self.table.rehydrate(text)
    }

    pub fn detect(&self, text: &str) -> Result<Vec<Span>> {
        let heuristic = detect_heuristics(text);
        let Some(model) = &self.model else {
            return Ok(heuristic);
        };
        let map = premask(text, &heuristic);
        let mut contextual = Vec::new();
        for span in model.detect(&map.masked)? {
            if let Some(projected) = project_masked_span(&span, text, &map) {
                contextual.push(projected);
            }
        }
        Ok(heuristic.into_iter().chain(contextual).collect())
    }
}

pub fn scan(text: &str, options: GuardOptions) -> Result<ScanResult> {
    ChatGuard::new(options)?.scan(text)
}

pub fn protect(text: &str, options: GuardOptions) -> Result<ProtectResult> {
    ChatGuard::new(options)?.protect(text)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::settings::ReplacementStyle;

    #[test]
    fn heuristics_only_scan_and_protect() {
        let options = GuardOptions {
            heuristics_only: true,
            replacement_style: ReplacementStyle::Typed,
            ..GuardOptions::default()
        };
        let mut guard = ChatGuard::new(options).unwrap();
        let text = "Email alex@example.com and SSN 472-81-0094.";
        let scan = guard.scan(text).unwrap();
        assert!(scan.has_findings);
        assert_eq!(scan.count, 2);
        let protected = guard.protect(text).unwrap();
        assert!(!protected.text.contains("alex@example.com"));
        assert!(!protected.text.contains("472-81-0094"));
        assert!(protected.text.contains("[EMAIL_1]"));
        assert!(protected.text.contains("[SSN_1]"));
    }

    #[test]
    #[ignore = "requires Rust toolchain plus local ONNX Runtime model execution"]
    fn model_smoke_redacts_name() {
        let mut guard = ChatGuard::new(GuardOptions::default()).unwrap();
        let protected = guard
            .protect("My name is Alex Rivera and my SSN is 472-81-0094.")
            .unwrap();
        assert!(!protected.text.contains("Alex"));
        assert!(!protected.text.contains("Rivera"));
        assert!(!protected.text.contains("472-81-0094"));
    }
}
