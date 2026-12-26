//! Where diagrams are on a board. It has no edges, and may go on to the left and up.
use crate::{
    scene::{Rect, escape, n},
    theme::{Role, Theme},
};

/// Between two diagrams. The title of the lower one is in it.
pub const GAP: f64 = 96.0;

fn meets(a: &Rect, b: &Rect) -> bool {
    // A little less, so two that are exactly `GAP` apart do not count.
    a.grow(GAP - 0.5).meets(b)
}

/// A place for a new diagram of this size, without moving any other. The board stays about as wide as a screen.
pub fn free_place(others: &[Rect], w: f64, h: f64) -> Rect {
    let candidates = others.iter().flat_map(|o| [(o.right() + GAP, o.y), (o.x, o.bottom() + GAP)]).map(|(x, y)| Rect::new(x, y, w, h));
    let look = |r: &Rect| {
        let all = others.iter().fold(*r, |a, o| a.join(o));
        (all.w.max(all.h * 1.6), r.y, r.x)
    };
    candidates
        .filter(|r| !others.iter().any(|o| meets(r, o)))
        .min_by(|a, b| {
            let (a, b) = (look(a), look(b));
            a.0.total_cmp(&b.0).then(a.1.total_cmp(&b.1)).then(a.2.total_cmp(&b.2))
        })
        .unwrap_or(Rect::new(0.0, 0.0, w, h))
}
/// To the right of this one. Others may be there, see [`make_room`].
pub fn beside(o: &Rect, w: f64, h: f64) -> Rect {
    Rect::new(o.right() + GAP, o.y, w, h)
}

/// Moves others to the right or down until nothing is on `at`, which stays, or on one that was moved. The new places, by the
/// position in `others`. Those that were on each other before, because a person wanted that, stay.
pub fn make_room(at: Rect, others: &[Rect]) -> Vec<(usize, Rect)> {
    let mut now = others.to_vec();
    let mut moved = vec![false; now.len()];
    let mut work = vec![at];
    while let Some(fixed) = work.pop() {
        for i in 0..now.len() {
            // One that was moved already goes on only to the right and down, so this ends.
            if !meets(&fixed, &now[i]) || now[i] == fixed {
                continue;
            }
            let (right, down) = (fixed.right() + GAP - now[i].x, fixed.bottom() + GAP - now[i].y);
            now[i] = if right <= down { now[i].moved(right, 0.0) } else { now[i].moved(0.0, down) };
            moved[i] = true;
            work.push(now[i]);
        }
    }
    now.into_iter().enumerate().filter(|(i, _)| moved[*i]).collect()
}

/// A diagram as part of a picture of the board.
pub struct Placed<'a> {
    pub at: Rect,
    pub title: &'a str,
    /// With real colors, as from [`Drawing::svg`](crate::Drawing::svg).
    pub svg: &'a str,
}
/// One picture of all.
pub fn board_svg(name: &str, all: &[Placed], theme: &Theme) -> String {
    let view = all.iter().map(|d| Rect::new(d.at.x, d.at.y - 40.0, d.at.w, d.at.h + 40.0)).reduce(|a, b| a.join(&b)).unwrap_or(Rect::new(0.0, 0.0, 400.0, 200.0)).grow(40.0);
    let mut o = format!(
        "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"{} {} {} {}\" width=\"{2}\" height=\"{3}\"><title>{}</title><rect x=\"{0}\" y=\"{1}\" width=\"{2}\" height=\"{3}\" fill=\"{}\"/>",
        n(view.x), n(view.y), n(view.w), n(view.h), escape(name), theme.color(Role::Paper)
    );
    for d in all {
        o += &format!("<text x=\"{}\" y=\"{}\" font-family=\"Geist\" font-weight=\"600\" font-size=\"20\" fill=\"{}\">{}</text>", n(d.at.x), n(d.at.y - 14.0), theme.color(Role::Ink), escape(d.title));
        o += &d.svg.replacen("<svg ", &format!("<svg x=\"{}\" y=\"{}\" ", n(d.at.x), n(d.at.y)), 1);
    }
    o + "</svg>"
}

#[cfg(test)]
mod tests {
    use super::*;

    fn r(x: f64, y: f64, w: f64, h: f64) -> Rect {
        Rect::new(x, y, w, h)
    }
    #[test]
    fn a_new_one_covers_nothing() {
        let mut all: Vec<Rect> = vec![];
        for i in 0..60 {
            let (w, h) = (300.0 + f64::from(i * 37 % 500), 200.0 + f64::from(i * 53 % 400));
            let at = free_place(&all, w, h);
            assert!(all.iter().all(|o| !meets(&at, o)), "{i}");
            all.push(at);
        }
        let board = all.iter().fold(all[0], |a, b| a.join(b));
        assert!((0.8..3.0).contains(&(board.w / board.h)), "{board:?}");
        assert_eq!((all[0].x, all[0].y), (0.0, 0.0));
    }
    #[test]
    fn neighbours_make_room_and_others_stay() {
        let others = [r(500.0, 0.0, 300.0, 200.0), r(900.0, 0.0, 300.0, 200.0), r(0.0, 2000.0, 300.0, 200.0)];
        let new = make_room(r(0.0, 0.0, 600.0, 400.0), &others);
        assert_eq!(new.iter().map(|m| m.0).collect::<Vec<_>>(), [0, 1]);
        let mut now = others;
        new.iter().for_each(|(i, at)| now[*i] = *at);
        assert!(!meets(&now[0], &now[1]) && now.iter().all(|o| !meets(&r(0.0, 0.0, 600.0, 400.0), o)), "{now:?}");
        // A hundred on one spot, which is the worst.
        let many = vec![r(10.0, 10.0, 300.0, 200.0); 100];
        let new = make_room(r(0.0, 0.0, 600.0, 400.0), &many);
        assert_eq!(new.len(), 100);
        assert!(new.iter().all(|(_, a)| !meets(&r(0.0, 0.0, 600.0, 400.0), a)));
    }
}

