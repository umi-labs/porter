//! The words and numbers the screens share, so a count or an issue kind reads the same
//! everywhere (and the same as in the hub).

use chrono::{DateTime, Local, Utc};
use porter_model::{IssueKind, Stage};

/// 14538 -> "14,538".
pub fn num(n: u64) -> String {
    let s = n.to_string();
    let mut out = String::with_capacity(s.len() + s.len() / 3);
    for (i, c) in s.chars().enumerate() {
        if i > 0 && (s.len() - i).is_multiple_of(3) {
            out.push(',');
        }
        out.push(c);
    }
    out
}

/// (1, "warning") -> "1 warning"; (32, "warning") -> "32 warnings".
pub fn count(n: u64, one: &str) -> String {
    format!("{} {one}{}", num(n), if n == 1 { "" } else { "s" })
}

/// "missing-media" -> "Missing media".
pub fn sentence(kebab: &str) -> String {
    let s = kebab.replace(['-', '_'], " ");
    let mut c = s.chars();
    c.next()
        .map(|f| f.to_uppercase().chain(c).collect())
        .unwrap_or_default()
}

pub fn stage(s: Stage) -> String {
    format!("{s:?}")
}

/// What a stage is for, in words a project manager can follow.
pub fn stage_does(s: Stage) -> &'static str {
    match s {
        Stage::Analyse => "Looks at the old site and lists what is there.",
        Stage::Extract => "Downloads the content and files from the old site.",
        Stage::Normalise => "Turns the content into the shape the new site expects.",
        Stage::Schema => "Checks the mapping against the new site\u{2019}s fields.",
        Stage::Load => {
            "Writes the content to the new site. A dry run only counts what it would write."
        }
        Stage::Verify => "Checks the new site holds what was written.",
    }
}

/// What a kind of issue means and what to do about it.
pub fn kind_help(k: IssueKind) -> &'static str {
    match k {
        IssueKind::UnresolvedLink => {
            "An address leads nowhere: a link in the content, or an old address the new site does not answer. Fix the link, or add a redirect."
        }
        IssueKind::MissingMedia => {
            "An image or file is used in the content but could not be downloaded. Check it still exists on the old site, then run Extract again."
        }
        IssueKind::UnmappedField => {
            "Content sits in a field with no place on the new site. Map it or drop it in Mapping."
        }
        IssueKind::UnsupportedBlock => {
            "A page uses a layout block the new site has no match for. Choose what it becomes in Mapping."
        }
        IssueKind::UnresolvedRelation => {
            "An item refers to another item that was not brought across."
        }
        IssueKind::ParentMissing => "A page sits under a parent page that was not brought across.",
        IssueKind::RedirectChain => {
            "An old address redirects more than once before it arrives. It works, but is slower than one step."
        }
        IssueKind::RedirectLoop => "An old address redirects back to itself, so it never arrives.",
        IssueKind::WriteFailed => {
            "The new site refused this item. The message says why; fix it, then load again."
        }
        IssueKind::AccessGap => {
            "Porter could not read part of the old site with the access it has."
        }
        IssueKind::ConverterMissing => {
            "Porter does not know this page builder, so the layout was kept as it was."
        }
        IssueKind::SchemaMismatch => {
            "The mapping and the new site\u{2019}s fields do not agree. Fix it in Mapping, or on the new site."
        }
    }
}

/// The engine's reason that a result no longer holds, without its shorthand.
pub fn stale(why: &str) -> String {
    if let Some(stage) = why.strip_suffix(" re-ran since") {
        format!("{} has run again since", sentence(stage))
    } else if why.starts_with("ran before settings were recorded") {
        "The settings may have changed since it ran".into()
    } else {
        why.to_string()
    }
}

/// An engine message without its code quotes.
pub fn plain(msg: &str) -> String {
    msg.replace('`', "")
}

