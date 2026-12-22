//! Content: the document tree (type, then parent hierarchy, loaded per node) and the
//! selected document's detail. Links that point nowhere are red and say so.

use gpui::{
    Context, FontWeight, Hsla, InteractiveElement, IntoElement, ParentElement,
    StatefulInteractiveElement, Styled, div, prelude::FluentBuilder, px, uniform_list,
};
use gpui_component::{ActiveTheme, h_flex, v_flex};
use porter_model::{Resolution, Severity};

use super::overview::error;
use crate::project_window::ProjectWindow;
use crate::theme::{ROW_TABLE, radius, space, tabular, text, tokens};
use crate::ui::focus::ring;
use crate::ui::icons::icon;
use crate::ui::path_label::PathLabel;
use crate::ui::table::{self, Col, heading, muted, pair};
use crate::vm::content::{Detail, Line, Mark, NodeKey, Row, RowKind, status_text, status_tone};
use crate::vm::issues::kind_label;
use crate::vm::pipeline::Tone;
use crate::vm::words::{count, num, sentence};

pub fn render(w: &ProjectWindow, cx: &mut Context<ProjectWindow>) -> impl IntoElement {
    let t = tokens(cx);
    let rows = w.content.rows();
    let n = rows.len();
    // Nothing to list yet: the whole pane says why, not a lone row.
    let whole: Option<gpui::AnyElement> = match rows.as_slice() {
        [
            Row {
                kind: RowKind::Loading,
                ..
            },
        ] => Some(table::loading("Reading documents\u{2026}", cx).into_any_element()),
        [
            Row {
                kind: RowKind::Error(e),
                ..
            },
        ] => Some(error(e, cx).into_any_element()),
        [
            Row {
                kind: RowKind::Empty(why),
                ..
            },
        ] => Some(table::empty("No documents yet", *why, cx).into_any_element()),
        _ => None,
    };
    let docs: u64 = rows
        .iter()
        .map(|r| match r.kind {
            RowKind::Type { count, .. } => count,
            _ => 0,
        })
        .sum();
    let total = if docs > 0 {
        count(docs, "document")
    } else {
        String::new()
    };
    let tree = uniform_list(
        "content-tree",
        n,
        cx.processor(move |this, range: std::ops::Range<usize>, window, cx| {
            let rows = this.content.rows();
            range
                .filter_map(|i| {
                    let here = this.navs.content.on(i, n, window);
                    Some(tree_row(i, rows.get(i)?.clone(), here, cx))
                })
                .collect::<Vec<_>>()
        }),
    )
    .size_full();
    let tree = w
        .navs
        .content
        .wrap(tree, n, 1, |w| &mut w.navs.content, tree_key, cx);
    h_flex()
        .size_full()
        .child(
            v_flex()
                .w(px(400.))
                .flex_none()
                .h_full()
                .pt(space::S4)
                .px(space::S4)
                .gap(space::S3)
                .border_r_1()
                .border_color(t.border)
                .child(
                    div()
                        .px(space::S2)
                        .child(table::page_head("Content", total, cx)),
                )
                .child(div().flex_1().min_h_0().child(match whole {
                    Some(w) => w,
                    None => tree.into_any_element(),
                })),
        )
        .child(
            v_flex()
                .id("content-detail")
                .flex_1()
                .min_w_0()
                .h_full()
                .overflow_y_scroll()
                .p(space::S6)
                .child(detail(w, cx)),
        )
}

/// Right opens a row and Left closes it, or goes up to what holds it. Enter does what a
/// click does.
fn tree_key(w: &mut ProjectWindow, i: usize, key: &str, cx: &mut Context<ProjectWindow>) {
    let rows = w.content.rows();
    let Some(row) = rows.get(i) else { return };
    let (node, open, holds) = match &row.kind {
        RowKind::Type { name, expanded, .. } => (NodeKey::Type(name.clone()), *expanded, true),
        RowKind::Doc { node, expanded, .. } => {
            (NodeKey::Doc(node.id), *expanded, node.has_children)
        }
        RowKind::More { parent, .. } => {
            return match key {
                "enter" | "space" => w.content_more(parent.clone(), cx),
                _ => {}
            };
        }
        _ => return,
    };
    match (key, &row.kind) {
        ("right", _) if holds && !open => w.content_toggle(node, cx),
        ("left", _) if open => w.content_toggle(node, cx),
        ("left", _) => {
            if let Some(up) = rows[..i].iter().rposition(|r| r.depth < row.depth) {
                w.navs.content.go(up, 1);
            }
        }
        ("right", _) => {}
        (_, RowKind::Doc { node, .. }) => w.content_select(node.id, cx),
        _ => w.content_toggle(node, cx),
    }
}

