/*
 * This file is part of espanso.
 *
 * Copyright (C) 2019-2021 Federico Terzi
 *
 * espanso is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * espanso is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with espanso.  If not, see <https://www.gnu.org/licenses/>.
 */

use super::super::Middleware;
use crate::event::{internal::TextFormat, Event, EventType, SourceId};
use std::cell::RefCell;
use std::collections::HashMap;
use std::rc::Rc;
use std::sync::{Arc, OnceLock};

// A thin interface implemented by the host binary (espanso) to persist stats.
#[derive(Clone, Debug)]
pub struct StatsRecord {
    /// What was typed to start the expansion; empty when it came from a hotkey or the search box.
    pub trigger: String,
    /// Characters in the text that replaced it (0 for images).
    pub chars: usize,
}

pub trait StatsRecorder: Send + Sync {
    fn record(&self, record: StatsRecord);
}

struct NoOpRecorder;
impl StatsRecorder for NoOpRecorder {
    fn record(&self, _record: StatsRecord) {}
}

static GLOBAL_RECORDER: OnceLock<Arc<dyn StatsRecorder>> = OnceLock::new();

pub fn set_global_recorder(recorder: Box<dyn StatsRecorder>) {
    GLOBAL_RECORDER.get_or_init(|| Arc::from(recorder));
}

fn get_recorder() -> &'static Arc<dyn StatsRecorder> {
    GLOBAL_RECORDER.get_or_init(|| Arc::new(NoOpRecorder))
}

// Minimal middleware to attribute a trigger to an actual injection.
struct PendingEntry {
    trigger: String,
    chars: usize,
}

type Pending = Rc<RefCell<HashMap<SourceId, PendingEntry>>>;

pub struct StatsMiddleware {
    pending: Pending,
}

impl StatsMiddleware {
    pub fn new() -> Self {
        Self {
            pending: Rc::new(RefCell::new(HashMap::new())),
        }
    }

    /// The part that learns how long the text was. It has to sit after the render step, which is
    /// where the text is made (this middleware sits before it and never sees the rendered text).
    pub fn chars_tap(&self) -> StatsCharsTap {
        StatsCharsTap {
            pending: self.pending.clone(),
        }
    }
}

/// Records the length of the rendered text for the expansion `StatsMiddleware` is tracking.
pub struct StatsCharsTap {
    pending: Pending,
}

impl Middleware for StatsCharsTap {
    fn name(&self) -> &'static str {
        "stats_chars"
    }

    fn next(&self, event: Event, _: &mut dyn FnMut(Event)) -> Event {
        if let EventType::Rendered(rendered) = &event.etype {
            if let Some(entry) = self.pending.borrow_mut().get_mut(&event.source_id) {
                entry.chars = visible_chars(&rendered.body, &rendered.format);
            }
        }
        event
    }
}

/// Characters a reader sees: for HTML the tags are not counted.
fn visible_chars(body: &str, format: &TextFormat) -> usize {
    if !matches!(format, TextFormat::Html) {
        return body.chars().count();
    }
    let mut in_tag = false;
    let mut count = 0;
    for c in body.chars() {
        match c {
            '<' => in_tag = true,
            '>' if in_tag => in_tag = false,
            _ if !in_tag => count += 1,
            _ => {}
        }
    }
    count
}

impl Middleware for StatsMiddleware {
    fn name(&self) -> &'static str {
        "stats"
    }

    fn next(&self, event: Event, _: &mut dyn FnMut(Event)) -> Event {
        match &event.etype {
            EventType::RenderingRequested(r_event) => {
                let mut pend = self.pending.borrow_mut();
                if pend.len() > 4096 {
                    // simple capacity cap
                    pend.clear();
                }
                pend.insert(
                    event.source_id,
                    PendingEntry {
                        trigger: r_event.trigger.clone().unwrap_or_default(),
                        chars: 0,
                    },
                );
            }
            EventType::ImageRequested(i_event) => {
                if let Some(trigger) = &i_event.trigger {
                    let mut pend = self.pending.borrow_mut();
                    if pend.len() > 4096 {
                        pend.clear();
                    }
                    pend.insert(
                        event.source_id,
                        PendingEntry {
                            trigger: trigger.clone(),
                            chars: 0,
                        },
                    );
                }
            }
            EventType::DiscardPrevious(e) => {
                let mut pend = self.pending.borrow_mut();
                let min_id = e.minimum_source_id;
                pend.retain(|&k, _| k >= min_id);
            }
            EventType::DiscardBetween(e) => {
                let mut pend = self.pending.borrow_mut();
                let start = e.start_id;
                let end = e.end_id;
                pend.retain(|&k, _| k < start || k >= end);
            }
            EventType::MatchInjected => {
                if let Some(entry) = self.pending.borrow_mut().remove(&event.source_id) {
                    let rec = StatsRecord {
                        trigger: entry.trigger,
                        chars: entry.chars,
                    };
                    get_recorder().record(rec);
                }
            }
            _ => {}
        }

        event
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plain_text_counts_every_character() {
        assert_eq!(
            visible_chars(
                "héllo
world",
                &TextFormat::Plain
            ),
            11
        );
    }

    struct Capture(std::sync::Mutex<Vec<(String, usize)>>);
    impl StatsRecorder for Arc<Capture> {
        fn record(&self, record: StatsRecord) {
            self.0.lock().unwrap().push((record.trigger, record.chars));
        }
    }

    /// The events an expansion really produces, in the order the processor feeds them: the
    /// request and the injection pass the stats middleware, the rendered text passes the tap.
    #[test]
    fn an_expansion_is_recorded_with_its_length() {
        use crate::event::internal::{RenderedEvent, RenderingRequestedEvent};
        let captured = Arc::new(Capture(std::sync::Mutex::default()));
        set_global_recorder(Box::new(captured.clone()));

        let stats = StatsMiddleware::new();
        let tap = stats.chars_tap();
        let mut ignore = |_: Event| {};
        let id = 7;

        stats.next(
            Event::caused_by(
                id,
                EventType::RenderingRequested(RenderingRequestedEvent {
                    match_id: 1,
                    trigger: Some(";sig".to_string()),
                    left_separator: None,
                    right_separator: None,
                    trigger_args: HashMap::new(),
                    format: TextFormat::Plain,
                }),
            ),
            &mut ignore,
        );
        tap.next(
            Event::caused_by(
                id,
                EventType::Rendered(RenderedEvent {
                    match_id: 1,
                    body: "Kind regards,
Alex"
                        .to_string(),
                    format: TextFormat::Plain,
                }),
            ),
            &mut ignore,
        );
        stats.next(Event::caused_by(id, EventType::MatchInjected), &mut ignore);

        // 13 + newline + 4 characters.
        assert_eq!(
            *captured.0.lock().unwrap(),
            vec![(";sig".to_string(), 18usize)]
        );
    }

    #[test]
    fn html_does_not_count_tags() {
        let html = "<p>Hi <strong>Alex</strong><br>bye</p>";
        assert_eq!(visible_chars(html, &TextFormat::Html), 10);
    }
}
