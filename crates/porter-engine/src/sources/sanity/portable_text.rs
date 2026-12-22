//! Portable Text -> neutral rich text.

use super::shape::asset_ref;
use crate::html::PendingIssue;
use crate::report::content;
use porter_model::{
    Align, Inline, IssueKind, ItemId, LinkTarget, Marks, RichText, RtBlock, Severity,
};
use serde_json::{Value, json};

pub(crate) struct PtCx<'a> {
    pub resolve_doc: &'a dyn Fn(&str) -> Option<ItemId>,
    pub resolve_asset: &'a dyn Fn(&str) -> Option<ItemId>,
    pub issues: &'a mut Vec<PendingIssue>,
}

impl PtCx<'_> {
    fn warn(&mut self, kind: IssueKind, message: String, details: Value) {
        self.issues.push(PendingIssue {
            kind,
            severity: Severity::Warning,
            message,
            details,
        });
    }
}

/// One list-item block, waiting to be grouped into a nested list.
struct ListEntry {
    level: u64,
    ordered: bool,
    block: RtBlock,
}

pub(crate) fn pt_to_richtext(blocks: &[Value], cx: &mut PtCx) -> RichText {
    let mut out = vec![];
    let mut run: Vec<ListEntry> = vec![];
    for item in blocks {
        let ty = item.get("_type").and_then(Value::as_str);
        if ty == Some("block") && item.get("listItem").is_some() {
            run.push(ListEntry {
                level: item.get("level").and_then(Value::as_u64).unwrap_or(1),
                ordered: item.get("listItem").and_then(Value::as_str) == Some("number"),
                block: paragraph(item, cx),
            });
            continue;
        }
        flush_lists(&mut run, &mut out);
        if let Some(found) = images_in(item) {
            for img in &found.images {
                image(img, cx, &mut out);
            }
            if !found.left_out.is_empty() {
                let t = ty.unwrap_or("image");
                cx.warn(
                    IssueKind::UnmappedField,
                    format!("{t} in rich text: {} left out", found.left_out.join(", ")),
                    json!({"type": t, "fields": found.left_out, "check": content::LEFT_OUT}),
                );
            }
            continue;
        }
        match ty {
            Some("block") => out.push(styled(item, cx)),
            Some(t) => {
                let mut details = json!({"type": t});
                if t.to_lowercase().contains("image") && !filled(item) {
                    details["check"] = json!(content::IMAGE);
                }
                cx.warn(
                    IssueKind::ConverterMissing,
                    format!("no converter for Portable Text object type {t}"),
                    details,
                );
                // With no content, all there is to keep is Sanity's own JSON: nothing to show.
                if filled(item) {
                    out.push(RtBlock::Raw {
                        html: item.to_string(),
                    });
                }
            }
            None => {}
        }
    }
    flush_lists(&mut run, &mut out);
    RichText { blocks: out }
}

/// One image object as a media block.
fn image(item: &Value, cx: &mut PtCx, out: &mut Vec<RtBlock>) {
    // alt has no slot here; normalise (Task 6) sets Media.alt from the asset's first use.
    let Some(aref) = asset_ref(item) else {
        cx.warn(
            IssueKind::MissingMedia,
            "image has no asset reference".to_string(),
            json!({"check": content::IMAGE}),
        );
        return;
    };
    let Some(media) = (cx.resolve_asset)(aref) else {
        cx.warn(
            IssueKind::MissingMedia,
            format!("image asset {aref} not found"),
            json!({"ref": aref}),
        );
        return;
    };
    let caption = match item.get("caption") {
        Some(Value::String(s)) if !s.is_empty() => Some(RichText {
            blocks: vec![RtBlock::Paragraph {
                inlines: vec![Inline::Text {
                    text: s.clone(),
                    marks: Marks::default(),
                }],
                align: Align::default(),
            }],
        }),
        Some(Value::Array(a)) if !a.is_empty() => Some(pt_to_richtext(a, cx)),
        _ => None,
    };
    out.push(RtBlock::Media {
        media,
        caption,
        align: Align::default(),
        width: None,
        link: None,
    });
}

