//! Colors have a role, never a value. A theme gives each role its color.

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Role {
    Paper,
    /// Opaque boxes on the paper.
    Raised,
    Ink,
    Muted,
    Soft,
    /// For one or two things that matter most.
    Accent,
    /// Calls to other systems.
    Link,
    /// The dark side of solid things.
    Shade,
}
pub const ROLES: [(Role, &str); 8] = [
    (Role::Paper, "paper"),
    (Role::Raised, "raised"),
    (Role::Ink, "ink"),
    (Role::Muted, "muted"),
    (Role::Soft, "soft"),
    (Role::Accent, "accent"),
    (Role::Link, "link"),
    (Role::Shade, "shade"),
];

impl Role {
    pub fn name(self) -> &'static str {
        ROLES[self as usize].1
    }
    pub const fn full(self) -> Color {
        Color(self, 1.0)
    }
    pub const fn at(self, opacity: f64) -> Color {
        Color(self, opacity)
    }
}
/// A role and how much of it covers what is below.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Color(pub Role, pub f64);

#[derive(Debug)]
pub struct Theme {
    pub id: &'static str,
    pub name: &'static str,
    /// In the order of [`ROLES`].
    colors: [&'static str; 8],
}
impl Theme {
    pub fn color(&self, role: Role) -> &'static str {
        self.colors[role as usize]
    }
    pub fn find(id: &str) -> Option<&'static Theme> {
        THEMES.iter().find(|t| t.id == id)
    }
}
/// The colors are those of diagram-design (MIT).
pub static THEMES: [Theme; 5] = [
    Theme { id: "light", name: "Light", colors: ["#f5f5f5", "#ffffff", "#2d3142", "#4f5d75", "#5a6580", "#bf4520", "#2e5aa8", "#2d3142"] },
    Theme { id: "dark", name: "Dark", colors: ["#2d3142", "#393e53", "#f5f5f5", "#bfc0c0", "#949eb2", "#f08a59", "#739fdf", "#0b0d14"] },
    Theme { id: "blueprint", name: "Blueprint", colors: ["#f4f7fb", "#ffffff", "#1a2744", "#3d4f72", "#4a6285", "#1b4f9c", "#1b4f9c", "#1a2744"] },
    Theme { id: "mono-print", name: "Mono print", colors: ["#f7f7f4", "#ffffff", "#2b2b2b", "#4a4a4a", "#5c5c5c", "#111111", "#111111", "#2b2b2b"] },
    Theme { id: "graphite", name: "Graphite", colors: ["#f3f1ec", "#fbfaf7", "#1c1b19", "#4f4b44", "#6b665c", "#a2572c", "#8a4a24", "#1c1b19"] },
];
