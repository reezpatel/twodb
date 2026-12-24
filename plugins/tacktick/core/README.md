# tacktick-core

The rules and answers of Tacktick, for the server and for the apps for Mac and Android, so that both say the same. It has neither the kernel nor a database: whoever uses it brings the rows, with the traits in `store`.

| Module | Does |
|---|---|
| `quick` | Reads a line such as `pay rent tomorrow 5pm !high #home every month` |
| `repeat` | When the next ticket is due after one was closed |
| `habit` | Whether a habit is due today, and its streak |
| `order` | Places that sort between their neighbours, so dragging changes one row |
| `store` | What it needs: `Rows` to read, `Changes` to change, and `Table` with the check of each table |
| `checks` | What a user may change, by a method or in an app that was offline |
| `find` | Tickets, boards, statuses, labels and people by name, and errors that list what would have been right |
| `lists`, `info` | Lists with filters and pages, smart lists, search |
| `boards`, `tickets`, `habits`, `notices` | The other methods. Each is a function with the request |
| `place` | The order in lists |
| `reminders` | What a phone tells its user next |
| `due_days`, `mentions`, `day`, `is_time` | Smart lists, `@` in texts, what a day and a time look like |

```rust
use tacktick_core::{day, quick, repeat::{next, Rule}, order::between};

let thursday = day("2026-12-24").unwrap();
let line = quick::read("Pay rent tomorrow 5pm !high #home every month", thursday, &[]);
assert_eq!((&*line.title, line.due_time.as_deref()), ("Pay rent", Some("17:00")));

let rule = Rule::parse(&line.repeats.unwrap()).unwrap();
let (due, rule) = next(&rule, line.due_on, thursday, true).unwrap();
assert_eq!((due.to_string(), rule.to_string()), ("2027-01-25".into(), "FREQ=MONTHLY;BYMONTHDAY=25".into()));

let first = between(None, None).unwrap();
let second = between(Some(&first), None).unwrap();
assert!(first < between(Some(&first), Some(&second)).unwrap());
```

`Rows::ON_DEVICE` says that something may still wait for the server. Then a ticket counts as closed because of its status, not because of `closed_at`, and a label or type that was deleted is hidden.

Days are `YYYY-MM-DD` and never moments, so no time zone changes them. The caller knows which day it is where the user is.

## Quick-add

| Write | Means |
|---|---|
| `today`, `tomorrow`, `fri`, `next mon`, `next week`, `16 jun`, `jun 16 2027`, `in 3 days`, `2026-12-31` | Due day. `on`, `by` and `due` before it are left out |
| `5pm`, `5:30 pm`, `17:30`, `at 5pm` | Time; without a day it is today |
| `!`, `!!`, `!!!`, `!!!!`, or `!low` to `!urgent` | Priority |
| `#home`, `@asha`, `/work` | Label, assignee, board |
| `every day`, `every 2 weeks`, `every other month`, `every mon, wed`, `every weekday`, `monthly` | Repeats |

- `fri` is the coming one, or today. `next fri` is the one in the next week.
- `sat`, `sun`, `wed`, `daily`, `weekly`, `monthly` and `yearly` only count if nothing but chips comes after them, so "the cat sat on it" and "daily report" stay text.
- If a kind is there twice, the last one counts and the others stay text.
- The same lines test this and the TypeScript of the web app: `tests/quick.json`.
