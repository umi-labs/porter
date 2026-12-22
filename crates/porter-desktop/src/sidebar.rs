//! The project window's left sidebar: the state of things, what the old site holds, and
//! the new site, with a gap between the groups.

use gpui::prelude::*;
use gpui::{Context, FontWeight, IntoElement, ParentElement, Styled, div, px};
use gpui_component::{h_flex, v_flex};
use porter_model::Severity;

use crate::project_window::ProjectWindow;
use crate::theme::{ROW_SIDEBAR, radius, space, text, tokens};
use crate::ui::focus::tabbable;
use crate::ui::icons::icon;
use crate::ui::table;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Section {
    #[default]
    Overview,
    Content,
    Media,
    Urls,
    Issues,
    Mapping,
    Destination,
    Runs,
}

/// What the main pane shows for a section.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum View {
    Overview,
    Content,
    Media,
    Urls,
    Mapping,
    Issues,
    Destination,
    Runs,
}

impl Section {
    pub const ALL: [Section; 8] = [
        Section::Overview,
        Section::Issues,
        Section::Mapping,
        Section::Content,
        Section::Media,
        Section::Urls,
        Section::Destination,
        Section::Runs,
    ];

    fn icon(self) -> &'static str {
        match self {
            Section::Overview => "layout-dashboard",
            Section::Content => "file-text",
            Section::Media => "image",
            Section::Urls => "link",
            Section::Issues => "triangle-alert",
            Section::Mapping => "arrow-left-right",
            Section::Destination => "database",
            Section::Runs => "history",
        }
    }

    /// The first of a group: a gap goes above it.
    fn starts_group(self) -> bool {
        matches!(self, Section::Content | Section::Destination)
    }

    pub fn label(self) -> &'static str {
        match self {
            Section::Overview => "Overview",
            Section::Content => "Content",
            Section::Media => "Media",
            Section::Urls => "URLs",
            Section::Issues => "Issues",
            Section::Mapping => "Mapping",
            Section::Destination => "Destination",
            Section::Runs => "Runs",
        }
    }

    pub fn view(self) -> View {
        match self {
            Section::Overview => View::Overview,
            Section::Content => View::Content,
            Section::Media => View::Media,
            Section::Urls => View::Urls,
            Section::Mapping => View::Mapping,
            Section::Issues => View::Issues,
            Section::Destination => View::Destination,
            Section::Runs => View::Runs,
        }
    }
}

/// The count beside a section's name: its worst level, and how many of that level there
/// are. Nothing when it has none.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Badge {
    pub count: u64,
    pub level: Severity,
}

/// Open errors, or open warnings when there are no errors. Mapping counts the problems on
/// its rows (None until the mapping has been read).
pub fn badge(
    s: Section,
    issues: Option<(u64, u64)>,
    mapping: Option<(usize, usize)>,
) -> Option<Badge> {
    let (errors, warnings) = match s {
        Section::Issues => issues?,
        Section::Mapping => mapping.map(|(e, w)| (e as u64, w as u64))?,
        _ => return None,
    };
    match (errors, warnings) {
        (0, 0) => None,
        (0, count) => Some(Badge {
            count,
            level: Severity::Warning,
        }),
        (count, _) => Some(Badge {
            count,
            level: Severity::Error,
        }),
    }
}

pub fn render(w: &ProjectWindow, cx: &mut Context<ProjectWindow>) -> impl IntoElement {
    let t = tokens(cx);
    let issues = w
        .pipeline
        .overview
        .as_ref()
        .map(|o| (o.open_errors, o.open_warnings));
    let mapping = w.mapping_counts;
    v_flex()
        .w(px(200.))
        .flex_none()
        .flex_none()
        .h_full()
        .p(space::S2)
        .gap(px(2.))
        .bg(t.surface)
        .border_r_1()
        .border_color(t.border)
        .children(Section::ALL.into_iter().enumerate().map(|(i, s)| {
            let on = s == w.section;
            let b = badge(s, issues, mapping);
            h_flex()
                .id(("nav", i))
                .h(ROW_SIDEBAR)
                .flex_none()
                .when(s.starts_group(), |d| d.mt(space::S4))
                .items_center()
                .gap(px(10.))
                .px(px(10.))
                .rounded(radius::SM)
                .text_size(text::BODY)
                .text_color(if on { t.text } else { t.muted })
                .cursor_pointer()
                .when(on, |d| d.bg(t.border).font_weight(FontWeight::MEDIUM))
                .when(!on, |d| d.hover(|d| d.bg(t.hover).text_color(t.text)))
                .child(icon(s.icon(), 15., if on { t.accent } else { t.faint }))
                .child(div().flex_1().min_w_0().truncate().child(s.label()))
                .children(
                    b.map(|b| table::level_count(b.level, b.count, cx).text_size(text::MICRO)),
                )
                .map(|d| tabbable(d, cx))
                .on_click(cx.listener(move |this, _, _, cx| this.select(s, cx)))
        }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sidebar_selection_switches_view() {
        let mut sel = Section::default();
        assert_eq!(sel.view(), View::Overview);
        sel = Section::Runs;
        assert_eq!(sel.view(), View::Runs);
        sel = Section::Mapping;
        assert_eq!(sel.view(), View::Mapping);
        assert_eq!(Section::Issues.view(), View::Issues);
        assert_eq!(Section::Destination.view(), View::Destination);
        assert_eq!(Section::Content.view(), View::Content);
        assert_eq!(Section::Media.view(), View::Media);
        assert_eq!(Section::Urls.view(), View::Urls);
    }

    #[test]
    fn badges_count_what_needs_attention_and_nothing_else() {
        let b = |s, i, m| badge(s, i, m);
        assert_eq!(
            b(Section::Issues, Some((2, 3)), None),
            Some(Badge {
                count: 2,
                level: Severity::Error
            })
        );
        assert_eq!(
            b(Section::Issues, Some((0, 3)), None),
            Some(Badge {
                count: 3,
                level: Severity::Warning
            })
        );
        assert_eq!(b(Section::Issues, Some((0, 0)), None), None);
        assert_eq!(b(Section::Issues, None, None), None, "not read yet");
        assert_eq!(
            b(Section::Mapping, None, Some((4, 1))),
            Some(Badge {
                count: 4,
                level: Severity::Error
            })
        );
        assert_eq!(b(Section::Mapping, None, None), None);
        for s in [
            Section::Overview,
            Section::Content,
            Section::Urls,
            Section::Runs,
        ] {
            assert_eq!(b(s, Some((9, 9)), Some((9, 9))), None);
        }
    }
}