/// A CMS by its own name: "wordpress" -> "WordPress".
pub fn brand(id: &str) -> String {
    match id {
        "wordpress" => "WordPress".into(),
        id => sentence(id),
    }
}

/// (2, "category") -> "2 categories"; a name that is already plural is left alone.
pub fn of_type(n: u64, name: &str) -> String {
    let name = name.replace(['_', '-'], " ");
    let many = match name.strip_suffix('y') {
        _ if n == 1 || name.ends_with('s') => name,
        Some(stem) if !stem.ends_with(['a', 'e', 'o', 'u']) => format!("{stem}ies"),
        _ => format!("{name}s"),
    };
    format!("{} {many}", num(n))
}

/// A stored UTC time in the reader's own time: "Today 14:32", "Yesterday 09:05",
/// "12 Dec 14:32". Anything that does not parse is shown as it came.
pub fn when(iso: &str, now: DateTime<Utc>) -> String {
    let Ok(at) = DateTime::parse_from_rfc3339(iso) else {
        return iso.to_string();
    };
    let (at, now) = (at.with_timezone(&Local), now.with_timezone(&Local));
    match (now.date_naive() - at.date_naive()).num_days() {
        0 => at.format("Today %H:%M").to_string(),
        1 => at.format("Yesterday %H:%M").to_string(),
        _ if at.format("%Y").to_string() == now.format("%Y").to_string() => {
            at.format("%-d %b %H:%M").to_string()
        }
        _ => at.format("%-d %b %Y %H:%M").to_string(),
    }
}

/// How long a run took: "under 1 s", "42 s", "3 min 5 s", "1 h 4 min".
pub fn took(from: &str, to: &str) -> Option<String> {
    let at = |s| DateTime::parse_from_rfc3339(s).ok();
    let s = (at(to)? - at(from)?).num_seconds();
    Some(match s {
        ..1 => "under 1 s".into(),
        1..60 => format!("{s} s"),
        60..3600 => format!("{} min {} s", s / 60, s % 60),
        _ => format!("{} h {} min", s / 3600, s % 3600 / 60),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numbers_and_plurals() {
        for (n, s) in [(0, "0"), (999, "999"), (1000, "1,000"), (14538, "14,538")] {
            assert_eq!(num(n), s);
        }
        assert_eq!(num(1_234_567), "1,234,567");
        assert_eq!(count(1, "warning"), "1 warning");
        assert_eq!(count(1200, "warning"), "1,200 warnings");
        assert_eq!(sentence("missing-media"), "Missing media");
        assert_eq!(sentence(""), "");
    }

    #[test]
    fn engine_words_read_plainly() {
        assert_eq!(
            stale("normalise re-ran since"),
            "Normalise has run again since"
        );
        assert_eq!(
            stale("porter.toml could not be read"),
            "porter.toml could not be read"
        );
        assert_eq!(plain("field `a.b` is gone"), "field a.b is gone");
        for (n, name, s) in [
            (1, "post", "1 post"),
            (2, "post", "2 posts"),
            (2, "slides", "2 slides"),
            (2, "category", "2 categories"),
            (2, "holiday", "2 holidays"),
            (2, "popup_theme", "2 popup themes"),
        ] {
            assert_eq!(of_type(n, name), s);
        }
    }

    #[test]
    fn durations() {
        let t = |s: &str| format!("2026-12-22T{s}Z");
        assert_eq!(
            took(&t("10:00:00"), &t("10:00:00")).as_deref(),
            Some("under 1 s")
        );
        assert_eq!(
            took(&t("10:00:00"), &t("10:03:05")).as_deref(),
            Some("3 min 5 s")
        );
        assert_eq!(
            took(&t("10:00:00"), &t("11:04:00")).as_deref(),
            Some("1 h 4 min")
        );
        assert_eq!(took("nope", &t("11:04:00")), None);
        assert_eq!(when("nope", Utc::now()), "nope");
    }
}
