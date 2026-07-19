use crate::labels::{PiiLabel, Span, SpanSource};
use crate::policy::merge_spans;
use anyhow::{anyhow, Context, Result};
use ort::session::Session;
use ort::value::Tensor;
use std::env;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use tokenizers::Tokenizer;

const CLS_ID: i64 = 2;
const SEP_ID: i64 = 3;
const MODEL_MAX_TOKENS: usize = 512;
const SPECIAL_TOKENS: usize = 2;
const TOKEN_BUDGET: usize = MODEL_MAX_TOKENS - SPECIAL_TOKENS - 10;
const TOKEN_OVERLAP: usize = 64;
const EXTEND_SCORE: f32 = 0.15;

pub struct ModelDetector {
    tokenizer: Tokenizer,
    session: Mutex<Session>,
    min_score: f32,
}

#[derive(Debug, Clone)]
struct TokenSpan {
    label: PiiLabel,
    prefix: BioPrefix,
    score: f32,
    start: usize,
    end: usize,
    token: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum BioPrefix {
    B,
    I,
}

impl ModelDetector {
    pub fn load(model_dir: Option<&Path>, min_score: f32) -> Result<Self> {
        let model_dir = match model_dir {
            Some(path) => path.to_path_buf(),
            None => discover_model_dir()?,
        };
        trace("initializing ONNX Runtime");
        init_onnx_runtime(&model_dir)?;
        trace("loading tokenizer");
        let tokenizer = Tokenizer::from_file(model_dir.join("tokenizer.json"))
            .map_err(|err| anyhow!("failed to load tokenizer: {err}"))?;
        trace("creating ONNX session");
        let session = Session::builder()
            .context("failed to create ONNX session builder")?
            .commit_from_file(model_dir.join("onnx").join("model_q4.onnx"))
            .context("failed to load Rampart ONNX model")?;
        trace("model ready");
        Ok(Self {
            tokenizer,
            session: Mutex::new(session),
            min_score,
        })
    }

    pub fn detect(&self, raw: &str) -> Result<Vec<Span>> {
        if raw.trim().is_empty() {
            return Ok(Vec::new());
        }
        let mut spans = Vec::new();
        for window in self.plan_windows(raw)? {
            let window_text = &raw[window.start..window.end];
            let window_spans = self.detect_window(window_text)?;
            spans.extend(window_spans.into_iter().map(|span| Span {
                start: span.start + window.start,
                end: span.end + window.start,
                ..span
            }));
        }
        Ok(merge_spans(&spans))
    }

    fn plan_windows(&self, raw: &str) -> Result<Vec<CharWindow>> {
        let infer_text = raw.replace('-', " ");
        let encoding = self
            .tokenizer
            .encode(infer_text.as_str(), false)
            .map_err(|err| anyhow!("tokenization failed: {err}"))?;
        let offsets = encoding.get_offsets();
        if offsets.is_empty() || offsets.len() <= TOKEN_BUDGET {
            return Ok(vec![CharWindow {
                start: 0,
                end: raw.len(),
            }]);
        }

        let mut windows = Vec::new();
        let mut start_token = 0usize;
        while start_token < offsets.len() {
            let end_token = (start_token + TOKEN_BUDGET).min(offsets.len());
            let start = offsets[start_token].0;
            let end = offsets[end_token - 1].1;
            windows.push(CharWindow { start, end });
            if end_token == offsets.len() {
                break;
            }
            start_token = end_token.saturating_sub(TOKEN_OVERLAP).max(start_token + 1);
        }
        Ok(windows)
    }

