use crate::store::RunId;
use porter_model::{Issue, ItemId, ItemKind, ItemStatus, Stage};
use serde::{Deserialize, Serialize};
use tokio::sync::broadcast;

/// Counts for one stage run, stored on the run row by `Store::end_run`.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
pub struct Summary {
    pub done: u64,
    pub partial: u64,
    pub skipped: u64,
    pub failed: u64,
    pub errors: u64,
    pub warnings: u64,
    pub infos: u64,
    pub interrupted: bool,
}

/// 0 clean, 2 failed items or error issues, 3 interrupted (resumable).
/// (1, "could not run", is the caller's: `run_stage` returned `Err`.)
pub fn exit_code(s: &Summary) -> i32 {
    if s.interrupted {
        3
    } else if s.failed > 0 || s.errors > 0 {
        2
    } else {
        0
    }
}

/// Progress stream for the CLI (`--json` NDJSON), TUI and desktop app.
/// Wire shape: `{"v":1,"event":"<kebab>",...}`.
#[derive(Clone, Debug)]
pub enum Event {
    StageStarted {
        stage: Stage,
        run: RunId,
    },
    Progress {
        stage: Stage,
        done: u64,
        total: Option<u64>,
        label: String,
    },
    ItemResult {
        stage: Stage,
        item: ItemId,
        kind: ItemKind,
        status: ItemStatus,
    },
    IssueOpened {
        issue: Issue,
    },
    StageFinished {
        stage: Stage,
        run: RunId,
        summary: Summary,
    },
}

#[derive(Serialize, Deserialize)]
#[serde(remote = "Event", tag = "event", rename_all = "kebab-case")]
enum EventDef {
    StageStarted {
        stage: Stage,
        run: RunId,
    },
    Progress {
        stage: Stage,
        done: u64,
        total: Option<u64>,
        label: String,
    },
    ItemResult {
        stage: Stage,
        item: ItemId,
        kind: ItemKind,
        status: ItemStatus,
    },
    IssueOpened {
        issue: Issue,
    },
    StageFinished {
        stage: Stage,
        run: RunId,
        summary: Summary,
    },
}

impl Serialize for Event {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        #[derive(Serialize)]
        struct Versioned<'a> {
            v: u8,
            #[serde(flatten, serialize_with = "EventDef::serialize")]
            e: &'a Event,
        }
        Versioned { v: 1, e: self }.serialize(s)
    }
}

impl Event {
    /// Parses one NDJSON line back into an event (e.g. one streamed from the hub).
    /// `None` for anything that isn't a known v1 event.
    pub fn from_json(line: &str) -> Option<Event> {
        let v: serde_json::Value = serde_json::from_str(line).ok()?;
        if v.get("v")?.as_u64()? != 1 {
            return None;
        }
        EventDef::deserialize(v).ok()
    }
}

/// Lossless subscribers (`subscribe_all`), next to the broadcast channel.
type Taps = std::sync::Arc<std::sync::Mutex<Vec<tokio::sync::mpsc::UnboundedSender<Event>>>>;

#[derive(Clone)]
pub struct EventSink(pub broadcast::Sender<Event>, Taps);

impl EventSink {
    pub fn new(capacity: usize) -> EventSink {
        EventSink(broadcast::channel(capacity).0, Taps::default())
    }

    /// Bounded: a reader that falls `capacity` behind loses the oldest events (`Lagged`). Fine for a UI.
    pub fn subscribe(&self) -> broadcast::Receiver<Event> {
        self.0.subscribe()
    }

    /// Every event from now on, never dropped (an unbounded queue): for `--json`, whose reader (e.g. the hub's
    /// worker) must see each stage-started and stage-finished. Ends once every sink clone is dropped.
    pub fn subscribe_all(&self) -> tokio::sync::mpsc::UnboundedReceiver<Event> {
        let (tx, rx) = tokio::sync::mpsc::unbounded_channel();
        self.1.lock().unwrap_or_else(|p| p.into_inner()).push(tx);
        rx
    }

    /// Fire and forget: no subscribers (or a lagging one) never fails a stage.
    pub fn emit(&self, e: Event) {
        let mut taps = self.1.lock().unwrap_or_else(|p| p.into_inner());
        taps.retain(|t| t.send(e.clone()).is_ok());
        drop(taps);
        let _ = self.0.send(e);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn json_round_trip() {
        let e = Event::Progress {
            stage: Stage::Extract,
            done: 3,
            total: Some(9),
            label: "posts".into(),
        };
        let line = serde_json::to_string(&e).unwrap();
        let back = Event::from_json(&line).unwrap();
        assert_eq!(serde_json::to_string(&back).unwrap(), line);
        assert!(Event::from_json(r#"{"event":"hub-note","message":"x"}"#).is_none());
    }
}

#[cfg(test)]
mod lossless_tests {
    use super::*;

    /// The broadcast side keeps 8; `subscribe_all` still gets every one of 5,000 events nobody read in time.
    #[test]
    fn subscribe_all_never_drops() {
        let sink = EventSink::new(8);
        let mut all = sink.subscribe_all();
        let mut some = sink.subscribe();
        for i in 0..5000 {
            sink.emit(Event::Progress {
                stage: Stage::Extract,
                done: i,
                total: None,
                label: String::new(),
            });
        }
        drop(sink);
        let mut n = 0;
        while let Ok(Event::Progress { done, .. }) = all.try_recv() {
            assert_eq!(done, n);
            n += 1;
        }
        assert_eq!(n, 5000);
        assert!(matches!(
            some.try_recv(),
            Err(broadcast::error::TryRecvError::Lagged(_))
        ));
    }
}
