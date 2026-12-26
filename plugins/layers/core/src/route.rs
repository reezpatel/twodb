//! Ways for arrows between boxes that already have their place: with right angles, around other boxes, and never on top of each
//! other. For the types that ELK does not place.
use crate::scene::{P, Rect, p};
use std::{cmp::Reverse, collections::BinaryHeap};

/// How far an arrow stays away from boxes, and from the next arrow.
const AWAY: f64 = 12.0;
const TURN: f64 = 40.0;
const CROSS: f64 = 30.0;
/// So high that it only happens if there is no other way.
const ON_ANOTHER: f64 = 2000.0;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Side {
    Up,
    Right,
    Down,
    Left,
}
use Side::{Down, Left, Right, Up};
const SIDES: [Side; 4] = [Up, Right, Down, Left];
impl Side {
    fn step(self) -> P {
        match self {
            Up => p(0.0, -1.0),
            Right => p(1.0, 0.0),
            Down => p(0.0, 1.0),
            Left => p(-1.0, 0.0),
        }
    }
    fn back(self) -> Side {
        SIDES[(self as usize + 2) % 4]
    }
}
#[derive(Debug, Clone)]
pub struct Block {
    pub at: Rect,
    /// Where arrows can begin and end.
    pub ports: Vec<(P, Side)>,
}
impl Block {
    /// Arrows can use every side, first its middle.
    pub fn rect(at: Rect) -> Block {
        let mut ports = vec![];
        for i in 0..7 {
            let off = f64::from((i + 1) / 2) * AWAY * if i % 2 == 0 { -1.0 } else { 1.0 };
            let m = at.middle();
            if off.abs() <= at.h / 2.0 - 8.0 {
                ports.extend([(p(at.right(), m.y + off), Right), (p(at.x, m.y + off), Left)]);
            }
            if off.abs() <= at.w / 2.0 - 8.0 {
                ports.extend([(p(m.x + off, at.y), Up), (p(m.x + off, at.bottom()), Down)]);
            }
        }
        Block { at, ports }
    }
    /// Only the four corners.
    pub fn diamond(at: Rect) -> Block {
        let m = at.middle();
        Block { at, ports: vec![(p(at.right(), m.y), Right), (p(at.x, m.y), Left), (p(m.x, at.y), Up), (p(m.x, at.bottom()), Down)] }
    }
}

fn lines(mut all: Vec<f64>) -> Vec<f64> {
    all.sort_by(f64::total_cmp);
    all.dedup_by(|a, b| (*a - *b).abs() < 1.0);
    all
}
fn nearest(all: &[f64], v: f64) -> usize {
    let i = all.partition_point(|a| *a < v);
    if i > 0 && (i == all.len() || v - all[i - 1] < all[i] - v) { i - 1 } else { i }
}
/// How two lines that go along an axis get in each other's way.
fn trouble(a: P, b: P, (c, d): (P, P)) -> f64 {
    let flat = |a: P, b: P| (a.y - b.y).abs() < 0.5;
    let share = |a: f64, b: f64, c: f64, d: f64| a.max(b).min(c.max(d)) - a.min(b).max(c.min(d));
    match (flat(a, b), flat(c, d)) {
        (true, true) if (a.y - c.y).abs() < AWAY - 2.0 && share(a.x, b.x, c.x, d.x) > 0.5 => ON_ANOTHER,
        (false, false) if (a.x - c.x).abs() < AWAY - 2.0 && share(a.y, b.y, c.y, d.y) > 0.5 => ON_ANOTHER,
        (true, false) if share(a.x, b.x, c.x, c.x) >= 0.0 && share(c.y, d.y, a.y, a.y) >= 0.0 => CROSS,
        (false, true) if share(c.x, d.x, a.x, a.x) >= 0.0 && share(a.y, b.y, c.y, c.y) >= 0.0 => CROSS,
        _ => 0.0,
    }
}