    fn detect_window(&self, raw: &str) -> Result<Vec<Span>> {
        let infer_text = raw.replace('-', " ");
        let encoding = self
            .tokenizer
            .encode(infer_text.as_str(), false)
            .map_err(|err| anyhow!("tokenization failed: {err}"))?;

        let ids = encoding.get_ids();
        let offsets = encoding.get_offsets();
        let tokens = encoding.get_tokens();
        if ids.is_empty() {
            return Ok(Vec::new());
        }

        let mut chunk_spans = Vec::new();
        let mut chunk_start = 0usize;
        while chunk_start < ids.len() {
            let chunk_end = (chunk_start + TOKEN_BUDGET).min(ids.len());
            let raw_tokens = self.infer_chunk(&ids[chunk_start..chunk_end])?;
            for token in raw_tokens {
                let source_index = chunk_start + token.index;
                if source_index >= offsets.len() {
                    continue;
                }
                let (start, end) = offsets[source_index];
                if end <= start {
                    continue;
                }
                chunk_spans.push(TokenSpan {
                    label: token.label,
                    prefix: token.prefix,
                    score: token.score,
                    start,
                    end,
                    token: tokens.get(source_index).cloned().unwrap_or_default(),
                });
            }
            if chunk_end == ids.len() {
                break;
            }
            chunk_start = chunk_end.saturating_sub(TOKEN_OVERLAP).max(chunk_start + 1);
        }

        Ok(repair_spans(
            raw,
            merge_token_spans(raw, &chunk_spans),
            self.min_score,
        ))
    }

