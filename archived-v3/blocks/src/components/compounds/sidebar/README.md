# Sidebar

The single left-navigation compound for every plugin. `IconRail` is the separate
primary app rail; right-side inspectors use `SidePanel`, not `Sidebar`.

The header is always one plain-text line with optional atom-button actions.
Plugins provide navigation data and callbacks, not alternate sidebar chrome.
Domain visuals (session status badges, conversation avatars, storage metadata)
are content inside `SidebarItem` slots.

Use `sections`/`items` for data-driven navigation or compose `SidebarSection`
and `SidebarRow` for lazy trees and drag-and-drop. `SidePanel` owns resizing,
collapse, responsive overlays and keyboard behavior.
