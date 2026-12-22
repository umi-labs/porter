//! Mapping: the types on the left, the picked one's settings and fields on the right over
//! porter.toml's `[mapping]`. A row carries only a mark; what is wrong with it and its
//! editor open under it. Every change saves at once (comments kept) and the schema check
//! re-runs in the background.

use std::collections::HashMap;

use gpui::prelude::*;
use gpui::{
    AppContext, Context, Entity, EntityId, Focusable, FontWeight, InteractiveElement, IntoElement,
    ParentElement, Stateful, StatefulInteractiveElement, Styled, Window, canvas, div, px,
};
use gpui_component::input::{Input, InputEvent, InputState};
use gpui_component::{h_flex, v_flex};
use porter_engine::mapping::KeyType;
use porter_engine::mapping::edit::{BlockEdit, FieldMapEdit, MappingDoc};

use porter_engine::session::RunPlan;
use porter_model::{Severity, Stage};

use super::overview::error;
use crate::project_window::{ProjectWindow, dry};
use crate::theme::{ROW_TABLE, radius, space, tabular, text, tokens};
use crate::ui::buttons::{Kind, button, enabled};
use crate::ui::focus::{ring, tabbable};
use crate::ui::path_label::{cut_end, fitted};
use crate::ui::table::{self, Col, heading, muted};
use crate::vm::mapping::{
    self, Mapping, Picker, RowIssue, move_transform, parse_pairs, parse_transform, transform_label,
};
use crate::vm::words::{count, num, plain};

/// The editor's text boxes, refilled when the selection changes or a save lands.
pub struct Inputs {
    type_to: Entity<InputState>,
    path: Entity<InputState>,
    key: Entity<InputState>,
    status: Entity<InputState>,
    type_reason: Entity<InputState>,
    field_to: Entity<InputState>,
    field_reason: Entity<InputState>,
    transform: Entity<InputState>,
    block_to: Entity<InputState>,
    block_fields: Entity<InputState>,
    raw_block: Entity<InputState>,
    /// What each box held when it was last filled: anything else in it is not saved.
    saved: HashMap<EntityId, String>,
    /// The box a save is under way for, when the save rewrites or empties it.
    own: Option<EntityId>,
}

impl Inputs {
    pub fn new(window: &mut Window, cx: &mut Context<ProjectWindow>) -> Inputs {
        let mut one = || {
            let input = cx.new(|cx| InputState::new(window, cx));
            // The mark on an unsaved box is drawn by the window.
            cx.subscribe(&input, |_, _, e: &InputEvent, cx| {
                if matches!(e, InputEvent::Change) {
                    cx.notify();
                }
            })
            .detach();
            input
        };
        Inputs {
            type_to: one(),
            path: one(),
            key: one(),
            status: one(),
            type_reason: one(),
            field_to: one(),
            field_reason: one(),
            transform: one(),
            block_to: one(),
            block_fields: one(),
            raw_block: one(),
            saved: HashMap::new(),
            own: None,
        }
    }

    /// The box holds something that has not been saved.
    fn unsaved(&self, input: &Entity<InputState>, cx: &Context<ProjectWindow>) -> bool {
        // Spaces apart: `a=b,c=d` is saved as `a=b, c=d`.
        let bare = |s: &str| s.split_whitespace().collect::<String>();
        self.saved
            .get(&input.entity_id())
            .is_some_and(|s| bare(s) != bare(&input.read(cx).value()))
    }

    /// Puts the selected rows' values in the boxes.
    pub fn fill(&mut self, m: &Mapping, window: &mut Window, cx: &mut Context<ProjectWindow>) {
        self.saved.clear();
        self.refresh(m, window, cx);
    }

    /// `fill` after a save or a check: a box typed in but not saved keeps its text.
    pub fn refresh(&mut self, m: &Mapping, window: &mut Window, cx: &mut Context<ProjectWindow>) {
        let ty = m
            .selected_type
            .as_ref()
            .and_then(|t| m.type_rows().into_iter().find(|r| &r.name == t))
            .unwrap_or_default();
        let field = m
            .selected_type
            .as_ref()
            .zip(m.selected_field.as_ref())
            .and_then(|(t, f)| m.field_rows(t).into_iter().find(|r| &r.path == f))
            .unwrap_or_default();
        let block = m
            .selected_block
            .and_then(|i| m.block_rows().into_iter().nth(i))
            .unwrap_or_default();
        let key = ty.key.split(' ').next().unwrap_or_default().to_string();
        let status = ty.status.replace(" → ", "=");
        // A refused save leaves its box as it was typed.
        let own = self.own.take().filter(|_| m.messages().is_empty());
        let boxes = [
            (&self.type_to, ty.to.unwrap_or_default()),
            (&self.path, ty.path.unwrap_or_default()),
            (&self.key, key),
            (&self.status, status),
            (&self.type_reason, ty.drop_reason.unwrap_or_default()),
            (&self.field_to, field.to),
            (&self.field_reason, field.reason.unwrap_or_default()),
            (&self.transform, String::new()),
            (&self.block_to, block.to.unwrap_or_default()),
            (&self.block_fields, block.fields),
            (
                &self.raw_block,
                m.raw_block().unwrap_or_default().to_string(),
            ),
        ];
        let mut saved = HashMap::new();
        for (input, v) in boxes {
            let id = input.entity_id();
            if own == Some(id) || !self.unsaved(input, cx) {
                input.update(cx, |s, cx| s.set_value(v.clone(), window, cx));
            }
            saved.insert(id, v);
        }
        self.saved = saved;
    }
}

