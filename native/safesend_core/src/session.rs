use crate::labels::{PiiLabel, Span};
use crate::policy::apply_policy;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};

pub type PlaceholderAliases = HashMap<PiiLabel, String>;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScrubResult {
    pub text: String,
    pub placeholders: Vec<String>,
}

#[derive(Debug, Clone)]
pub struct SessionEntityTable {
    aliases: PlaceholderAliases,
    keep_labels: HashSet<PiiLabel>,
    forward: HashMap<String, String>,
    reverse: HashMap<String, String>,
    counters: HashMap<String, usize>,
}

impl SessionEntityTable {
    pub fn new(aliases: PlaceholderAliases, keep_labels: HashSet<PiiLabel>) -> Self {
        Self {
            aliases,
            keep_labels,
            forward: HashMap::new(),
            reverse: HashMap::new(),
            counters: HashMap::new(),
        }
    }

    pub fn placeholder_for(&mut self, label: PiiLabel, value: &str) -> String {
        let normalized = value
            .to_lowercase()
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ");
        let key = format!("{label}:{normalized}");
        if let Some(existing) = self.forward.get(&key) {
            return existing.clone();
        }

        let name = self
            .aliases
            .get(&label)
            .cloned()
            .unwrap_or_else(|| label.as_str().to_string());
        let next = self.counters.get(&name).copied().unwrap_or(0) + 1;
        self.counters.insert(name.clone(), next);
        let token = format!("[{name}_{next}]");
        self.forward.insert(key, token.clone());
        self.reverse.insert(token.clone(), value.to_string());
        token
    }

    pub fn scrub(&mut self, raw: &str, spans: &[Span]) -> ScrubResult {
        let redactable = apply_policy(spans, &self.keep_labels);
        let mut text = raw.to_string();
        let mut placeholders = Vec::new();
        for span in redactable {
            if span.start > span.end || span.end > text.len() {
                continue;
            }
            let token = self.placeholder_for(span.label, &span.text);
            placeholders.push(token.clone());
            text.replace_range(span.start..span.end, &token);
        }
        placeholders.reverse();
        ScrubResult { text, placeholders }
    }

    pub fn rehydrate(&self, text: &str) -> String {
        static PLACEHOLDER_RE: once_cell::sync::Lazy<regex::Regex> =
            once_cell::sync::Lazy::new(|| regex::Regex::new(r"\[[A-Z][A-Z_]*_\d+\]").unwrap());

        PLACEHOLDER_RE
            .replace_all(text, |caps: &regex::Captures<'_>| {
                self.reverse
                    .get(caps.get(0).unwrap().as_str())
                    .cloned()
                    .unwrap_or_else(|| caps.get(0).unwrap().as_str().to_string())
            })
            .to_string()
    }
}
