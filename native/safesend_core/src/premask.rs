use crate::labels::{Span, SpanSource};
use crate::policy::merge_spans;

#[derive(Debug, Clone)]
pub struct PremaskResult {
    pub masked: String,
    pub raw_start: Vec<usize>,
    pub raw_end: Vec<usize>,
}

pub fn sentinel_for(label: crate::labels::PiiLabel) -> String {
    format!("[{}]", label.as_str())
}

pub fn premask(raw: &str, spans: &[Span]) -> PremaskResult {
    let mut ordered = merge_spans(spans);
    ordered.sort_by_key(|span| span.start);

    let mut masked = String::new();
    let mut raw_start = Vec::new();
    let mut raw_end = Vec::new();
    let mut cursor = 0;

    for span in ordered {
        if span.start < cursor || span.end > raw.len() {
            continue;
        }
        copy_verbatim(
            raw,
            cursor,
            span.start,
            &mut masked,
            &mut raw_start,
            &mut raw_end,
        );
        let sentinel = sentinel_for(span.label);
        for _ in sentinel.chars() {
            raw_start.push(span.start);
            raw_end.push(span.end);
        }
        masked.push_str(&sentinel);
        cursor = span.end;
    }
    copy_verbatim(
        raw,
        cursor,
        raw.len(),
        &mut masked,
        &mut raw_start,
        &mut raw_end,
    );
    PremaskResult {
        masked,
        raw_start,
        raw_end,
    }
}

pub fn project_masked_span(span: &Span, raw: &str, map: &PremaskResult) -> Option<Span> {
    if span.end <= span.start {
        return None;
    }
    let start = *map.raw_start.get(span.start)?;
    let end = *map.raw_end.get(span.end - 1)?;
    if end <= start {
        return None;
    }
    Some(Span {
        start,
        end,
        source: SpanSource::Ner,
        text: raw[start..end].to_string(),
        ..span.clone()
    })
}

fn copy_verbatim(
    raw: &str,
    from: usize,
    to: usize,
    masked: &mut String,
    raw_start: &mut Vec<usize>,
    raw_end: &mut Vec<usize>,
) {
    for (offset, ch) in raw[from..to].char_indices() {
        let start = from + offset;
        masked.push(ch);
        raw_start.push(start);
        raw_end.push(start + ch.len_utf8());
    }
}