fn value(e: &Entity<InputState>, cx: &Context<ProjectWindow>) -> String {
    e.read(cx).value().trim().to_string()
}

fn opt(s: &str) -> Option<&str> {
    (!s.is_empty()).then_some(s)
}

/// Applies `f` to the document and sends it to be saved; a no-op while a save is in flight.
fn edit(
    this: &mut ProjectWindow,
    cx: &mut Context<ProjectWindow>,
    f: impl FnOnce(&mut MappingDoc),
) {
    this.mapping_edit(f);
    cx.notify();
}

pub fn render(w: &ProjectWindow, cx: &mut Context<ProjectWindow>) -> impl IntoElement {
    let m = &w.mapping;
    if let Some(e) = m.error() {
        return v_flex()
            .p(space::S4)
            .gap(space::S2)
            .child(error(e, cx))
            .child(reload_button(cx))
            .into_any_element();
    }
    if m.loading() {
        return table::loading("Reading porter.toml…", cx).into_any_element();
    }
    if m.type_rows().is_empty() {
        return v_flex()
            .size_full()
            .justify_center()
            .child(
                table::empty(
                    "Nothing to map yet",
                    "Analyse finds the source types and fields, then seeds [mapping] in \
                     porter.toml with defaults for you to edit here.",
                    cx,
                )
                .child(
                    button("map-analyse", Kind::Primary, "Run analyse", cx).on_click(cx.listener(
                        |this, _, _, cx| this.start(RunPlan::Stage(Stage::Analyse, dry()), cx),
                    )),
                ),
            )
            .into_any_element();
    }
    let t = tokens(cx);
    let (errors, warnings) = m.counts();
    let (errors, warnings) = (errors as u64, warnings as u64);
    let state = if m.saving() {
        "Saving and checking\u{2026}"
    } else {
        "Set saves to porter.toml. Comments are kept."
    };
    let head = h_flex()
        .w_full()
        .flex_none()
        .gap(space::S3)
        .items_center()
        .child(
            div()
                .flex_1()
                .min_w_0()
                .child(table::page_head("Mapping", state, cx)),
        )
        // The mapping is what the dry run was of: say it no longer holds, and why.
        .children(
            w.pipeline
                .load_stale()
                .map(|why| muted(format!("The dry run is out of date. {why}"), cx)),
        );
    let mut notes = v_flex().flex_none().gap(space::S2);
    if !m.messages().is_empty() {
        notes = notes.child(
            v_flex()
                .gap(space::S1)
                .items_start()
                .text_color(t.err)
                .child(div().font_weight(FontWeight::SEMIBOLD).child("Not saved"))
                .children(m.messages().iter().map(|s| div().child(s.clone())))
                .children(m.needs_reload().then(|| reload_button(cx))),
        );
    }
    if errors + warnings > 0 {
        notes = notes.child(problems(w, errors, warnings, cx));
    }
    // Blocks have their own page: they belong to no one type.
    let mut right = w
        .areas
        .mapping
        .wrap("mapping-detail", v_flex())
        .flex_1()
        .min_w_0()
        .h_full()
        .pl(space::S6)
        .pb(space::S6)
        .gap(space::S6);
    right = if w.mapping_blocks || m.selected_block.is_some() {
        right
            .child(
                v_flex()
                    .gap(space::S2)
                    .child(heading("Blocks"))
                    .child(blocks_table(w, cx)),
            )
            .child(raw_block_editor(w, cx))
    } else if let Some(ty) = m.selected_type.clone() {
        right.child(type_editor(w, &ty, cx)).child(
            v_flex()
                .gap(space::S2)
                .child(heading("Fields"))
                .child(fields_table(w, &ty, cx)),
        )
    } else {
        right.child(table::empty(
            "Select a type",
            "Its fields, and what is wrong with them, show here.",
            cx,
        ))
    };
    let left = w
        .areas
        .types
        .wrap("mapping-types", v_flex())
        .w(px(if w.narrow { 220. } else { 280. }))
        .flex_none()
        .h_full()
        .pr(space::S3)
        .border_r_1()
        .border_color(t.border)
        .child(types_list(w, cx));
    v_flex()
        .size_full()
        .px(space::S6)
        .pt(space::S4)
        .gap(space::S4)
        .child(head)
        .child(notes)
        .child(
            h_flex()
                .flex_1()
                .min_h_0()
                .items_start()
                .child(left)
                .child(right),
        )
        .into_any_element()
}

/// The level of a schema-check message.
fn severity(error: bool) -> Severity {
    if error {
        Severity::Error
    } else {
        Severity::Warning
    }
}