/// The images a Portable Text object stands for, as plain `image` objects.
pub(crate) struct Images {
    pub images: Vec<Value>,
    /// Filled-in fields that found no place.
    left_out: Vec<String>,
}

/// `item` as images: an `image`, a custom type built on one (it has its own image asset), or
/// an object holding nothing but images with their alt and captions. None for anything else.
pub(crate) fn images_in(item: &Value) -> Option<Images> {
    let o = item.as_object()?;
    if o.get("_type").and_then(Value::as_str) == Some("image") {
        return Some(Images {
            images: vec![item.clone()],
            left_out: vec![],
        });
    }
    let image_ref = |v| asset_ref(v).filter(|r| r.starts_with("image-"));
    // Fields with content, besides those that describe the image itself.
    let fields = || {
        o.iter().filter(|(k, v)| {
            !k.starts_with('_')
                && !["asset", "alt", "hotspot", "crop"].contains(&&***k)
                && filled(v)
        })
    };
    if let Some(own) = image_ref(item) {
        return Some(Images {
            images: vec![item.clone()],
            left_out: fields()
                .filter(|(k, v)| *k != "caption" && image_ref(v) != Some(own))
                .map(|(k, _)| k.clone())
                .collect(),
        });
    }
    let (nested, mut rest): (Vec<_>, Vec<_>) = fields().partition(|(_, v)| image_ref(v).is_some());
    if !rest.iter().all(|(k, _)| k.starts_with("caption")) {
        return None;
    }
    if nested.is_empty() {
        // Alt text but no image: a slot nobody filled, reported like any image without one.
        return o.contains_key("alt").then(|| Images {
            images: vec![item.clone()],
            left_out: vec![],
        });
    }
    let mut images = vec![];
    for (i, (k, v)) in nested.iter().enumerate() {
        let mut img = (*v).clone();
        img["_type"] = json!("image");
        // `imageItem2` goes with `captionTwo`; a lone image takes whichever caption there is.
        let at = rest
            .iter()
            .position(|(c, _)| ordinal(c).is_some() && ordinal(c) == ordinal(k))
            .or((nested.len() == 1 && !rest.is_empty()).then_some(0));
        if img.get("caption").is_none_or(|c| !filled(c))
            && let Some(at) = at
        {
            img["caption"] = rest.remove(at).1.clone();
        }
        // The object has one alt: it describes the first image.
        if i == 0
            && img.get("alt").is_none_or(|a| !filled(a))
            && let Some(alt) = o.get("alt")
        {
            img["alt"] = alt.clone();
        }
        images.push(img);
    }
    Some(Images {
        images,
        left_out: rest.into_iter().map(|(k, _)| k.clone()).collect(),
    })
}

/// Holds something: not null, blank, empty, or an object with only `_` keys (an image field
/// with no image chosen).
fn filled(v: &Value) -> bool {
    match v {
        Value::Null => false,
        Value::String(s) => !s.trim().is_empty(),
        Value::Array(a) => !a.is_empty(),
        Value::Object(o) => o.keys().any(|k| !k.starts_with('_')),
        _ => true,
    }
}

/// The number a field name ends in: `image2` and `captionTwo` are both 2.
fn ordinal(key: &str) -> Option<usize> {
    let stem = key.trim_end_matches(|c: char| c.is_ascii_digit());
    if stem.len() < key.len() {
        return key[stem.len()..].parse().ok();
    }
    ["One", "Two", "Three", "Four", "Five", "Six"]
        .iter()
        .position(|w| key.ends_with(w))
        .map(|i| i + 1)
}

fn flush_lists(run: &mut Vec<ListEntry>, out: &mut Vec<RtBlock>) {
    let entries = std::mem::take(run);
    let mut pos = 0;
    while pos < entries.len() {
        let level = entries[pos].level;
        out.push(build_list(&entries, &mut pos, level));
    }
}

