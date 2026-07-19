use crate::labels::{PiiLabel, Span, SpanSource};
use crate::validators::{is_luhn_valid, is_valid_ssn};
use once_cell::sync::Lazy;
use regex::Regex;

static DIGIT_RUN_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"\d(?:[ .-]?\d)*").unwrap());
static EMAIL_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b").unwrap());
static SCHEME_URL_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r#"\bhttps?://[^\s<>"'\])}]+"#).unwrap());
static WWW_URL_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r#"\bwww\.[A-Za-z0-9.-]+\.[A-Za-z]{2,}(?:/[^\s<>"'\])}]*)?"#).unwrap());
static IPV4_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b").unwrap()
});
static MAC_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"\b(?:[0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}\b").unwrap());
static IPV6_CANDIDATE_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i)[0-9a-f]{0,4}(?::[0-9a-f]{0,4}){2,7}").unwrap());

#[derive(Debug)]
struct DigitRun {
    digits: String,
    raw_index: Vec<usize>,
}

pub fn detect_heuristics(raw: &str) -> Vec<Span> {
    let mut spans = Vec::new();
    spans.extend(detect_digit_entities(raw));
    spans.extend(detect_text_entities(raw));
    spans
}

fn detect_digit_entities(raw: &str) -> Vec<Span> {
    let mut spans = Vec::new();
    for run in extract_digit_runs(raw) {
        let label = if [16, 15, 14].contains(&run.digits.len()) && is_luhn_valid(&run.digits) {
            Some(PiiLabel::CreditCard)
        } else if run.digits.len() == 9 && is_valid_ssn(&run.digits) {
            Some(PiiLabel::Ssn)
        } else {
            None
        };
        let Some(label) = label else {
            continue;
        };
        let start = run.raw_index[0];
        let end = run.raw_index[run.raw_index.len() - 1] + 1;
        spans.push(span(raw, start, end, label, 1.0, SpanSource::Heuristic));
    }
    spans
}

fn extract_digit_runs(raw: &str) -> Vec<DigitRun> {
    DIGIT_RUN_RE
        .find_iter(raw)
        .map(|m| {
            let mut digits = String::new();
            let mut raw_index = Vec::new();
            for (offset, ch) in m.as_str().char_indices() {
                if ch.is_ascii_digit() {
                    digits.push(ch);
                    raw_index.push(m.start() + offset);
                }
            }
            DigitRun { digits, raw_index }
        })
        .filter(|run| !run.digits.is_empty())
        .collect()
}

fn detect_text_entities(raw: &str) -> Vec<Span> {
    let mut spans = Vec::new();
    for (label, re) in [
        (PiiLabel::Email, &*EMAIL_RE),
        (PiiLabel::Url, &*SCHEME_URL_RE),
        (PiiLabel::Url, &*WWW_URL_RE),
        (PiiLabel::IpAddress, &*IPV4_RE),
        (PiiLabel::IpAddress, &*MAC_RE),
    ] {
        for found in re.find_iter(raw) {
            spans.push(span(
                raw,
                found.start(),
                found.end(),
                label,
                1.0,
                SpanSource::Heuristic,
            ));
        }
    }
    for found in IPV6_CANDIDATE_RE.find_iter(raw) {
        if is_probable_ipv6(raw, found.start(), found.end()) {
            spans.push(span(
                raw,
                found.start(),
                found.end(),
                PiiLabel::IpAddress,
                1.0,
                SpanSource::Heuristic,
            ));
        }
    }
    spans
}

fn is_probable_ipv6(raw: &str, start: usize, end: usize) -> bool {
    let candidate = &raw[start..end];
    if candidate.len() < 3 || !candidate.contains(':') {
        return false;
    }
    let group_count = candidate.split(':').count();
    if !candidate.contains("::") && group_count != 8 {
        return false;
    }
    let left_ok = start == 0 || !raw.as_bytes()[start - 1].is_ascii_alphanumeric();
    let right_ok = end == raw.len() || !raw.as_bytes()[end].is_ascii_alphanumeric();
    left_ok && right_ok
}

fn span(
    raw: &str,
    start: usize,
    end: usize,
    label: PiiLabel,
    score: f32,
    source: SpanSource,
) -> Span {
    Span {
        start,
        end,
        label,
        score,
        source,
        text: raw[start..end].to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::policy::apply_policy;
    use crate::policy::default_keep_set;

    #[test]
    fn detects_valid_structured_identifiers() {
        let text = "Email alex@example.com, SSN 472-81-0094, card 4111 1111 1111 1111.";
        let labels: Vec<_> = detect_heuristics(text)
            .into_iter()
            .map(|s| s.label)
            .collect();
        assert!(labels.contains(&PiiLabel::Email));
        assert!(labels.contains(&PiiLabel::Ssn));
        assert!(labels.contains(&PiiLabel::CreditCard));
    }

    #[test]
    fn rejects_invalid_card_and_ssn() {
        let text = "Ignore 4111 1111 1111 1112 and 000-12-3456.";
        let redactable = apply_policy(&detect_heuristics(text), &default_keep_set());
        assert!(redactable.is_empty());
    }
}