/// One line that says how much is wrong and whether it blocks Apply; the list opens under
/// it, errors first, each a link to its row.
fn problems(
    w: &ProjectWindow,
    errors: u64,
    warnings: u64,
    cx: &mut Context<ProjectWindow>,
) -> impl IntoElement {
    let t = tokens(cx);
    let m = &w.mapping;
    let open = w.mapping_problems;
    let bar = h_flex()
        .w_full()
        .gap(space::S3)
        .items_center()
        .p(space::S2)
        .pl(space::S3)
        .children((errors > 0).then(|| {
            table::level_count(Severity::Error, errors, cx).child(if errors == 1 {
                "error"
            } else {
                "errors"
            })
        }))
        .children((warnings > 0).then(|| {
            table::level_count(Severity::Warning, warnings, cx).child(if warnings == 1 {
                "warning"
            } else {
                "warnings"
            })
        }))
        .child(
            muted(
                if errors > 0 {
                    "Errors must be fixed before you can apply."
                } else {
                    "Nothing here blocks Apply."
                },
                cx,
            )
            .flex_1(),
        )
        .child(
            button(
                "map-problems",
                Kind::Ghost,
                if open { "Hide list" } else { "Show list" },
                cx,
            )
            .on_click(cx.listener(|this, _, _, cx| {
                this.mapping_problems = !this.mapping_problems;
                cx.notify();
            })),
        )
        .child(
            button("map-next", Kind::Secondary, "Next problem", cx)
                .on_click(cx.listener(|this, _, window, cx| this.mapping_next_problem(window, cx))),
        );
    let list = open.then(|| {
        let mut on_rows = m.problems();
        on_rows.sort_by_key(|p| !p.error);
        let more = on_rows.len().saturating_sub(MAX_LISTED);
        w.areas
            .problems
            .wrap("map-problem-list", v_flex())
            .max_h(px(260.))
            .border_t_1()
            .border_color(t.border)
            // Those with no row have nowhere to jump to; they come first, whole.
            .children(m.general_issues().iter().map(|g| {
                table::reason(
                    severity(g.error),
                    format!("Whole config: {}", g.message),
                    cx,
                )
            }))
            .children(
                on_rows
                    .into_iter()
                    .take(MAX_LISTED)
                    .enumerate()
                    .map(|(i, p)| {
                        let to = p.target.clone();
                        table::clickable(table::row(("problem", i), false, cx), cx)
                            .child(table::mark(severity(p.error), cx))
                            .child(table::cell(("problem-what", i), p.what, Col::Fixed(200.)))
                            .child(
                                table::cell(("problem-why", i), p.why, Col::Flex)
                                    .text_color(t.muted),
                            )
                            .on_click(cx.listener(move |this, _, window, cx| {
                                this.mapping_goto(to.clone(), window, cx)
                            }))
                    }),
            )
            .children((more > 0).then(|| {
                muted(
                    format!(
                        "{} more. Next problem steps through them all.",
                        num(more as u64)
                    ),
                    cx,
                )
                .p(space::S2)
            }))
    });
    v_flex()
        .w_full()
        .rounded(radius::MD)
        .border_1()
        .border_color(t.border)
        .bg(t.surface)
        .child(bar)
        .children(list)
}

/// Most problems listed at once.
const MAX_LISTED: usize = 200;

fn reload_button(cx: &mut Context<ProjectWindow>) -> impl IntoElement {
    button("mapping-reload", Kind::Secondary, "Reload porter.toml", cx)
        .on_click(cx.listener(|this, _, _, cx| this.mapping_reload(cx)))
}

/// What is wrong with the row above.
fn issue_list(issues: &[RowIssue], cx: &Context<ProjectWindow>) -> gpui::Div {
    v_flex().children(
        issues
            .iter()
            .map(|i| table::reason(severity(i.error), i.message.clone(), cx)),
    )
}

/// The mark column of a row: its worst level, or nothing.
fn mark_cell(issues: &[RowIssue], cx: &Context<ProjectWindow>) -> gpui::Div {
    div()
        .w(px(14.))
        .flex_none()
        .children(mapping::level(issues).map(|l| table::mark(l, cx)))
}