/// The points of each arrow, from one block to another. The earlier ones get the better ways.
pub fn route(blocks: &[Block], arrows: &[(usize, usize)]) -> Vec<Vec<P>> {
    let (mut xs, mut ys) = (vec![], vec![]);
    for b in blocks {
        for (q, side) in &b.ports {
            if matches!(side, Up | Down) { xs.push(q.x) } else { ys.push(q.y) }
        }
        for k in 1..=3 {
            let far = AWAY * f64::from(k);
            xs.extend([b.at.x - far, b.at.right() + far]);
            ys.extend([b.at.y - far, b.at.bottom() + far]);
        }
    }
    let (xs, ys) = (lines(xs), lines(ys));
    let (w, h) = (xs.len(), ys.len());
    // Whether the way from a point to the right, or down, goes through a box.
    let shut = |a: P, b: P| {
        let way = Rect::around([a, b]);
        blocks.iter().any(|o| {
            let o = o.at.grow(AWAY - 4.0);
            way.x < o.right() && o.x < way.right().max(way.x + 0.1) && way.y < o.bottom() && o.y < way.bottom().max(way.y + 0.1)
        })
    };
    let mut open = vec![[false; 2]; w * h];
    for y in 0..h {
        for x in 0..w {
            let a = p(xs[x], ys[y]);
            open[y * w + x] = [x + 1 < w && !shut(a, p(xs[x + 1], a.y)), y + 1 < h && !shut(a, p(a.x, ys[y + 1]))];
        }
    }

    // What it costs to go to the right, or down, from each point, because of the arrows that are there already.
    let mut busy = vec![[0.0_f64; 2]; w * h];
    let mut taken: Vec<Vec<bool>> = blocks.iter().map(|b| vec![false; b.ports.len()]).collect();
    let mut out = vec![];
    for &(from, to) in arrows {
        // The first bend is at least `AWAY` from the box.
        let outside = |b: &Block, i: usize| {
            let (q, side) = b.ports[i];
            let s = side.step();
            p(q.x + s.x * AWAY, q.y + s.y * AWAY)
        };
        let cell = |q: P| nearest(&ys, q.y) * w + nearest(&xs, q.x);
        let mut best = vec![(f64::INFINITY, usize::MAX); w * h * 4];
        let mut heap = BinaryHeap::new();
        let mut starts = vec![usize::MAX; w * h * 4];
        // Farther from the middle costs a little, a used port more.
        let price = |b: usize, i: usize| (i / 4) as f64 * 3.0 + if taken[b][i] { ON_ANOTHER / 4.0 } else { 0.0 };
        for i in 0..blocks[from].ports.len() {
            let at = cell(outside(&blocks[from], i)) * 4 + blocks[from].ports[i].1 as usize;
            let cost = price(from, i);
            if cost < best[at].0 {
                (best[at], starts[at]) = ((cost, usize::MAX), i);
                heap.push(Reverse(((cost * 16.0) as u64, at)));
            }
        }
        let mut ends = vec![(f64::INFINITY, usize::MAX); w * h * 4];
        for i in 0..blocks[to].ports.len() {
            let at = cell(outside(&blocks[to], i)) * 4 + blocks[to].ports[i].1.back() as usize;
            let cost = price(to, i);
            if cost < ends[at].0 {
                ends[at] = (cost, i);
            }
        }
        let mut goal = (f64::INFINITY, usize::MAX);
        while let Some(Reverse((cost, now))) = heap.pop() {
            let far = best[now].0;
            if cost > (far * 16.0) as u64 {
                continue;
            }
            if far >= goal.0 {
                break;
            }
            let (place, side) = (now / 4, now % 4);
            for turn in [0, 1, 3] {
                let next = (side + turn) % 4;
                let turned = place * 4 + next;
                let price = far + if turn == 0 { 0.0 } else { TURN };
                if far + if turn == 0 { ends[turned].0 } else { TURN + ends[turned].0 } < goal.0 {
                    goal = (price + ends[turned].0, turned);
                    if turn != 0 && price < best[turned].0 {
                        best[turned] = (price, now);
                    }
                }
                let (x, y) = (place % w, place / w);
                let there = match SIDES[next] {
                    Up if y > 0 && open[place - w][1] => place - w,
                    Right if open[place][0] => place + 1,
                    Down if open[place][1] => place + w,
                    Left if x > 0 && open[place - 1][0] => place - 1,
                    _ => continue,
                };
                let (a, b) = (p(xs[x], ys[y]), p(xs[there % w], ys[there / w]));
                let price = price + (a.x - b.x).abs() + (a.y - b.y).abs() + match SIDES[next] {
                    Up => busy[there][1],
                    Left => busy[there][0],
                    Right => busy[place][0],
                    Down => busy[place][1],
                };
                let there = there * 4 + next;
                if price < best[there].0 {
                    best[there] = (price, now);
                    heap.push(Reverse(((price * 16.0) as u64, there)));
                }
            }
        }
        let mut points = vec![];
        if goal.1 == usize::MAX {
            // Closed in on all sides. Straight through is at least visible, and becomes a finding.
            let (a, b) = (blocks[from].at.middle(), blocks[to].at.middle());
            points.extend([a, p(b.x, a.y), b]);
        } else {
            let end = blocks[to].ports[ends[goal.1].1];
            taken[to][ends[goal.1].1] = true;
            points.push(end.0);
            let mut now = goal.1;
            loop {
                points.push(p(xs[now / 4 % w], ys[now / 4 / w]));
                if best[now].1 == usize::MAX {
                    break;
                }
                now = best[now].1;
            }
            taken[from][starts[now]] = true;
            points.push(blocks[from].ports[starts[now]].0);
            points.reverse();
            // The lines of the search can be up to one point beside the port.
            let last = points.len() - 1;
            for (i, j) in [(0, 1), (last, last - 1)] {
                let q = points[i];
                if (points[j].x - q.x).abs() < 1.0 { points[j].x = q.x } else if (points[j].y - q.y).abs() < 1.0 { points[j].y = q.y }
            }
        }
        let points = crate::place::straight(points);
        for s in points.windows(2) {
            for (i, cost) in busy.iter_mut().enumerate() {
                let (x, y) = (i % w, i / w);
                let a = p(xs[x], ys[y]);
                if x + 1 < w {
                    cost[0] += trouble(a, p(xs[x + 1], a.y), (s[0], s[1]));
                }
                if y + 1 < h {
                    cost[1] += trouble(a, p(a.x, ys[y + 1]), (s[0], s[1]));
                }
            }
        }
        out.push(points);
    }
    out
}

