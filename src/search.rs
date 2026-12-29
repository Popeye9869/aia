use caseless::{Caseless, default_case_fold_str};

use crate::model::Conversation;

pub fn document(record: &Conversation) -> String {
    // The FTS tokenizer stops at NUL. Exact matching below uses the original data.
    let mut text = String::new();
    for part in record.texts() {
        text.extend(
            part.chars()
                .default_case_fold()
                .map(|c| if c == '\0' { ' ' } else { c }),
        );
        text.push('\n');
    }
    text
}

pub struct Query(pub String);

impl Query {
    pub fn new(input: &str) -> Self {
        Self(default_case_fold_str(input))
    }

    /// A quoted phrase prevents query-language operators in code from being interpreted.
    /// Short queries and embedded NULs need a fallback scan.
    pub fn phrase(&self) -> Option<String> {
        (self.0.chars().count() >= 3 && !self.0.contains('\0'))
            .then(|| format!("\"{}\"", self.0.replace('"', "\"\"")))
    }

    pub fn snippet(&self, record: &Conversation) -> Option<String> {
        record.texts().find_map(|part| {
            let folded = default_case_fold_str(part);
            let start = folded.find(&self.0)?;
            // Map case folds that expand (e.g. ß -> ss) back to original character positions.
            let mut offset = 0;
            let before = part
                .chars()
                .take_while(|ch| {
                    offset += std::iter::once(*ch)
                        .default_case_fold()
                        .map(char::len_utf8)
                        .sum::<usize>();
                    offset <= start
                })
                .count();
            let excerpt: String = part
                .chars()
                .skip(before.saturating_sub(30))
                .take(110 + self.0.chars().count())
                .collect();
            Some(one_line(&excerpt))
        })
    }
}

pub fn one_line(input: &str) -> String {
    input.split_whitespace().collect::<Vec<_>>().join(" ")
}