/// The types, each with where it goes; then the blocks. A row only carries its mark: the
/// reasons are in the detail beside it.
fn types_list(w: &ProjectWindow, cx: &mut Context<ProjectWindow>) -> impl IntoElement {
    let t = tokens(cx);
    let m = &w.mapping;
    let blocks_on = w.mapping_blocks || m.selected_block.is_some();
    let mut list = v_flex().gap(px(1.));
    for (i, r) in m.type_rows().into_iter().enumerate() {
        // A type keeps its mark for its fields' problems too, or the list hides them.
        let mut all = r.issues.clone();
        all.extend(m.field_rows(&r.name).into_iter().flat_map(|f| f.issues));
        let to = match (&r.to, r.unmapped) {
            (_, true) => "Not mapped".to_string(),
            (Some(to), _) => format!("to {to}"),
            (None, _) => "Dropped".into(),
        };
        let errors = all.iter().filter(|i| i.error).count() as u64;
        let on = !blocks_on && m.selected_type.as_deref() == Some(&r.name);
        let name = r.name.clone();
        list = list.child(
            h_flex()
                .id(("map-type", i))
                .w_full()
                .flex_none()
                .items_center()
                .gap(space::S2)
                .px(space::S2)
                .py(px(5.))
                .rounded(radius::SM)
                .text_size(text::DENSE)
                .line_height(px(16.))
                .cursor_pointer()
                .when(on, |d| d.bg(t.panel))
                .when(!on, |d| d.hover(|d| d.bg(t.hover)))
                .child(mark_cell(&all, cx))
                .child(
                    v_flex()
                        .flex_1()
                        .min_w_0()
                        .child(
                            div()
                                .truncate()
                                .when(on, |d| d.font_weight(FontWeight::MEDIUM))
                                .child(r.name.clone()),
                        )
                        .child(
                            h_flex()
                                .gap(space::S2)
                                .text_color(t.muted)
                                .child(div().flex_1().min_w_0().child(fitted(to.into(), cut_end)))
                                .children((errors > 0).then(|| {
                                    div()
                                        .flex_none()
                                        .text_color(t.err)
                                        .child(count(errors, "error"))
                                })),
                        ),
                )
                .child(
                    tabular(div())
                        .flex_none()
                        .text_color(t.muted)
                        .child(num(r.count as u64)),
                )
                .map(|d| tabbable(d, cx))
                .on_click(cx.listener(move |this, _, window, cx| {
                    this.mapping_blocks = false;
                    this.mapping_select(Some(name.clone()), None, None, window, cx)
                })),
        );
    }
    let rows = m.block_rows();
    let issues: Vec<_> = rows.iter().flat_map(|b| b.issues.clone()).collect();
    list.child(
        div().pt(space::S3).child(
            h_flex()
                .id("map-blocks")
                .w_full()
                .h(ROW_TABLE)
                .items_center()
                .gap(space::S2)
                .px(space::S2)
                .rounded(radius::SM)
                .text_size(text::DENSE)
                .cursor_pointer()
                .when(blocks_on, |d| d.bg(t.panel).font_weight(FontWeight::MEDIUM))
                .when(!blocks_on, |d| d.hover(|d| d.bg(t.hover)))
                .child(mark_cell(&issues, cx))
                .child(div().flex_1().child("Layout blocks"))
                .child(
                    tabular(div())
                        .flex_none()
                        .text_color(t.muted)
                        .child(num(rows.len() as u64)),
                )
                .map(|d| tabbable(d, cx))
                .on_click(cx.listener(|this, _, window, cx| {
                    this.mapping_blocks = true;
                    let ty = this.mapping.selected_type.clone();
                    this.mapping_select(ty, None, None, window, cx)
                })),
        ),
    )
}

/// The schema check's message in a few words, for the row; the whole of it opens under it.
fn short_reason(msg: &str) -> String {
    if msg.contains("does not exist") {
        "Not on the new site".into()
    } else if msg.contains("has no mapping") {
        "Choose where it goes".into()
    } else {
        plain(msg)
    }
}

/// The fields of a type; the picked one's reasons and editor open right under it.
fn fields_table(w: &ProjectWindow, ty: &str, cx: &mut Context<ProjectWindow>) -> impl IntoElement {
    let m = &w.mapping;
    // In a narrow window the samples give way, and the names take what is left.
    let narrow = w.narrow;
    let (name_w, to_w, note_w) = if narrow {
        (Col::Flex, Col::Fixed(110.), Col::Fixed(130.))
    } else {
        (Col::Fixed(170.), Col::Fixed(140.), Col::Fixed(140.))
    };
    let mut cols = vec![("", Col::Fixed(14.)), ("Source field", name_w)];
    if !narrow {
        cols.push(("Samples", Col::Flex));
    }
    cols.extend([
        ("Filled", Col::Fixed(48.)),
        ("Goes to", to_w),
        ("Notes", note_w),
    ]);
    let mut out = v_flex().child(table::header(&cols, cx));
    let t = tokens(cx);
    for (i, r) in m.field_rows(ty).into_iter().enumerate() {
        let to = if r.unmapped {
            "Not mapped".to_string()
        } else if r.drop {
            "Dropped".to_string()
        } else {
            r.to.clone()
        };
        let quiet = r.unmapped || r.drop;
        let transforms = r
            .transforms
            .iter()
            .map(transform_label)
            .collect::<Vec<_>>()
            .join(", then ");
        // Why the row is marked, before what is done to its value.
        let (note, bad) = match r.issues.iter().find(|i| i.error).or(r.issues.first()) {
            Some(i) => (short_reason(&i.message), i.error),
            None => (transforms, false),
        };
        let on = m.selected_field.as_deref() == Some(&r.path);
        let (ty_, path) = (ty.to_string(), r.path.clone());
        let pick = (!on).then(|| r.path.clone());
        out = out.child(
            table::clickable(table::row(("map-field", i), on, cx), cx)
                .child(mark_cell(&r.issues, cx))
                .child(table::cell(("map-field-path", i), r.path.clone(), name_w))
                .children((!narrow).then(|| {
                    table::cell(("map-field-samples", i), r.samples.clone(), Col::Flex)
                        .text_color(t.muted)
                }))
                .child(table::cell(
                    ("map-field-fill", i),
                    r.fill.clone(),
                    Col::Fixed(48.),
                ))
                .child(
                    table::cell(("map-field-to", i), to, to_w)
                        .when(quiet, |d| d.text_color(t.muted)),
                )
                .child(
                    table::cell(("map-field-note", i), note, note_w)
                        .when(bad, |d| d.text_color(t.err)),
                )
                // A second click closes it.
                .on_click(cx.listener(move |this, _, window, cx| {
                    this.mapping_select(Some(ty_.clone()), pick.clone(), None, window, cx)
                })),
        );
        if on {
            out = out.child(
                drawer(w, cx)
                    .child(issue_list(&r.issues, cx))
                    .child(field_editor(w, ty, &path, cx)),
            );
        }
    }
    out
}

