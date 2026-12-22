//! What an editor can put right in the old CMS before the content is loaded, in plain words
//! for people who never open Porter. Built from open issues whose details carry a `check`
//! (sources add it where the fix is an edit to the content, not to the mapping).

use super::*;
use crate::store::IssueFilter;
use porter_model::ItemId;
use serde_json::Value;

/// Values of an issue's `details.check`, one per section.
pub(crate) const DRAFT: &str = "draft";
pub(crate) const ADDRESS: &str = "address";
pub(crate) const IMAGE: &str = "image";
pub(crate) const LINK: &str = "link";
pub(crate) const LEFT_OUT: &str = "left-out";

struct Row {
    item: ItemId,
    title: String,
    doc_type: String,
    status: &'static str,
    /// One per issue: a page can have several of the same check.
    details: Vec<Value>,
}

impl Row {
    fn text(&self, key: &str) -> &str {
        self.details[0]
            .get(key)
            .and_then(Value::as_str)
            .unwrap_or("")
    }

    /// The string lists under `key`, joined without repeats.
    fn list(&self, key: &str) -> Vec<&str> {
        let mut out = vec![];
        for v in &self.details {
            for s in v.get(key).and_then(Value::as_array).into_iter().flatten() {
                if let Some(s) = s.as_str().filter(|s| !out.contains(s)) {
                    out.push(s);
                }
            }
        }
        out
    }
}

/// "hotelBreak" or "image_item2" as "Hotel break", "Image item 2".
fn words(name: &str) -> String {
    let mut out = String::new();
    let mut lower = false;
    for c in name.chars() {
        if c == '_' || c == '-' {
            out.push(' ');
        } else if c.is_uppercase() && lower {
            out.push(' ');
            out.extend(c.to_lowercase());
        } else if c.is_ascii_digit() && lower {
            out.push(' ');
            out.push(c);
        } else if out.is_empty() {
            out.extend(c.to_uppercase());
        } else {
            out.push(c);
        }
        lower = c.is_lowercase();
    }
    out
}

fn word_list(names: &[&str]) -> String {
    names
        .iter()
        .map(|n| words(n))
        .collect::<Vec<_>>()
        .join(", ")
}

fn collect(project: &Project) -> Result<BTreeMap<String, Vec<Row>>> {
    let store = project.store();
    let mut out: BTreeMap<String, Vec<Row>> = BTreeMap::new();
    for i in store.issues(&IssueFilter {
        resolution: Some(Resolution::Open),
        ..Default::default()
    })? {
        let (Some(item), Some(check)) = (i.item, i.details.get("check").and_then(Value::as_str))
        else {
            continue;
        };
        let rows = out.entry(check.to_string()).or_default();
        if let Some(r) = rows.iter_mut().find(|r| r.item == item) {
            r.details.push(i.details);
            continue;
        }
        let Some((_, src, data)) = store.item_source_any(item)? else {
            continue;
        };
        let s = |k: &str| data.get(k).and_then(Value::as_str).unwrap_or("");
        let title = s("title").trim();
        rows.push(Row {
            item,
            // Normalise falls back to the id, which means nothing to an editor.
            title: if title.is_empty() || title == src.source_id {
                "Untitled".into()
            } else {
                title.into()
            },
            doc_type: words(s("type")),
            status: if s("status") == "published" {
                "Published"
            } else {
                "Draft only"
            },
            details: vec![i.details],
        });
    }
    for rows in out.values_mut() {
        rows.sort_by_key(|r| (r.title == "Untitled", r.title.to_lowercase()));
    }
    Ok(out)
}

fn section(
    title: &str,
    about: &str,
    cols: &[&str],
    rows: &[Row],
    more: fn(&Row) -> Vec<String>,
) -> Markup {
    html! {
        h2 { (title) }
        @if rows.is_empty() { p.muted { "None." } } @else {
            p { (about) }
            div.scroll { table {
                thead { tr { th { "Page" } th { "Type" } @for c in cols { th { (c) } } } }
                tbody { @for r in rows { tr {
                    td { (r.title) } td { (r.doc_type) }
                    @for c in more(r) { td { (c) } }
                } } }
            } }
        }
    }
}

/// None when no source has reported anything of the kind.
pub fn render_content(project: &Project) -> Result<Option<String>> {
    let mut all = collect(project)?;
    if all.is_empty() {
        return Ok(None);
    }
    let mut take = |k: &str| all.remove(k).unwrap_or_default();
    let (mut changed, same): (Vec<_>, Vec<_>) = take(DRAFT)
        .into_iter()
        .partition(|r| !r.list("changed").is_empty());
    changed.sort_by(|a, b| b.text("edited").cmp(a.text("edited")));
    let (address, image, link, left) = (take(ADDRESS), take(IMAGE), take(LINK), take(LEFT_OUT));
    let status = |r: &Row| vec![r.status.to_string()];
    let body = html! {
        div.stats {
            (stat("Drafts to publish or discard", changed.len()))
            (stat("Pages with no web address", address.len()))
            (stat("Pages with empty images", image.len()))
            (stat("Pages with empty links", link.len()))
        }
        (section(
            "Drafts with unpublished changes",
            "Only the published version is loaded. Publish the changes you want on the new site and discard the rest. Take care with a draft older than the live page: publishing it could undo newer work.",
            &["What the draft changes", "New web address", "Draft edited", "Note"],
            &changed,
            |r| vec![
                word_list(&r.list("changed")),
                r.text("new_slug").into(),
                r.text("edited").into(),
                if r.details[0]["older"] == true { "Older than the live page".into() } else { String::new() },
            ],
        ))
        (section(
            "Pages with no web address",
            "The address is built from details these pages don't have. Fill in what's missing, or delete the pages you don't need.",
            &["What's missing", "Status"],
            &address,
            |r| vec![words(r.text("missing")), r.status.into()],
        ))
        (section(
            "Empty images",
            "An image was added but no file was chosen, so the new site skips it. Choose an image or remove the empty one.",
            &["Status"], &image, status,
        ))
        (section(
            "Links with no address",
            "The text is kept but won't be clickable. Add the address or remove the link.",
            &["Status"], &link, status,
        ))
        (section(
            "Drafts with no real changes",
            "The draft matches the published page. These can be discarded, and nothing is lost if they're left.",
            &["Draft edited"], &same, |r| vec![r.text("edited").into()],
        ))
        (section(
            "Extra images and captions left out",
            "These entries hold more images or captions than one image can show. The main image is loaded and the extras are not.",
            &["Left out", "Status"],
            &left,
            |r| vec![word_list(&r.list("fields")), r.status.into()],
        ))
    };
    let run = last_finished(project, Stage::Normalise)?;
    Ok(Some(page(project, "Content to fix", run.as_ref(), body)))
}

#[cfg(test)]
mod tests {
    use super::words;

    #[test]
    fn field_names_read_as_words() {
        assert_eq!(words("hotelBreak"), "Hotel break");
        assert_eq!(words("page_content"), "Page content");
        assert_eq!(words("imageItem2"), "Image item 2");
        assert_eq!(words("SEO"), "SEO");
        assert_eq!(words(""), "");
    }
}