/// Consumes entries from `pos` at `level`, nesting deeper ones under the previous item.
/// Always consumes at least the entry at `pos`.
fn build_list(entries: &[ListEntry], pos: &mut usize, level: u64) -> RtBlock {
    let ordered = entries[*pos].ordered;
    let mut items: Vec<Vec<RtBlock>> = vec![];
    while *pos < entries.len() {
        let e = &entries[*pos];
        if e.level < level {
            break;
        }
        if e.level > level {
            let nested = build_list(entries, pos, e.level);
            match items.last_mut() {
                Some(last) => last.push(nested),
                None => items.push(vec![nested]),
            }
        } else if e.ordered != ordered {
            break;
        } else {
            items.push(vec![e.block.clone()]);
            *pos += 1;
        }
    }
    RtBlock::List {
        ordered,
        start: 1,
        items,
    }
}

fn styled(block: &Value, cx: &mut PtCx) -> RtBlock {
    let style = block
        .get("style")
        .and_then(Value::as_str)
        .unwrap_or("normal");
    let inlines = inlines(block, cx);
    let align = Align::default();
    if let Some(level) = style
        .strip_prefix('h')
        .and_then(|n| n.parse::<u8>().ok())
        .filter(|n| (1..=6).contains(n))
    {
        return RtBlock::Heading {
            level,
            inlines,
            align,
        };
    }
    let p = RtBlock::Paragraph { inlines, align };
    if style == "blockquote" {
        RtBlock::Quote { blocks: vec![p] }
    } else {
        p
    }
}

fn paragraph(block: &Value, cx: &mut PtCx) -> RtBlock {
    RtBlock::Paragraph {
        inlines: inlines(block, cx),
        align: Align::default(),
    }
}

fn inlines(block: &Value, cx: &mut PtCx) -> Vec<Inline> {
    let defs: &[Value] = block
        .get("markDefs")
        .and_then(Value::as_array)
        .map_or(&[], Vec::as_slice);
    let mut out: Vec<Inline> = vec![];
    let mut last_link: Option<String> = None;
    let children = block.get("children").and_then(Value::as_array);
    for child in children.into_iter().flatten() {
        if child.get("_type").and_then(Value::as_str) != Some("span") {
            let t = child
                .get("_type")
                .and_then(Value::as_str)
                .unwrap_or("unknown");
            cx.warn(
                IssueKind::ConverterMissing,
                format!("no converter for inline object type {t}"),
                json!({"type": t}),
            );
            continue;
        }
        let text = child
            .get("text")
            .and_then(Value::as_str)
            .unwrap_or_default();
        let mut marks = Marks::default();
        let mut link: Option<(String, LinkTarget, bool)> = None;
        let names = child.get("marks").and_then(Value::as_array);
        for m in names.into_iter().flatten().filter_map(Value::as_str) {
            match m {
                "strong" => marks.bold = true,
                "em" => marks.italic = true,
                "underline" => marks.underline = true,
                "code" => marks.code = true,
                "strike-through" => marks.strike = true,
                "sub" => marks.sub = true,
                "sup" => marks.sup = true,
                key => {
                    if link.is_none()
                        && let Some(def) = defs.iter().find(|d| d["_key"] == key)
                        && let Some(t) = link_target(def, cx)
                    {
                        let blank = def.get("blank").and_then(Value::as_bool).unwrap_or(false);
                        link = Some((key.to_string(), t, blank));
                    }
                }
            }
        }
        // A soft break (`\n`, shift+enter in the studio) is a line break, not a space.
        let mut span = vec![];
        for (i, part) in text.split('\n').enumerate() {
            if i > 0 {
                span.push(Inline::Break);
            }
            if !part.is_empty() || text.is_empty() {
                span.push(Inline::Text {
                    text: part.to_string(),
                    marks,
                });
            }
        }
        match link {
            Some((key, target, new_tab)) => {
                if last_link.as_deref() == Some(&key)
                    && let Some(Inline::Link { inlines, .. }) = out.last_mut()
                {
                    inlines.extend(span);
                } else {
                    out.push(Inline::Link {
                        target,
                        new_tab,
                        inlines: span,
                        fragment: None,
                    });
                }
                last_link = Some(key);
            }
            None => {
                out.extend(span);
                last_link = None;
            }
        }
    }
    out
}