/// A free place for the label of each arrow, beside its line. None if there is no label.
pub fn labels(blocks: &[Rect], wires: &[Vec<P>], sizes: &[Option<(f64, f64)>]) -> Vec<Option<Rect>> {
    let mut done: Vec<Rect> = vec![];
    let lines: Vec<Rect> = wires.iter().flat_map(|w| w.windows(2).map(|s| Rect::around([s[0], s[1]]).grow(2.0))).collect();
    wires.iter().zip(sizes).map(|(wire, size)| {
        let (w, h) = (*size)?;
        let mut best: Option<(f64, Rect)> = None;
        for s in wire.windows(2) {
            let (a, b) = (s[0], s[1]);
            let flat = (a.y - b.y).abs() < 0.5;
            let long = (a.x - b.x).abs() + (a.y - b.y).abs();
            for (k, t) in [0.5, 0.35, 0.65, 0.2, 0.8].into_iter().enumerate() {
                let m = p(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t);
                let two = if flat { [p(m.x - w / 2.0, m.y - h - 6.0), p(m.x - w / 2.0, m.y + 6.0)] } else { [p(m.x + 6.0, m.y - h / 2.0), p(m.x - w - 6.0, m.y - h / 2.0)] };
                for (side, at) in two.into_iter().enumerate() {
                    let at = Rect::new(at.x, at.y, w, h);
                    let hits = |all: &[Rect], cost: f64| all.iter().filter(|o| at.grow(1.0).meets(o)).count() as f64 * cost;
                    let short = if flat { (w + 8.0 - long).max(0.0) } else { (h - long).max(0.0) };
                    let cost = hits(blocks, 1000.0) + hits(&done, 1000.0) + hits(&lines, 400.0) + short + k as f64 * 2.0 + side as f64 - long / 50.0;
                    if best.is_none_or(|b| cost < b.0) {
                        best = Some((cost, at));
                    }
                }
            }
        }
        let at = best?.1;
        done.push(at);
        Some(at)
    }).collect()
}