fn tree_row(i: usize, row: Row, here: bool, cx: &mut Context<ProjectWindow>) -> gpui::AnyElement {
    let t = tokens(cx);
    let base = h_flex()
        .id(("content-row", i))
        .w_full()
        .h(ROW_TABLE)
        .flex_none()
        .items_center()
        .gap_1()
        .pl(px(8.0 + row.depth as f32 * 16.0))
        .pr(px(8.))
        .rounded(radius::SM)
        .hover(|d| d.bg(t.hover))
        .text_size(text::DENSE)
        .text_color(t.text)
        .whitespace_nowrap()
        .overflow_hidden()
        .when(here, |d| d.child(ring(t.accent, |_, _| true)));
    let arrow = |open: bool| {
        icon(
            if open {
                "chevron-down"
            } else {
                "chevron-right"
            },
            13.,
            t.muted,
        )
    };
    match row.kind {
        RowKind::Type {
            name,
            count,
            expanded,
        } => {
            let key = NodeKey::Type(name.clone());
            base.cursor_pointer()
                .child(arrow(expanded))
                .child(div().font_weight(FontWeight::MEDIUM).child(name))
                .child(div().flex_1())
                .child(
                    tabular(div())
                        .flex_none()
                        .text_color(t.muted)
                        .child(num(count)),
                )
                .on_click(cx.listener(move |this, _, _, cx| {
                    this.navs.content.at = i;
                    this.content_toggle(key.clone(), cx)
                }))
                .into_any_element()
        }
        RowKind::Doc {
            node,
            expanded,
            selected,
        } => {
            let id = node.id;
            let key = NodeKey::Doc(id);
            let toggle = div()
                .id(("content-toggle", i))
                .w_4()
                .flex_none()
                .when(node.has_children, |d| d.child(arrow(expanded)));
            let toggle = if node.has_children {
                toggle.on_click(cx.listener(move |this, _, _, cx| {
                    cx.stop_propagation();
                    this.content_toggle(key.clone(), cx)
                }))
            } else {
                toggle
            };
            // Only what needs a look is marked: most documents are fine.
            let mark = node
                .worst_status
                .as_ref()
                .and_then(|s| match status_tone(s) {
                    Tone::Danger => Some(table::mark(Severity::Error, cx)),
                    Tone::Warning => Some(table::mark(Severity::Warning, cx)),
                    Tone::Success => None,
                });
            let title = if node.title.is_empty() {
                node.path.clone()
            } else {
                node.title.clone()
            };
            base.cursor_pointer()
                .when(selected, |b| b.bg(t.panel))
                .child(toggle)
                .children(mark)
                .child(table::cell(("content-title", i), title, Col::Flex))
                .child(
                    div()
                        .w(px(130.))
                        .flex_none()
                        .child(PathLabel::new(("content-path", i), node.path)),
                )
                .on_click(cx.listener(move |this, _, _, cx| {
                    this.navs.content.at = i;
                    this.content_select(id, cx)
                }))
                .into_any_element()
        }
        RowKind::More {
            parent,
            shown,
            total,
        } => base
            .text_color(t.accent)
            .cursor_pointer()
            .child(format!(
                "Load more ({} of {} shown)",
                num(shown),
                num(total)
            ))
            .on_click(cx.listener(move |this, _, _, cx| this.content_more(parent.clone(), cx)))
            .into_any_element(),
        RowKind::Loading => base
            .text_color(t.muted)
            .child("Loading\u{2026}")
            .into_any_element(),
        RowKind::Error(e) => base.text_color(t.err).child(e).into_any_element(),
        RowKind::Empty(why) => base.text_color(t.muted).child(why).into_any_element(),
    }
}

