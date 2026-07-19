use crate::labels::{PiiLabel, Span, SpanSource, DEFAULT_KEEP_LABELS};
use std::collections::HashSet;

pub fn merge_spans(spans: &[Span]) -> Vec<Span> {
    let mut sorted = spans.to_vec();
    sorted.sort_by(|a, b| a.start.cmp(&b.start).then_with(|| b.end.cmp(&a.end)));

    let mut merged: Vec<Span> = Vec::new();
    for span in sorted {
        let Some(previous) = merged.last().cloned() else {
            merged.push(span);
            continue;
        };
        if span.start >= previous.end {
            merged.push(span);
            continue;
        }

        let winner = preferred(&previous, &span).clone();
        let previous_contains = previous.start <= span.start && previous.end >= span.end;
        let span_contains = span.start <= previous.start && span.end >= previous.end;
        let replacement = if previous_contains || span_contains {
            winner
        } else {
            Span {
                start: previous.start.min(span.start),
                end: previous.end.max(span.end),
                ..winner
            }
        };
        *merged.last_mut().expect("previous exists") = replacement;
    }
    merged
}

fn preferred<'a>(a: &'a Span, b: &'a Span) -> &'a Span {
    if (a.score - b.score).abs() > f32::EPSILON {
        return if a.score > b.score { a } else { b };
    }
    let a_len = a.end.saturating_sub(a.start);
    let b_len = b.end.saturating_sub(b.start);
    if a_len != b_len {
        return if a_len > b_len { a } else { b };
    }
    if a.source == SpanSource::Heuristic {
        a
    } else {
        b
    }
}

pub fn should_redact(label: PiiLabel, keep_labels: &HashSet<PiiLabel>) -> bool {
    !keep_labels.contains(&label)
}

pub fn default_keep_set() -> HashSet<PiiLabel> {
    DEFAULT_KEEP_LABELS.iter().copied().collect()
}

pub fn apply_policy(spans: &[Span], keep_labels: &HashSet<PiiLabel>) -> Vec<Span> {
    let mut redactable: Vec<Span> = merge_spans(spans)
        .into_iter()
        .filter(|span| should_redact(span.label, keep_labels))
        .collect();
    redactable.sort_by_key(|span| std::cmp::Reverse(span.start));
    redactable
}