    fn infer_chunk(&self, ids: &[u32]) -> Result<Vec<RawPrediction>> {
        let mut input_ids = Vec::with_capacity(ids.len() + 2);
        input_ids.push(CLS_ID);
        input_ids.extend(ids.iter().map(|id| i64::from(*id)));
        input_ids.push(SEP_ID);

        let len = input_ids.len();
        let attention_mask = vec![1_i64; len];
        let token_type_ids = vec![0_i64; len];

        let input_ids = Tensor::from_array(([1usize, len], input_ids.into_boxed_slice()))?;
        let attention_mask =
            Tensor::from_array(([1usize, len], attention_mask.into_boxed_slice()))?;
        let token_type_ids =
            Tensor::from_array(([1usize, len], token_type_ids.into_boxed_slice()))?;

        let mut session = self
            .session
            .lock()
            .map_err(|_| anyhow!("model session poisoned"))?;
        let outputs = session.run(ort::inputs![
            "input_ids" => input_ids,
            "attention_mask" => attention_mask,
            "token_type_ids" => token_type_ids
        ])?;
        let logits = outputs
            .get("logits")
            .ok_or_else(|| anyhow!("model output did not include logits"))?;
        let (shape, data) = logits.try_extract_tensor::<f32>()?;
        let dims: &[i64] = shape;
        if dims.len() != 3 || dims[1] as usize != len || dims[2] as usize != LABELS.len() {
            return Err(anyhow!("unexpected logits shape: {dims:?}"));
        }

        let mut predictions = Vec::new();
        for token_pos in 1..(len - 1) {
            let row_start = token_pos * LABELS.len();
            let row = &data[row_start..row_start + LABELS.len()];
            let (label_id, score) = argmax_softmax(row);
            let Some((prefix, label)) = label_from_id(label_id) else {
                continue;
            };
            predictions.push(RawPrediction {
                index: token_pos - 1,
                prefix,
                label,
                score,
            });
        }
        Ok(predictions)
    }
}

#[derive(Debug, Clone, Copy)]
struct CharWindow {
    start: usize,
    end: usize,
}

#[derive(Debug, Clone)]
struct RawPrediction {
    index: usize,
    prefix: BioPrefix,
    label: PiiLabel,
    score: f32,
}

fn merge_token_spans(raw: &str, tokens: &[TokenSpan]) -> Vec<Span> {
    let mut spans = Vec::new();
    let mut current: Option<Span> = None;
    let mut count = 0usize;

    for token in tokens.iter().filter(|token| token.score >= EXTEND_SCORE) {
        let is_subword = token.token.starts_with("##");
        let continues = current
            .as_ref()
            .map(|span| {
                span.label == token.label
                    && (token.prefix == BioPrefix::I || is_subword)
                    && token.start <= span.end.saturating_add(3)
            })
            .unwrap_or(false);
        if continues {
            if let Some(span) = current.as_mut() {
                span.end = token.end;
                span.score += token.score;
                span.text = raw[span.start..span.end].to_string();
                count += 1;
            }
        } else {
            if let Some(mut span) = current.take() {
                span.score /= count.max(1) as f32;
                spans.push(span);
            }
            current = Some(Span {
                start: token.start,
                end: token.end,
                label: token.label,
                score: token.score,
                source: SpanSource::Ner,
                text: raw[token.start..token.end].to_string(),
            });
            count = 1;
        }
    }

    if let Some(mut span) = current {
        span.score /= count.max(1) as f32;
        spans.push(span);
    }
    spans
}

fn repair_spans(raw: &str, spans: Vec<Span>, anchor_score: f32) -> Vec<Span> {
    let mut kept: Vec<Span> = spans
        .iter()
        .filter(|span| span.score >= anchor_score)
        .cloned()
        .collect();
    let mut candidates: Vec<Span> = spans
        .iter()
        .filter(|span| span.score >= EXTEND_SCORE && span.score < anchor_score)
        .cloned()
        .collect();

    let mut changed = true;
    let mut iterations = 0usize;
    while changed && iterations < 32 {
        changed = false;
        iterations += 1;

        let mut i = 0;
        while i < candidates.len() {
            if kept
                .iter()
                .any(|span| can_bridge(raw, &candidates[i], span))
            {
                kept.push(candidates.remove(i));
                changed = true;
            } else {
                i += 1;
            }
        }

        let merged = merge_adjacent_connectors(raw, &kept);
        if merged.len() != kept.len()
            || merged
                .iter()
                .zip(kept.iter())
                .any(|(a, b)| a.start != b.start || a.end != b.end)
        {
            changed = true;
        }
        kept = merged;
    }

    kept.into_iter()
        .map(|mut span| {
            span.text = raw[span.start..span.end].to_string();
            span
        })
        .collect()
}

fn merge_adjacent_connectors(raw: &str, spans: &[Span]) -> Vec<Span> {
    let mut sorted = spans.to_vec();
    sorted.sort_by(|a, b| a.start.cmp(&b.start).then_with(|| a.end.cmp(&b.end)));
    let mut merged: Vec<Span> = Vec::new();
    for span in sorted {
        if let Some(previous) = merged.last().cloned() {
            if can_bridge(raw, &previous, &span) {
                let previous_mut = merged.last_mut().unwrap();
                previous_mut.end = previous_mut.end.max(span.end);
                previous_mut.score = previous_mut.score.max(span.score);
                previous_mut.text = raw[previous_mut.start..previous_mut.end].to_string();
                continue;
            }
        }
        merged.push(span);
    }
    merged
}

fn can_bridge(raw: &str, a: &Span, b: &Span) -> bool {
    if a.label != b.label {
        return false;
    }
    let (left, right) = if a.start <= b.start { (a, b) } else { (b, a) };
    if left.end > right.start || right.start > raw.len() {
        return false;
    }
    let gap = &raw[left.end..right.start];
    !gap.is_empty()
        && gap
            .chars()
            .all(|ch| ch.is_whitespace() || ch == '\'' || ch == '-' || ch == '.')
}

fn argmax_softmax(row: &[f32]) -> (usize, f32) {
    let (mut best_index, mut best_value) = (0usize, f32::NEG_INFINITY);
    for (index, value) in row.iter().copied().enumerate() {
        if value > best_value {
            best_index = index;
            best_value = value;
        }
    }
    let max = best_value;
    let denominator: f32 = row.iter().map(|value| (*value - max).exp()).sum();
    let score = if denominator > 0.0 {
        (best_value - max).exp() / denominator
    } else {
        0.0
    };
    (best_index, score)
}

fn label_from_id(id: usize) -> Option<(BioPrefix, PiiLabel)> {
    LABELS.get(id).and_then(|label| {
        if *label == "O" {
            return None;
        }
        let (prefix, base) = label.split_once('-')?;
        let prefix = match prefix {
            "B" => BioPrefix::B,
            "I" => BioPrefix::I,
            _ => return None,
        };
        let label = base.parse().ok()?;
        Some((prefix, label))
    })
}

fn discover_model_dir() -> Result<PathBuf> {
    if let Some(path) = env::var_os("SAFESEND_MODEL_DIR") {
        return Ok(PathBuf::from(path));
    }
    let relative = PathBuf::from("models")
        .join("nationaldesignstudio")
        .join("rampart");
    if relative.join("onnx").join("model_q4.onnx").exists() {
        return Ok(relative);
    }
    if let Ok(exe) = env::current_exe() {
        for ancestor in exe.ancestors() {
            let candidate = ancestor
                .join("models")
                .join("nationaldesignstudio")
                .join("rampart");
            if candidate.join("onnx").join("model_q4.onnx").exists() {
                return Ok(candidate);
            }
        }
    }
    Err(anyhow!(
        "could not find Rampart model; set SAFESEND_MODEL_DIR to models/nationaldesignstudio/rampart"
    ))
}

fn init_onnx_runtime(model_dir: &Path) -> Result<()> {
    static ORT_READY: OnceLock<()> = OnceLock::new();
    if ORT_READY.get().is_some() {
        return Ok(());
    }

    let library = discover_onnxruntime_library(model_dir)?;
    ort::init_from(&library)
        .with_context(|| {
            format!(
                "failed to load ONNX Runtime library at {}",
                library.display()
            )
        })?
        .commit();
    let _ = ORT_READY.set(());
    Ok(())
}

fn discover_onnxruntime_library(model_dir: &Path) -> Result<PathBuf> {
    #[cfg(target_os = "android")]
    {
        // The Android AAR packages libonnxruntime.so beside libsafesend_android.so.
        // Android's class-loader namespace resolves this soname without exposing
        // the app's versioned install path to Rust.
        let _ = model_dir;
        return Ok(PathBuf::from("libonnxruntime.so"));
    }

    #[cfg(not(target_os = "android"))]
    {
        if let Some(path) = env::var_os("SAFESEND_ONNXRUNTIME_DLL") {
            return Ok(PathBuf::from(path));
        }

        let bundled = model_dir.join("onnxruntime.dll");
        if bundled.exists() {
            return Ok(bundled);
        }

        if let Ok(exe) = env::current_exe() {
            for ancestor in exe.ancestors() {
                let candidate = ancestor
                    .join("models")
                    .join("nationaldesignstudio")
                    .join("rampart")
                    .join("onnxruntime.dll");
                if candidate.exists() {
                    return Ok(candidate);
                }
            }
        }

        let dev = PathBuf::from("node_modules")
            .join("onnxruntime-node")
            .join("bin")
            .join("napi-v3")
            .join("win32")
            .join("x64")
            .join("onnxruntime.dll");
        if dev.exists() {
            return Ok(dev);
        }

        Err(anyhow!(
        "could not find onnxruntime.dll; set SAFESEND_ONNXRUNTIME_DLL or place it beside the model"
    ))
    }
}

fn trace(message: &str) {
    if env::var_os("SAFESEND_TRACE_MODEL").is_some() {
        eprintln!("[safesend-model] {message}");
    }
}

const LABELS: &[&str] = &[
    "O",
    "B-GIVEN_NAME",
    "I-GIVEN_NAME",
    "B-SURNAME",
    "I-SURNAME",
    "B-EMAIL",
    "I-EMAIL",
    "B-PHONE",
    "I-PHONE",
    "B-URL",
    "I-URL",
    "B-TAX_ID",
    "I-TAX_ID",
    "B-BANK_ACCOUNT",
    "I-BANK_ACCOUNT",
    "B-ROUTING_NUMBER",
    "I-ROUTING_NUMBER",
    "B-GOVERNMENT_ID",
    "I-GOVERNMENT_ID",
    "B-PASSPORT",
    "I-PASSPORT",
    "B-DRIVERS_LICENSE",
    "I-DRIVERS_LICENSE",
    "B-BUILDING_NUMBER",
    "I-BUILDING_NUMBER",
    "B-STREET_NAME",
    "I-STREET_NAME",
    "B-SECONDARY_ADDRESS",
    "I-SECONDARY_ADDRESS",
    "B-CITY",
    "I-CITY",
    "B-STATE",
    "I-STATE",
    "B-ZIP_CODE",
    "I-ZIP_CODE",
];
