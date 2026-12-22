//! Everything left out of the migration, for fixing up or moving by hand: `[[skip]]` items,
//! items Porter skipped itself (unmapped, dropped, removed from the source) and issues
//! resolved as won't fix. Written as `reports/skipped.json` (for the hub) and `.html`.

use super::*;
use crate::config::SKIPPED_IN_CONFIG;
use crate::destinations::payload::DRY_RUN;
use crate::store::IssueFilter;
use porter_model::ItemId;
use std::collections::HashMap;

/// `(source_id, type, title, source_url)` of one item.
type Detail = (
    Option<String>,
    Option<String>,
    Option<String>,
    Option<String>,
);

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct SkippedItem {
    pub item: Option<ItemId>,
    pub source_id: Option<String>,
    #[serde(rename = "type")]
    pub doc_type: Option<String>,
    pub title: Option<String>,
    /// `config` (listed in `[[skip]]`), `auto` (Porter skipped it) or `wont-fix`.
    pub kind: String,
    pub reason: String,
    pub stage: Stage,
    pub source_url: Option<String>,
}

/// Normalise and load statuses that leave an item out (a dry run's "skipped" doesn't), then
/// won't-fix issues. One row per item and stage.
pub fn collect_skipped(project: &Project) -> Result<Vec<SkippedItem>> {
    let store = project.store();
    let mut details: HashMap<ItemId, Detail> = HashMap::new();
    let mut detail = |id: ItemId| -> Result<Detail> {
        if let Some(d) = details.get(&id) {
            return Ok(d.clone());
        }
        // Items gone from the source are soft-deleted; the list still says what they were.
        let d = match store.item_source_any(id)? {
            Some((_, src, data)) => {
                let s = |k: &str| data.get(k).and_then(|v| v.as_str()).map(str::to_string);
                (Some(src.source_id), s("type"), s("title"), src.url)
            }
            None => (None, None, None, None),
        };
        details.insert(id, d.clone());
        Ok(d)
    };
    let mut out = Vec::new();
    for stage in [Stage::Normalise, Stage::Load] {
        for (id, st) in store.statuses(stage)? {
            let ItemStatus::Skipped { reason } = st else {
                continue;
            };
            if reason == DRY_RUN {
                continue;
            }
            let (source_id, doc_type, title, source_url) = detail(id)?;
            let kind = if reason.starts_with(SKIPPED_IN_CONFIG) {
                "config"
            } else {
                "auto"
            };
            out.push(SkippedItem {
                item: Some(id),
                source_id,
                doc_type,
                title,
                kind: kind.into(),
                reason,
                stage,
                source_url,
            });
        }
    }
    let wont_fix = store.issues(&IssueFilter {
        resolution: Some(Resolution::WontFix),
        ..Default::default()
    })?;
    for i in wont_fix {
        let (source_id, doc_type, title, source_url) = match i.item {
            Some(id) => detail(id)?,
            None => (None, None, None, None),
        };
        out.push(SkippedItem {
            item: i.item,
            source_id,
            doc_type,
            title,
            kind: "wont-fix".into(),
            reason: i.message,
            stage: i.stage,
            source_url,
        });
    }
    Ok(out)
}

pub fn render_skipped(project: &Project, items: &[SkippedItem]) -> String {
    let mut by_reason: BTreeMap<(&str, &str), u64> = BTreeMap::new();
    for s in items {
        *by_reason
            .entry((s.kind.as_str(), s.reason.as_str()))
            .or_default() += 1;
    }
    let n = |k: &str| items.iter().filter(|s| s.kind == k).count();
    let body = html! {
        div.stats {
            (stat("Skipped in porter.toml", n("config")))
            (stat("Skipped by Porter", n("auto")))
            (stat("Won't fix", n("wont-fix")))
        }
        @if items.is_empty() { p.muted { "Nothing has been left out." } } @else {
            h2 { "By reason" }
            div.scroll { table {
                thead { tr { th { "Kind" } th { "Reason" } th { "Items" } } }
                tbody { @for ((k, r), c) in &by_reason { tr { td { (k) } td { (r) } td { (c) } } } }
            } }
            h2 { "Items" }
            div.scroll { table {
                thead { tr { th { "Kind" } th { "Stage" } th { "Type" } th { "Title" } th { "Source id" } th { "Source URL" } th { "Reason" } } }
                tbody { @for s in items { tr {
                    td { (s.kind) } td { (wire(&s.stage)) }
                    td { (s.doc_type.as_deref().unwrap_or("")) } td { (s.title.as_deref().unwrap_or("")) }
                    td { (s.source_id.as_deref().unwrap_or("")) } td { (s.source_url.as_deref().unwrap_or("")) }
                    td { (s.reason) }
                } } }
            } }
        }
    };
    page(project, "Skipped and won't fix", None, body)
}