fn blocks_table(w: &ProjectWindow, cx: &mut Context<ProjectWindow>) -> impl IntoElement {
    let m = &w.mapping;
    let rows = m.block_rows();
    if rows.is_empty() {
        return table::empty(
            "No layout blocks seen yet",
            "Normalise finds them. Run it and they are listed here.",
            cx,
        )
        .into_any_element();
    }
    let mut out = v_flex().child(table::header(
        &[
            ("", Col::Fixed(14.)),
            ("Kind", Col::Fixed(130.)),
            ("Module", Col::Fixed(160.)),
            ("Seen", Col::Fixed(56.)),
            ("Becomes", Col::Fixed(140.)),
            ("Fields", Col::Flex),
        ],
        cx,
    ));
    let t = tokens(cx);
    for (i, r) in rows.into_iter().enumerate() {
        let on = m.selected_block == Some(i);
        let ty = m.selected_type.clone();
        let raw = r.to.is_none();
        let to = r.to.clone().unwrap_or_else(|| "Raw block".into());
        out = out.child(
            table::clickable(table::row(("map-block", i), on, cx), cx)
                .child(mark_cell(&r.issues, cx))
                .child(table::cell(
                    ("map-block-kind", i),
                    r.kind.clone(),
                    Col::Fixed(130.),
                ))
                .child(table::cell(
                    ("map-block-mod", i),
                    r.module.clone().unwrap_or_default(),
                    Col::Fixed(160.),
                ))
                .child(table::cell(
                    ("map-block-n", i),
                    num(r.count as u64),
                    Col::Fixed(56.),
                ))
                .child(
                    table::cell(("map-block-to", i), to, Col::Fixed(140.))
                        .when(raw, |d| d.text_color(t.muted)),
                )
                .child(table::cell(
                    ("map-block-fields", i),
                    r.fields.clone(),
                    Col::Flex,
                ))
                .on_click(cx.listener(move |this, _, window, cx| {
                    this.mapping_blocks = true;
                    this.mapping_select(ty.clone(), None, (!on).then_some(i), window, cx)
                })),
        );
        if on {
            out = out.child(
                drawer(w, cx)
                    .child(issue_list(&r.issues, cx))
                    .child(block_editor(w, i, cx)),
            );
        }
    }
    out.into_any_element()
}

/// What opens under a picked row. After a jump it scrolls itself into view: only once it
/// is laid out is it known where it is.
fn drawer(w: &ProjectWindow, cx: &Context<ProjectWindow>) -> gpui::Div {
    let t = tokens(cx);
    let (scroll, reveal) = (w.areas.mapping.scroll.clone(), w.mapping_reveal.clone());
    v_flex()
        .child(
            canvas(
                move |b, window, _| {
                    if reveal.take() {
                        let mut to = scroll.offset();
                        // Its row, and a little of what is above, stay in sight.
                        to.y -= b.top() - scroll.bounds().top() - px(96.);
                        to.y = to.y.min(px(0.));
                        scroll.set_offset(to);
                        window.refresh();
                    }
                },
                |_, _, _, _| {},
            )
            .absolute()
            .size_0(),
        )
        .gap(space::S3)
        .p(space::S4)
        .bg(t.surface)
        .border_b_1()
        .border_color(t.border)
}

/// More names than this wait behind a button: thirty of them push the fields off screen.
const FEW: usize = 8;

/// The names the schema offers, each setting the value at once, or why there are none.
fn picker(
    id: &'static str,
    w: &ProjectWindow,
    p: Picker,
    input: &Entity<InputState>,
    current: &str,
    cx: &Context<ProjectWindow>,
    pick: impl Fn(&mut ProjectWindow, &str, &mut Context<ProjectWindow>) + Clone + 'static,
) -> Option<gpui::Div> {
    let body = match p {
        Picker::FreeText(why) => muted(why, cx),
        Picker::Choices(cs) if cs.len() > FEW && w.mapping_pick != Some(id) => return None,
        Picker::Choices(cs) => {
            h_flex()
                .flex_wrap()
                .gap(space::S1)
                .children(cs.into_iter().enumerate().map(|(i, c)| {
                    let (pick, input) = (pick.clone(), input.clone());
                    table::toggle((id, i), c.clone(), None, c == current, None, cx).on_click(
                        cx.listener(move |this, _, window, cx| {
                            this.mapping_pick = None;
                            input.update(cx, |s, cx| s.set_value(c.clone(), window, cx));
                            pick(this, &c, cx)
                        }),
                    )
                }))
        }
    };
    Some(div().pl(LABEL + space::S3).child(body))
}