fn detail(w: &ProjectWindow, cx: &mut Context<ProjectWindow>) -> gpui::AnyElement {
    let t = tokens(cx);
    let d: &Detail = match w.content.detail() {
        None if w.content.selected().is_none() => {
            return table::empty(
                "No document selected",
                "Select one to see where it came from and where it went.",
                cx,
            )
            .into_any_element();
        }
        None => return table::loading("Reading the document\u{2026}", cx).into_any_element(),
        Some(Err(e)) => return error(e, cx).into_any_element(),
        Some(Ok(d)) => d,
    };
    let labels = w.content.labels();
    let kv = |k: &'static str, v: String| pair(k, v, cx);
    // A path or URL: cut in the middle, whole on hover.
    let path_kv = |id: &'static str, k: &'static str, v: String| {
        pair(k, div().pt(px(1.)).child(PathLabel::new(id, v)), cx)
    };
    let mut out = v_flex().gap(space::S6);
    let src = &d.item.source;
    let mut head = v_flex().gap_1().child(
        div()
            .text_size(text::TITLE)
            .font_weight(FontWeight::SEMIBOLD)
            .min_w_0()
            .child(
                d.item
                    .row
                    .title
                    .clone()
                    .unwrap_or_else(|| "Untitled".into()),
            ),
    );
    head = head.child(path_kv(
        "content-old-url",
        "Old URL",
        src.url.clone().unwrap_or_else(|| "None".into()),
    ));
    match &d.doc {
        Ok(doc) => {
            head = head
                .child(path_kv("content-new-path", "New path", doc.path.clone()))
                .child(kv("Type", doc.doc_type.clone()))
                .child(kv("Status", format!("{:?}", doc.status)));
            if let Some(p) = doc.parent {
                let v = match labels.get(&p) {
                    Some(Some(t)) => format!("→ {t}"),
                    Some(None) => format!("unresolved: no document {p}"),
                    None => "→ resolving…".into(),
                };
                head = head.child(kv("Parent", v));
            }
        }
        Err(e) => head = head.child(div().text_color(t.err).child(e.clone())),
    }
    head = head.child(kv("Source", format!("{} {}", src.connector, src.source_id)));
    out = out.child(head);
    if let Some(e) = &w.content.labels_error {
        out = out.child(
            div()
                .text_color(t.err)
                .child(format!("Could not look up link targets: {e}")),
        );
    }

    let statuses = d.statuses();
    out = out
        .child(heading("Statuses"))
        .child(if statuses.is_empty() {
            muted("No stage has given it a status yet.", cx).into_any_element()
        } else {
            v_flex()
                .gap_1()
                .children(statuses.into_iter().map(|(stage, st)| {
                    h_flex()
                        .gap_2()
                        .text_size(text::DENSE)
                        .child(div().w(px(96.)).text_color(t.muted).child(sentence(&stage)))
                        .child(
                            div()
                                .text_color(tone_color(status_tone(st), cx))
                                .child(status_text(st)),
                        )
                }))
                .into_any_element()
        });

    let fields = d.fields(labels);
    out = out.child(heading("Fields")).child(if fields.is_empty() {
        muted("No fields.", cx).into_any_element()
    } else {
        v_flex()
            .children(fields.into_iter().map(|f| {
                h_flex()
                    .gap_2()
                    .py_1()
                    .text_size(text::DENSE)
                    .border_b_1()
                    .border_color(t.border)
                    .child(div().w_48().flex_none().child(f.name))
                    .child(
                        div()
                            .min_w_0()
                            .when(f.unresolved, |d| d.text_color(t.err))
                            .child(f.value),
                    )
            }))
            .into_any_element()
    });

    for (label, lines) in d.rich_texts(labels) {
        out = out.child(heading(format!("Rich text: {label}"))).child(
            v_flex()
                .gap_1()
                .p_2()
                .border_1()
                .border_color(t.border)
                .rounded(radius::MD)
                .children(lines.into_iter().map(|l| rt_line(l, cx))),
        );
    }

    let outline = d.outline();
    if !outline.is_empty() {
        out = out
            .child(heading("Layout"))
            .child(v_flex().children(outline.into_iter().map(|(depth, label)| {
                div()
                    .text_size(text::DENSE)
                    .font_family(cx.theme().mono_font_family.clone())
                    .pl(px(depth as f32 * 16.0))
                    .child(label)
            })));
    }

    out = out
        .child(heading("Issues"))
        .child(issues_list(&d.item.issues, cx));
    out.into_any_element()
}

fn rt_line(l: Line, cx: &Context<ProjectWindow>) -> impl IntoElement {
    let t = tokens(cx);
    let mono = cx.theme().mono_font_family.clone();
    let row = h_flex()
        .flex_wrap()
        .gap_x_1()
        .text_size(text::DENSE)
        .child(div().text_color(t.faint).font_family(mono).child(l.prefix));
    let row = row.when(l.heading, |r| {
        r.text_size(text::BODY).font_weight(FontWeight::SEMIBOLD)
    });
    row.children(l.spans.into_iter().map(|s| {
        let color = match s.mark {
            Mark::Plain => None,
            Mark::Resolved | Mark::External => Some(t.accent),
            Mark::Pending => Some(t.muted),
            Mark::Unresolved => Some(t.err),
        };
        let text = match &s.note {
            Some(n) => format!("{} [{n}]", s.text),
            None => s.text,
        };
        let el = div().child(text);
        match color {
            Some(c) => el.text_color(c).underline(),
            None => el,
        }
    }))
}

/// An item's issues, or that it has none. Each says what it is, in words, beside its mark.
pub fn issues_list(
    issues: &[porter_model::Issue],
    cx: &Context<ProjectWindow>,
) -> gpui::AnyElement {
    if issues.is_empty() {
        return muted("No issues.", cx).into_any_element();
    }
    v_flex()
        .children(issues.iter().map(|i| {
            let closed = match i.resolution {
                Resolution::Open => "",
                _ => " (resolved)",
            };
            table::reason(
                i.severity,
                format!("{}{closed}: {}", kind_label(i.kind), i.message),
                cx,
            )
            .px_0()
        }))
        .into_any_element()
}

fn tone_color(tone: Tone, cx: &Context<ProjectWindow>) -> Hsla {
    let t = tokens(cx);
    match tone {
        // Not green: that is for what has been written and verified.
        Tone::Success => t.text,
        Tone::Warning => t.warn,
        Tone::Danger => t.err,
    }
}
