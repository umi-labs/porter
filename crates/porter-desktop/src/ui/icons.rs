//! The icons, from Lucide (ISC, `assets/icons/LICENSE.txt`), built into the binary. The
//! paths are the ones gpui-component asks for, so its tick and close marks draw too. The
//! `mark-*` ones are the same strokes made heavier, to hold at the size of a state mark.

use std::borrow::Cow;

use gpui::{AssetSource, Hsla, IntoElement, Result, SharedString, Styled, px, svg};

macro_rules! icons {
    ($($name:literal),* $(,)?) => {
        const ICONS: &[(&str, &[u8])] = &[$((
            concat!("icons/", $name, ".svg"),
            include_bytes!(concat!("../../assets/icons/", $name, ".svg")),
        )),*];
    };
}

icons!(
    "arrow-left-right",
    "check",
    "chevron-down",
    "chevron-right",
    "circle-x",
    "database",
    "file-text",
    "history",
    "image",
    "layout-dashboard",
    "link",
    "lock",
    "mark-bang",
    "mark-check",
    "mark-info",
    "mark-minus",
    "mark-pause",
    "mark-x",
    "refresh-cw",
    "search",
    "triangle-alert",
    "x",
);

pub struct Assets;

impl AssetSource for Assets {
    fn load(&self, path: &str) -> Result<Option<Cow<'static, [u8]>>> {
        Ok(ICONS
            .iter()
            .find(|(p, _)| *p == path)
            .map(|(_, b)| Cow::Borrowed(*b)))
    }

    fn list(&self, path: &str) -> Result<Vec<SharedString>> {
        Ok(ICONS
            .iter()
            .filter(|(p, _)| p.starts_with(path))
            .map(|(p, _)| (*p).into())
            .collect())
    }
}

/// `name` is the file name without its ending.
pub fn icon(name: &'static str, size: f32, color: Hsla) -> impl IntoElement {
    debug_assert!(
        ICONS.iter().any(|(p, _)| p[6..p.len() - 4] == *name),
        "no icon {name}"
    );
    svg()
        .path(format!("icons/{name}.svg"))
        .size(px(size))
        .flex_none()
        .text_color(color)
}