/// Opens or closes a long picker; it sits with the buttons of the box it fills.
fn choose(
    id: &'static str,
    w: &ProjectWindow,
    p: &Picker,
    cx: &Context<ProjectWindow>,
) -> Option<Stateful<gpui::Div>> {
    let open = w.mapping_pick == Some(id);
    matches!(p, Picker::Choices(cs) if cs.len() > FEW).then(|| {
        button(
            (id, usize::MAX),
            Kind::Secondary,
            if open { "Close" } else { "Choose\u{2026}" },
            cx,
        )
        .on_click(cx.listener(move |this, _, _, cx| {
            this.mapping_pick = (!open).then_some(id);
            cx.notify();
        }))
    })
}

const LABEL: gpui::Pixels = px(110.);

/// A label, its box, and the buttons that save that box.
fn line(
    label: &'static str,
    w: &ProjectWindow,
    input: &Entity<InputState>,
    cx: &Context<ProjectWindow>,
    set: impl IntoIterator<Item = Stateful<gpui::Div>>,
) -> gpui::Div {
    let unsaved = w.mapping_inputs.unsaved(input, cx);
    h_flex()
        .gap(space::S3)
        .items_center()
        .child(
            div()
                .w(LABEL)
                .flex_none()
                .text_size(text::DENSE)
                .text_color(tokens(cx).muted)
                .child(label),
        )
        .child(
            div()
                .relative()
                .flex_1()
                .min_w_0()
                // The box has its own focus border; this only scrolls to it.
                .child(ring(gpui::transparent_black(), {
                    let input = input.clone();
                    move |window, cx| input.focus_handle(cx).is_focused(window)
                }))
                .child(Input::new(input).when(unsaved, |i| {
                    i.suffix(
                        div()
                            .text_size(text::MICRO)
                            .text_color(tokens(cx).warn)
                            .child("Not saved"),
                    )
                })),
        )
        .child(h_flex().flex_none().gap(space::S1).children(set))
}

type OnType = fn(&mut ProjectWindow, &str, &mut Context<ProjectWindow>);

fn type_editor(w: &ProjectWindow, ty: &str, cx: &mut Context<ProjectWindow>) -> impl IntoElement {
    let inp = &w.mapping_inputs;
    let idle = !w.mapping.saving();
    let row = w
        .mapping
        .type_rows()
        .into_iter()
        .find(|r| r.name == ty)
        .unwrap_or_default();
    let t = ty.to_string();
    let pick_to = {
        let t = t.clone();
        move |this: &mut ProjectWindow, c: &str, cx: &mut Context<ProjectWindow>| {
            let c = c.to_string();
            edit(this, cx, |d| d.set_type_to(&t, Some(&c)));
        }
    };
    let colls = w.mapping.collection_picker();
    let choose_coll = choose("pick-coll", w, &colls, cx);
    let coll_picker = picker(
        "pick-coll",
        w,
        colls,
        &w.mapping_inputs.type_to,
        row.to.as_deref().unwrap_or_default(),
        cx,
        pick_to,
    );
    let set =
        |label: &'static str, id: &'static str, f: OnType, cx: &mut Context<ProjectWindow>| {
            let t = t.clone();
            enabled(
                button(id, Kind::Secondary, label, cx),
                idle,
                cx.listener(move |this, _, _, cx| f(this, &t, cx)),
            )
        };
    let to = set(
        "Set",
        "type-set-to",
        |this, t, cx| {
            let v = value(&this.mapping_inputs.type_to, cx);
            edit(this, cx, |d| d.set_type_to(t, opt(&v)));
        },
        cx,
    );
    let path = set(
        "Set",
        "type-set-path",
        |this, t, cx| {
            let v = value(&this.mapping_inputs.path, cx);
            edit(this, cx, |d| d.set_path(t, opt(&v)));
        },
        cx,
    );
    let key = [
        set(
            "Set as text",
            "type-key-text",
            |this, t, cx| {
                let v = value(&this.mapping_inputs.key, cx);
                let v = if v.is_empty() { "legacyId".into() } else { v };
                this.mapping_inputs.own = Some(this.mapping_inputs.key.entity_id());
                edit(this, cx, |d| d.set_key(t, &v, KeyType::Text));
            },
            cx,
        ),
        set(
            "Set as number",
            "type-key-number",
            |this, t, cx| {
                let v = value(&this.mapping_inputs.key, cx);
                let v = if v.is_empty() { "legacyId".into() } else { v };
                this.mapping_inputs.own = Some(this.mapping_inputs.key.entity_id());
                edit(this, cx, |d| d.set_key(t, &v, KeyType::Number));
            },
            cx,
        ),
    ];
    let status = set(
        "Set",
        "type-set-status",
        |this, t, cx| {
            let v = value(&this.mapping_inputs.status, cx);
            let rules = match parse_pairs(&v) {
                Ok(r) => r,
                Err(e) => return this.mapping_note(e, cx),
            };
            let old = this.mapping.status_keys(t);
            edit(this, cx, |d| {
                for k in old.iter().filter(|k| !rules.contains_key(*k)) {
                    d.set_status(t, k, None);
                }
                for (k, v) in &rules {
                    d.set_status(t, k, Some(v));
                }
            });
        },
        cx,
    );
    let drop = set(
        "Drop this type",
        "type-drop",
        |this, t, cx| {
            let v = value(&this.mapping_inputs.type_reason, cx);
            edit(this, cx, |d| d.drop_type(t, opt(&v)));
        },
        cx,
    );
    v_flex()
        .gap(space::S2)
        .child(
            h_flex()
                .gap(space::S3)
                .items_baseline()
                .child(heading(ty.to_string()))
                .child(muted(count(row.count as u64, "document"), cx)),
        )
        .child(issue_list(&row.issues, cx))
        .child(line(
            "Collection",
            w,
            &inp.type_to,
            cx,
            choose_coll.into_iter().chain([to]),
        ))
        .children(coll_picker)
        .child(line("Path pattern", w, &inp.path, cx, [path]))
        .child(line("Key field", w, &inp.key, cx, key))
        .child(line("Status rules", w, &inp.status, cx, [status]))
        .child(line("Reason to drop", w, &inp.type_reason, cx, [drop]))
}