/// None leaves the text unlinked (after pushing an issue when the def is a lost internal link).
fn link_target(def: &Value, cx: &mut PtCx) -> Option<LinkTarget> {
    if let Some(href) = def.get("href").and_then(Value::as_str) {
        return Some(LinkTarget::Url(href.to_string()));
    }
    let refd = def
        .as_object()?
        .values()
        .find_map(|v| v.get("_ref").and_then(Value::as_str));
    match refd {
        Some(r) => match (cx.resolve_doc)(r) {
            Some(id) => Some(LinkTarget::Doc(id)),
            None => {
                cx.warn(
                    IssueKind::UnresolvedLink,
                    format!("internal link to {r} not found"),
                    json!({"ref": r}),
                );
                None
            }
        },
        None => {
            let t = def
                .get("_type")
                .and_then(Value::as_str)
                .unwrap_or("unknown");
            let mut details = json!({"type": t});
            if t.to_lowercase().contains("link") {
                details["check"] = json!(content::LINK);
            }
            cx.warn(
                IssueKind::ConverterMissing,
                format!("no converter for annotation type {t}"),
                details,
            );
            None
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use uuid::Uuid;

    fn id(n: u128) -> ItemId {
        ItemId(Uuid::from_u128(n))
    }

    fn t(text: &str, marks: Marks) -> Inline {
        Inline::Text {
            text: text.into(),
            marks,
        }
    }

    fn p(inlines: Vec<Inline>) -> RtBlock {
        RtBlock::Paragraph {
            inlines,
            align: Align::None,
        }
    }

    fn run(blocks: Vec<Value>) -> (RichText, Vec<PendingIssue>) {
        let mut issues = vec![];
        let rd = |r: &str| (r == "doc-1").then(|| id(1));
        let ra = |r: &str| match r {
            "image-abc-1x1-png" => Some(id(2)),
            "image-def-1x1-png" => Some(id(3)),
            _ => None,
        };
        let mut cx = PtCx {
            resolve_doc: &rd,
            resolve_asset: &ra,
            issues: &mut issues,
        };
        let rt = pt_to_richtext(&blocks, &mut cx);
        (rt, issues)
    }

    fn block(style: &str, children: Value) -> Value {
        json!({"_type":"block","style":style,"children":children,"markDefs":[]})
    }

    fn li(kind: &str, level: u64, text: &str) -> Value {
        json!({"_type":"block","style":"normal","listItem":kind,"level":level,
               "children":[{"_type":"span","text":text,"marks":[]}],"markDefs":[]})
    }

    /// R24: a soft break (`\n` in span text, shift+enter in the studio) is a line break.
    #[test]
    fn pt_newline_in_span_is_a_break() {
        let plain = Marks::default();
        let (rt, _) = run(vec![block(
            "normal",
            json!([{"_type":"span","text":"1 High St\nLondon\n","marks":[]},
                   {"_type":"span","text":"UK","marks":["strong"]}]),
        )]);
        assert_eq!(
            rt.blocks,
            vec![p(vec![
                t("1 High St", plain),
                Inline::Break,
                t("London", plain),
                Inline::Break,
                t(
                    "UK",
                    Marks {
                        bold: true,
                        ..Marks::default()
                    }
                ),
            ])]
        );
    }

    #[test]
    fn pt_styles_lists_marks_links() {
        let plain = Marks::default();
        let (rt, issues) = run(vec![
            block("h2", json!([{"_type":"span","text":"Title","marks":[]}])),
            block(
                "blockquote",
                json!([{"_type":"span","text":"Quote","marks":[]}]),
            ),
            li("bullet", 1, "one"),
            li("bullet", 2, "nested"),
            li("bullet", 1, "two"),
            json!({"_type":"block","style":"normal","markDefs":[
                {"_key":"k1","_type":"link","href":"https://example.com"},
                {"_key":"k2","_type":"link","reference":{"_ref":"doc-1","_type":"reference"}}],
              "children":[
                {"_type":"span","text":"b","marks":["strong"]},
                {"_type":"span","text":"i","marks":["em"]},
                {"_type":"span","text":"u","marks":["underline"]},
                {"_type":"span","text":"c","marks":["code"]},
                {"_type":"span","text":"s","marks":["strike-through"]},
                {"_type":"span","text":"ext","marks":["k1"]},
                {"_type":"span","text":"int","marks":["k2"]}]}),
            json!({"_type":"image","asset":{"_ref":"image-abc-1x1-png"}}),
        ]);
        assert!(issues.is_empty(), "{issues:?}");
        let m = |f: fn(&mut Marks)| {
            let mut x = Marks::default();
            f(&mut x);
            x
        };
        assert_eq!(
            rt.blocks,
            vec![
                RtBlock::Heading {
                    level: 2,
                    inlines: vec![t("Title", plain)],
                    align: Align::None
                },
                RtBlock::Quote {
                    blocks: vec![p(vec![t("Quote", plain)])]
                },
                RtBlock::List {
                    ordered: false,
                    start: 1,
                    items: vec![
                        vec![
                            p(vec![t("one", plain)]),
                            RtBlock::List {
                                ordered: false,
                                start: 1,
                                items: vec![vec![p(vec![t("nested", plain)])]],
                            },
                        ],
                        vec![p(vec![t("two", plain)])],
                    ],
                },
                p(vec![
                    t("b", m(|x| x.bold = true)),
                    t("i", m(|x| x.italic = true)),
                    t("u", m(|x| x.underline = true)),
                    t("c", m(|x| x.code = true)),
                    t("s", m(|x| x.strike = true)),
                    Inline::Link {
                        target: LinkTarget::Url("https://example.com".into()),
                        new_tab: false,
                        inlines: vec![t("ext", plain)],
                        fragment: None,
                    },
                    Inline::Link {
                        target: LinkTarget::Doc(id(1)),
                        new_tab: false,
                        inlines: vec![t("int", plain)],
                        fragment: None,
                    },
                ]),
                RtBlock::Media {
                    media: id(2),
                    caption: None,
                    align: Align::None,
                    width: None,
                    link: None,
                },
            ]
        );
    }

    #[test]
    fn pt_ordered_list_and_unresolved_link() {
        let (rt, issues) = run(vec![
            li("number", 1, "a"),
            json!({"_type":"block","style":"normal",
              "markDefs":[{"_key":"k","_type":"link","internal":{"_ref":"gone","_type":"reference"}}],
              "children":[{"_type":"span","text":"x","marks":["k"]}]}),
            json!({"_type":"image","asset":{"_ref":"image-zzz-1x1-png"}}),
        ]);
        assert!(matches!(&rt.blocks[0], RtBlock::List { ordered: true, .. }));
        assert_eq!(rt.blocks[1], p(vec![t("x", Marks::default())]));
        assert_eq!(rt.blocks.len(), 2);
        let kinds: Vec<_> = issues.iter().map(|i| (i.kind, i.severity)).collect();
        assert_eq!(
            kinds,
            vec![
                (IssueKind::UnresolvedLink, Severity::Warning),
                (IssueKind::MissingMedia, Severity::Warning)
            ]
        );
        assert!(issues[0].message.contains("gone"));
    }

    #[test]
    fn pt_image_without_ref_warns_and_caption_is_carried() {
        let (rt, issues) = run(vec![
            json!({"_type":"image","alt":"x"}),
            json!({"_type":"image","asset":{"_ref":"image-abc-1x1-png"},"caption":"Hi"}),
        ]);
        assert_eq!(rt.blocks.len(), 1);
        assert!(matches!(
            &rt.blocks[0],
            RtBlock::Media { caption: Some(c), .. }
                if c.blocks == vec![p(vec![t("Hi", Marks::default())])]
        ));
        assert_eq!(issues.len(), 1);
        assert_eq!(issues[0].kind, IssueKind::MissingMedia);
        assert_eq!(issues[0].severity, Severity::Warning);
    }

    fn caption(b: &RtBlock) -> Option<String> {
        match b {
            RtBlock::Media { caption, .. } => caption.as_ref().map(RichText::plain_text),
            other => panic!("not media: {other:?}"),
        }
    }

    /// A custom type built on `image` is that image, with its own caption; other images and
    /// captions it holds are named in a warning.
    #[test]
    fn pt_custom_image_type_is_an_image() {
        let own = json!({"_type":"imageItem","alt":"a","asset":{"_ref":"image-abc-1x1-png"},
            "caption":"Hi","imageItem1":{"_type":"image","asset":{"_ref":"image-abc-1x1-png"}},
            "imageItem2":{"_type":"image"},"captionTwo":""});
        let (rt, issues) = run(vec![own.clone()]);
        assert_eq!(rt.blocks.len(), 1);
        assert_eq!(caption(&rt.blocks[0]).as_deref(), Some("Hi"));
        assert!(issues.is_empty(), "{issues:?}");

        let mut extra = own;
        extra["imageItem2"] = json!({"_type":"image","asset":{"_ref":"image-def-1x1-png"}});
        let (rt, issues) = run(vec![extra]);
        assert_eq!(rt.blocks.len(), 1);
        assert_eq!(issues.len(), 1);
        assert!(issues[0].message.contains("imageItem2"), "{issues:?}");
    }

    /// An image slot nobody filled leaves a warning, never its JSON as text.
    #[test]
    fn pt_empty_image_slot_is_not_kept_as_text() {
        let (rt, issues) = run(vec![
            json!({"_type":"imageItem","_key":"a"}),
            json!({"_type":"imageItem","_key":"b","alt":"x","caption":"y"}),
        ]);
        assert!(rt.blocks.is_empty(), "{rt:?}");
        let kinds: Vec<_> = issues.iter().map(|i| i.kind).collect();
        assert_eq!(
            kinds,
            [IssueKind::ConverterMissing, IssueKind::MissingMedia]
        );
    }

    /// An object holding only images: each becomes an image, captions paired by number.
    #[test]
    fn pt_object_of_images_becomes_each_image() {
        let img = |r: &str| json!({"_type":"image","asset":{"_ref":r}});
        let (rt, issues) = run(vec![json!({"_type":"pair","alt":"a",
            "captionTwo":"Second","imageItem1":img("image-abc-1x1-png"),
            "imageItem2":img("image-def-1x1-png")})]);
        assert_eq!(rt.blocks.len(), 2);
        assert_eq!(caption(&rt.blocks[0]), None);
        assert_eq!(caption(&rt.blocks[1]).as_deref(), Some("Second"));
        assert!(issues.is_empty(), "{issues:?}");
        // One image: a plain `caption` is its caption.
        let (rt, _) = run(vec![
            json!({"_type":"figure","caption":"C","image":img("image-abc-1x1-png")}),
        ]);
        assert_eq!(caption(&rt.blocks[0]).as_deref(), Some("C"));
        // Anything else in it: not just images, so it stays as it is.
        let (rt, issues) = run(vec![
            json!({"_type":"cta","title":"Book","image":img("image-abc-1x1-png")}),
        ]);
        assert!(matches!(rt.blocks[0], RtBlock::Raw { .. }));
        assert_eq!(issues[0].kind, IssueKind::ConverterMissing);
    }

    #[test]
    fn pt_unknown_inline_object_is_converter_missing() {
        let obj = json!({"_type":"youtube","url":"https://y.t/1"});
        let (rt, issues) = run(vec![obj.clone()]);
        assert_eq!(
            rt.blocks,
            vec![RtBlock::Raw {
                html: obj.to_string()
            }]
        );
        assert_eq!(issues.len(), 1);
        assert_eq!(issues[0].kind, IssueKind::ConverterMissing);
        assert_eq!(issues[0].severity, Severity::Warning);
    }
}