type OnField = fn(&mut ProjectWindow, &str, &str, &mut Context<ProjectWindow>);

fn field_editor(
    w: &ProjectWindow,
    ty: &str,
    field: &str,
    cx: &mut Context<ProjectWindow>,
) -> impl IntoElement {
    let inp = &w.mapping_inputs;
    let idle = !w.mapping.saving();
    let row = w
        .mapping
        .field_rows(ty)
        .into_iter()
        .find(|r| r.path == field)
        .unwrap_or_default();
    let (t, f) = (ty.to_string(), field.to_string());
    let pick_to = {
        let (t, f, ts) = (t.clone(), f.clone(), row.transforms.clone());
        move |this: &mut ProjectWindow, c: &str, cx: &mut Context<ProjectWindow>| {
            let e = FieldMapEdit {
                to: c.to_string(),
                transform: ts.clone(),
            };
            edit(this, cx, |d| d.set_field(&t, &f, e));
        }
    };
    let names = w.mapping.field_picker(ty, field);
    let choose_field = choose("pick-field", w, &names, cx);
    let field_picker = picker(
        "pick-field",
        w,
        names,
        &w.mapping_inputs.field_to,
        &row.to,
        cx,
        pick_to,
    );
    let set =
        |label: &'static str, id: &'static str, g: OnField, cx: &mut Context<ProjectWindow>| {
            let (t, f) = (t.clone(), f.clone());
            enabled(
                button(id, Kind::Secondary, label, cx),
                idle,
                cx.listener(move |this, _, _, cx| g(this, &t, &f, cx)),
            )
        };
    let last = row.transforms.len().saturating_sub(1);
    let steps: Vec<_> = row
        .transforms
        .iter()
        .enumerate()
        .map(|(i, tr)| {
            let mv = |label: &'static str,
                      id: &'static str,
                      on: bool,
                      op: fn(&[_], usize) -> Vec<_>,
                      cx: &mut Context<ProjectWindow>| {
                let (t, f, to, ts) = (t.clone(), f.clone(), row.to.clone(), row.transforms.clone());
                enabled(
                    button((id, i), Kind::Ghost, label, cx),
                    idle && on,
                    cx.listener(move |this, _, _, cx| {
                        let e = FieldMapEdit {
                            to: to.clone(),
                            transform: op(&ts, i),
                        };
                        edit(this, cx, |d| d.set_field(&t, &f, e));
                    }),
                )
            };
            h_flex()
                .pl(LABEL + space::S3)
                .gap(space::S1)
                .items_center()
                .text_size(text::DENSE)
                .child(
                    div()
                        .pr(space::S2)
                        .child(format!("{}. {}", i + 1, transform_label(tr))),
                )
                .child(mv(
                    "Up",
                    "tr-up",
                    i > 0,
                    |ts, i| move_transform(ts, i, true),
                    cx,
                ))
                .child(mv(
                    "Down",
                    "tr-down",
                    i < last,
                    |ts, i| move_transform(ts, i, false),
                    cx,
                ))
                .child(mv(
                    "Remove",
                    "tr-del",
                    true,
                    |ts, i| {
                        let mut v = ts.to_vec();
                        v.remove(i);
                        v
                    },
                    cx,
                ))
        })
        .collect();
    let to = [
        set(
            "Set",
            "field-set-to",
            |this, t, f, cx| {
                let to = value(&this.mapping_inputs.field_to, cx);
                let transform = this.mapping.field_transforms(t, f);
                edit(this, cx, |d| {
                    d.set_field(t, f, FieldMapEdit { to, transform })
                });
            },
            cx,
        ),
        set(
            "Unmap",
            "field-unmap",
            |this, t, f, cx| {
                edit(this, cx, |d| d.remove_field(t, f));
            },
            cx,
        ),
    ];
    let add = set(
        "Add",
        "field-add-tr",
        |this, t, f, cx| {
            let v = value(&this.mapping_inputs.transform, cx);
            let tr = match parse_transform(&v) {
                Ok(tr) => tr,
                Err(e) => return this.mapping_note(e, cx),
            };
            let to = value(&this.mapping_inputs.field_to, cx);
            let mut transform = this.mapping.field_transforms(t, f);
            transform.push(tr);
            this.mapping_inputs.own = Some(this.mapping_inputs.transform.entity_id());
            edit(this, cx, |d| {
                d.set_field(t, f, FieldMapEdit { to, transform })
            });
        },
        cx,
    );
    let drop = set(
        "Drop this field",
        "field-drop",
        |this, t, f, cx| {
            let v = value(&this.mapping_inputs.field_reason, cx);
            edit(this, cx, |d| d.drop_field(t, f, opt(&v)));
        },
        cx,
    );
    v_flex()
        .gap(space::S2)
        .child(line(
            "Goes to",
            w,
            &inp.field_to,
            cx,
            choose_field.into_iter().chain(to),
        ))
        .children(field_picker)
        .children(steps)
        .child(line("Add a change", w, &inp.transform, cx, [add]))
        .child(
            muted(
                "For example: trim, or { op = \"regex\", pattern = \"^x\", replace = \"y\" }",
                cx,
            )
            .pl(LABEL + space::S3),
        )
        .child(line("Reason to drop", w, &inp.field_reason, cx, [drop]))
}

fn block_editor(w: &ProjectWindow, i: usize, cx: &mut Context<ProjectWindow>) -> impl IntoElement {
    let Some(row) = w.mapping.block_rows().into_iter().nth(i) else {
        return div().into_any_element();
    };
    let idle = !w.mapping.saving();
    let m = row.r#match.clone();
    let pick_to = {
        let (m, fields) = (m.clone(), row.fields.clone());
        move |this: &mut ProjectWindow, c: &str, cx: &mut Context<ProjectWindow>| {
            let e = BlockEdit {
                to: c.to_string(),
                fields: parse_pairs(&fields).unwrap_or_default(),
            };
            edit(this, cx, |d| d.set_block(&m, Some(e)));
        }
    };
    let (m1, m2) = (m.clone(), m);
    // One entry holds both boxes, so one button saves both.
    let save = enabled(
        button("block-set", Kind::Secondary, "Set both", cx),
        idle,
        cx.listener(move |this, _, _, cx| {
            let to = value(&this.mapping_inputs.block_to, cx);
            let fields = match parse_pairs(&value(&this.mapping_inputs.block_fields, cx)) {
                Ok(f) => f,
                Err(e) => return this.mapping_note(e, cx),
            };
            if to.is_empty() {
                return this.mapping_note("a block map needs a destination block".into(), cx);
            }
            let m = m1.clone();
            edit(this, cx, |d| {
                d.set_block(&m, Some(BlockEdit { to, fields }))
            });
        }),
    );
    let raw = enabled(
        button("block-remove", Kind::Secondary, "Use the raw block", cx),
        idle && row.to.is_some(),
        cx.listener(move |this, _, _, cx| {
            let m = m2.clone();
            edit(this, cx, |d| d.set_block(&m, None));
        }),
    );
    v_flex()
        .gap(space::S2)
        .child(line(
            "Becomes",
            w,
            &w.mapping_inputs.block_to,
            cx,
            choose("pick-block", w, &w.mapping.block_picker(), cx)
                .into_iter()
                .chain([raw]),
        ))
        .children(picker(
            "pick-block",
            w,
            w.mapping.block_picker(),
            &w.mapping_inputs.block_to,
            row.to.as_deref().unwrap_or_default(),
            cx,
            pick_to,
        ))
        .child(line(
            "Fields",
            w,
            &w.mapping_inputs.block_fields,
            cx,
            [save],
        ))
        .child(muted("Written as prop=field, separated by commas.", cx).pl(LABEL + space::S3))
        .into_any_element()
}

fn raw_block_editor(w: &ProjectWindow, cx: &mut Context<ProjectWindow>) -> impl IntoElement {
    let save = enabled(
        button("raw-set", Kind::Secondary, "Set", cx),
        !w.mapping.saving(),
        cx.listener(|this, _, _, cx| {
            let v = value(&this.mapping_inputs.raw_block, cx);
            edit(this, cx, |d| d.set_raw_block(opt(&v)));
        }),
    );
    v_flex()
        .gap(space::S2)
        .child(heading("Raw block"))
        .child(muted(
            "Content with no block of its own goes here, as markup in the block\u{2019}s html field.",
            cx,
        ))
        .child(issue_list(&w.mapping.raw_block_issues(), cx))
        .child(line("Block", w, &w.mapping_inputs.raw_block, cx, choose("pick-raw", w, &w.mapping.block_picker(), cx).into_iter().chain([save])))
        .children(picker(
            "pick-raw",
            w,
            w.mapping.block_picker(),
            &w.mapping_inputs.raw_block,
            w.mapping.raw_block().unwrap_or_default(),
            cx,
            |this, c, cx| {
                let c = c.to_string();
                edit(this, cx, |d| d.set_raw_block(Some(&c)));
            },
        ))
}
