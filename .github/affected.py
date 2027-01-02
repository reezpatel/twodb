#!/usr/bin/env python3
"""What a change affects: which tests have to run, and which programs have to be built again.

    affected.py <commit> [<commit it is compared with>]     without the second one: everything
    affected.py --explain <commit> <base>                   the same, to read

It follows the dependencies in Cargo.toml and package.json, so a new crate or website needs no change here. An app is built again only if
a file has changed that its website imports, or one of its crates. If it does not know a file, it takes everything. What only it can know is at the top."""
import json, os, re, subprocess, sys, tomllib
from functools import cache

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SERVER = "twodb-server"
WORKER = ["twodb-worker", "twodb-holder", "decode-acp"]
# Nothing of these is tested or published here. The apps that are published are in APPS.
IGNORED = ("archived-v3/", "apps/", "crates/twodb-app/", ".gitignore", ".gitattributes", "rustfmt.toml")
APPS = {
    "decode": ("apps/decode/", ["decode-client", "twodb-client", "twodb-contract"]),
    "fincal": ("apps/fincal/", ["fincal-client", "twodb-client", "twodb-contract"]),
    "twodrive": ("apps/twodrive/", ["twodrive-api", "twodb-client", "twodb-contract"]),
    "unpack": ("apps/unpack/", ["unpack-client"]),
    "keeper": ("apps/keeper/", ["keeper-client", "twodb-client", "twodb-contract"]),
    "engage": ("apps/engage-android/", ["engage-client", "twodb-client", "twodb-contract", "twodb-mobile"]),
    "cord": ("apps/cord-android/", ["cord-client", "twodb-client", "twodb-contract", "twodb-mobile"]),
    "hub": ("apps/hub-android/", ["twodb-client", "twodb-contract", "twodb-mobile"]),
    "membrain": ("apps/membrain/", ["membrain-api", "twodb-client", "twodb-contract"]),
}
NATIVE_ANDROID = {a for a, (folder, _) in APPS.items() if os.path.exists(f"{ROOT}/{folder}settings.gradle.kts")}
# Tests that look at files of others: the start of the file, and the package.
LOOKS_AT = [(".env.sample", SERVER)]
USES_WEB = {"twodb-agent": "@twodb/agent-chat"}  # Its test runs the code of this package.


def run(*a):
    return subprocess.run(a, cwd=ROOT, check=True, capture_output=True, text=True).stdout


def read(commit, path):
    return run("git", "show", f"{commit}:{path}")


class Everything(Exception):
    """The file cannot be assigned."""


# ---- What there is

META = [p for p in json.loads(run("cargo", "metadata", "--no-deps", "--format-version", "1", "--locked", "--offline"))["packages"]]
FOLDER = {p["name"]: os.path.relpath(os.path.dirname(p["manifest_path"]), ROOT) + "/" for p in META}
NORMAL = {p["name"]: {d["name"] for d in p["dependencies"] if d.get("path") and d.get("source") is None and d["kind"] != "dev" and d["name"] in FOLDER} for p in META}
DEV = {p["name"]: {d["name"] for d in p["dependencies"] if d.get("path") and d.get("source") is None and d["kind"] == "dev" and d["name"] in FOLDER} for p in META}
# twodb-app and the Tauri apps have their own workspaces: their tests and GUI system libraries do
# not belong to a server test selection. Root crates may still borrow their headless APIs in tests.
EXCLUDED_DEV = {"twodb-app"}
DEV = {n: deps - EXCLUDED_DEV for n, deps in DEV.items()}
PLUGINS = {n for n, f in FOLDER.items() if re.fullmatch(r"plugins/[^/]+/server/", f)}

WEB = {}
for f in ["blocks", *("webapp/" + d for d in sorted(os.listdir(ROOT + "/webapp"))), *("apps/" + d for d in APPS if os.path.exists(f"{ROOT}/apps/{d}/package.json"))]:
    if os.path.exists(f"{ROOT}/{f}/package.json"):
        p = json.load(open(f"{ROOT}/{f}/package.json"))
        WEB[p["name"]] = (f + "/", {k for d in ("dependencies", "devDependencies") for k, v in p.get(d, {}).items() if v.startswith("workspace:")})
NAME_OF = {f: n for n, (f, _) in WEB.items()}


@cache
def crates(name, plugins=True):
    """A crate with all that it is built from. The server has all plugins, but a test of another crate uses only its own ones."""
    all = {name}
    for d in NORMAL[name]:
        if plugins or name != SERVER or d not in PLUGINS:
            all |= crates(d, plugins)
    return frozenset(all)


@cache
def tested(name):
    return frozenset(crates(name).union(*(crates(d, plugins=False) for d in DEV[name])))


@cache
def website(name):
    return frozenset({name}.union(*(website(d) for d in WEB[name][1])))


def server_tests():
    """Each test program of the server, with its files and the app that it is about."""
    folder = f"{ROOT}/{FOLDER[SERVER]}tests/"
    names = {f[:-3] for f in os.listdir(folder) if f.endswith(".rs")}
    apps = {p.split("/")[1]: n for n, p in FOLDER.items() if n in PLUGINS}
    all = {}
    for n in sorted(names):
        files, left = set(), [n + ".rs"]
        while left:
            f = left.pop()
            if f in files or not os.path.exists(folder + f):
                continue
            files.add(f)
            text = open(folder + f).read()
            left += re.findall(r"[\w-]+\.mjs", text)
            for m in re.findall(r"^mod (\w+);", text, re.M) if f.endswith(".rs") and "/" not in f else []:
                left += [f"{m}/{x}" for x in os.listdir(folder + m)] if os.path.isdir(folder + m) else []
        app = next((a for a in apps if n == a or n.startswith(a + "_")), None)
        all[n] = ({FOLDER[SERVER] + "tests/" + f for f in files}, app, apps.get(app))
    return all




@cache
def borrowed():
    """Folders with tests that another crate has too, by `#[path = ..]`."""
    all = {}
    # Exits with 1 if there is none.
    found = subprocess.run(["git", "grep", "-onE", "--full-name", r'#\[path = "[^"]+"', "--", "*.rs"], cwd=ROOT, capture_output=True, text=True)
    for line in found.stdout.splitlines():
        f, _, text = line.split(":", 2)
        n = max((n for n, folder in FOLDER.items() if f.startswith(folder)), key=lambda n: len(FOLDER[n]), default=None)
        p = os.path.normpath(os.path.join(os.path.dirname(f), text.split('"')[1]))
        if n and not p.startswith(FOLDER[n]):
            all.setdefault(os.path.dirname(p) + "/", set()).add(n)
    return all


# ---- What has changed


def lock_change(old, new):
    """The crates of ours that are built from other versions than before."""

    def sums(text):
        all = {}
        for p in tomllib.loads(text)["package"]:
            all.setdefault(p["name"], []).append(p)
        find = lambda d: next(p for p in all[d.split()[0]] if len(d.split()) == 1 or p["version"] == d.split()[1])

        def reach(p):
            seen, left = {}, [p]
            while left:
                q = left.pop()
                key = (q["name"], q["version"], q.get("source"))
                if key not in seen:
                    seen[key] = q.get("checksum")
                    # Not through others of ours: what is built from those is known already.
                    left += [d for d in map(find, q.get("dependencies", [])) if d.get("source")]
            return {k: v for k, v in seen.items() if k[2]}

        return {n: reach(all[n][0]) for n in FOLDER if n in all}

    a, b = sums(old), sums(new)
    return {n for n in b if a.get(n) != b[n]}


def manifest_change(old, new):
    a, b = tomllib.loads(old), tomllib.loads(new)
    x, y = (t["workspace"].pop("dependencies") for t in (a, b))
    if a != b:
        raise Everything("Cargo.toml")
    names = {n for n in x.keys() | y.keys() if x.get(n) != y.get(n)}
    uses = lambda n, d: re.search(rf"^{re.escape(d)}(\.workspace)?\s*=", open(f"{ROOT}/{FOLDER[n]}Cargo.toml").read(), re.M)
    return {n for n in FOLDER for d in names if uses(n, d)}


def pnpm_change(old, new):
    """Without a parser for YAML: the packages whose own part differs. If something was taken away or updated below, all of them."""

    def parts(text):
        head, _, rest = text.partition("\nimporters:\n")
        own, sep, below = rest.partition("\npackages:\n")
        if not sep:
            raise Everything("pnpm-lock.yaml")
        found = re.split(r"^  (\S+):$", own, flags=re.M)
        return head, dict(zip(found[1::2], found[2::2])), set(re.split(r"\n\n", below))

    def versions(part):
        found = re.split(r"^      (\S+):$", part or "", flags=re.M)
        return {n.strip("'"): v for n, v in zip(found[1::2], found[2::2])}

    (h1, a, x), (h2, b, y) = parts(old), parts(new)
    if h1 != h2 or a.get(".") != b.get(".") or x - y - {""}:
        return {n: None for n in WEB}
    out = {}
    for f in b:
        if a.get(f) != b[f] and f + "/" in NAME_OF:
            u, v = versions(a.get(f)), versions(b[f])
            out[NAME_OF[f + "/"]] = {n for n in u.keys() | v.keys() if u.get(n) != v.get(n)}
    return out


JOBS = {"image": {"image", "worker image"}, "worker": {"worker image"}, "worker-mac": {"worker image"}}
JOBS |= {"android": {"decode"}, "mac": {"decode"}, **{a + "-android": {a} for a in APPS}}
JOBS["keeper-extension"] = {"keeper-extension"}


def workflow_change(old, new):
    """What is built by jobs that differ."""

    def jobs(text):
        head, _, rest = text.partition("\njobs:\n")
        found = re.split(r"^  ([\w-]+):$", re.sub(r"^\s*#.*\n", "", rest, flags=re.M), flags=re.M)
        return re.search(r"^env:\n((?:  .*\n)*)", re.sub(r"^\s*#.*\n", "", head, flags=re.M), re.M)[1], dict(zip(found[1::2], found[2::2]))

    (e1, a), (e2, b) = jobs(old), jobs(new)
    if e1 != e2:
        return set().union(*JOBS.values())
    return set().union(*(JOBS.get(n, set()) for n in b if a.get(n) != b[n]))


class Change:
    def __init__(self, commit, base):
        self.files = run("git", "diff", "--name-only", "--no-renames", base, commit).split()
        self.crates, self.own, self.web, self.apps, self.others = set(), set(), set(), set(), set()
        self.locked = {}
        self.test_all = False
        for f in self.files:
            for start, n in LOOKS_AT:
                if f.startswith(start):
                    self.own.add(n)
            self.file(f, commit, base)

    def file(self, f, commit, base):
        for a, (folder, _) in APPS.items():
            if f.startswith(folder) and not f.endswith(".md") and not f.startswith(folder + "test/"):
                self.apps.add(a)
        if f.startswith("crates/twodb-app/"):
            # Tauri apps link this native host, but their Cargo workspaces are intentionally
            # outside the server dependency graph. Never skip their APKs after a host change.
            self.apps |= set(APPS)
            return
        if f.startswith("apps/android-kit/"):
            # Native Kotlin/Compose apps include this shared Gradle module and its bridge sources.
            self.apps |= NATIVE_ANDROID
            return
        if f == "logos/twodrive.png":
            # The checked-in Tauri and Android launcher assets are generated from this source.
            self.apps.add("twodrive")
            return
        if f == "logos/membrain.png":
            # The checked-in Tauri and Android launcher assets are generated from this source.
            self.apps.add("membrain")
            return
        if f.startswith(IGNORED):
            return
        if f.startswith(".github/"):
            # Another way to choose or to run the tests. It changes no program, except those whose own job is another one.
            self.test_all = True
            if f == ".github/workflows/release.yml":
                self.others |= workflow_change(read(base, f), read(commit, f))
        elif f == "Cargo.lock":
            self.crates |= lock_change(read(base, f), read(commit, f))
        elif f == "Cargo.toml":
            self.crates |= manifest_change(read(base, f), read(commit, f))
        elif f == "pnpm-lock.yaml":
            self.locked = pnpm_change(read(base, f), read(commit, f))
            self.web |= self.locked.keys()
        elif f == "package.json":
            a, b = (json.loads(read(x, f)) for x in (base, commit))
            if any(x.get("scripts", {}).pop("build", None) is None for x in (a, b)) or a != b:
                raise Everything(f)
            self.others.add("image")  # Only another list of websites.
        elif f == "pnpm-workspace.yaml":
            # Another package in the list changes nothing for the others.
            a, b = (re.sub(r'^  - "(blocks|webapp|apps)[^"]*"\n', "", read(x, f), flags=re.M) for x in (base, commit))
            if a != b:
                raise Everything(f)
        elif f in ("Dockerfile", ".dockerignore"):
            self.others.add("image")
        elif f == ".env.sample":
            pass
        elif f.startswith(("webapp/", "blocks/")):
            name = next((n for n, (folder, _) in WEB.items() if f.startswith(folder)), None)
            if name and not f.endswith(".md"):
                self.web.add(name)
        elif f.startswith("crates/twodb-app/"):
            # Every Tauri app statically links this separate workspace; it is not
            # in the root Cargo graph, so Cargo dependency discovery cannot see it.
            self.apps.update(APPS)
        elif f.startswith(("crates/", "contracts/", "plugins/")):
            name = max((n for n, folder in FOLDER.items() if f.startswith(folder)), key=lambda n: len(FOLDER[n]), default=None)
            plugin = "/".join(f.split("/")[:2]) + "/server/"
            name = name or next((n for n, folder in FOLDER.items() if folder == plugin), None)
            if not name:
                if f.endswith(".md"):
                    return
                raise Everything(f)
            if f.endswith("Cargo.toml"):
                self.own.add("agent-tools")  # It looks at what the server is built from.
            if f.endswith("README.md"):
                self.own.add(name)  # Its examples are tests.
            elif f.startswith(FOLDER[name] + "docker/"):
                self.others.add("worker image")
            elif f.startswith(FOLDER[name] + "tests/"):
                if name != SERVER:
                    self.own.add(name)
                for folder, users in borrowed().items():
                    if f.startswith(folder):
                        self.own |= users - {SERVER}
            else:
                self.crates.add(name)
        else:
            raise Everything(f)


# ---- What an app is made of

SCRIPT = (".ts", ".tsx", ".js", ".mjs", ".jsx")
FROM = re.compile(r"""^[ \t]*(import|export)\s+(?:type\s+)?([\w$\s{},*]+?)\s*from\s*["']([^"']+)["'][ \t]*;?""", re.M)
ALONE = re.compile(r"""^[ \t]*import\s*["']([^"']+)["']|\bimport\(\s*["']([^"']+)["']|new URL\(\s*["']([^"']+)["']\s*,\s*import\.meta""", re.M)
IN_CSS = re.compile(r"""@import\s+["']([^"']+)["']|url\(\s*["']?([^"')]+)["']?\s*\)""")
OWN_NAME = re.compile(r"\bexport\s+(?:declare\s+|default\s+|async\s+|abstract\s+)*(?:function\*?|const|let|var|class|type|interface|enum)\s+([\w$]+)")


class Parts:
    """The files that a website is built from, by its imports. Of a list of exports, such as the index of blocks, only what is imported from
    it counts: the rest is not in the program. Only packages that say in `sideEffects` that this is right are read like that."""

    def __init__(self, old=None):
        self.old = old or {}  # Other contents for some files, by path.
        self.files, self.lists = set(), set()
        self.exists, self.text, self.find, self.exports, self.names = cache(self.exists), cache(self.text), cache(self.find), cache(self.exports), cache(self.names)

    def exists(self, f):
        return self.old[f] is not None if f in self.old else os.path.isfile(f"{ROOT}/{f}")

    def text(self, f):
        if f in self.old:
            return self.old[f]
        return open(f"{ROOT}/{f}", encoding="utf-8").read() if os.path.isfile(f"{ROOT}/{f}") else None

    def find(self, name, by):
        """A path, or `npm:<package>`."""
        name = name.split("?")[0]
        if not name.startswith("."):
            own = "/".join(name.split("/")[: 2 if name.startswith("@") else 1])
            if own not in WEB:
                return "npm:" + own
            exports = json.loads(self.text(WEB[own][0] + "package.json")).get("exports", {})
            path = exports.get("." + name[len(own) :])
            if not isinstance(path, str):
                raise Everything(f"{name} in {by}")
            return os.path.normpath(WEB[own][0] + path)
        path = os.path.normpath(os.path.join(os.path.dirname(by), name))
        for end in ("", *SCRIPT, "/index.ts", "/index.tsx"):
            if self.exists(path + end):
                return path + end
        return path  # It is not there any more.

    def exports(self, f):
        """What a file that only passes on others passes on: [(names or None for all, from where)]. None if it does more."""
        owner = next((folder for folder, _ in WEB.values() if f.startswith(folder)), None)
        if not owner or not f.endswith(SCRIPT):
            return None
        text = self.text(f)
        if not text or "sideEffects" not in json.loads(self.text(owner + "package.json")):
            return None
        text = re.sub(r"/\*[\s\S]*?\*/|^[ \t]*//.*$", "", text, flags=re.M)
        if re.sub(FROM, lambda m: "" if m[1] == "export" else m[0], text).strip():
            return None
        out = []
        for _, what, where in FROM.findall(text):
            if what.strip() == "*":
                out.append((None, where))
            elif what.strip().startswith("*"):
                return None
            else:
                pairs = [re.sub(r"^type\s+", "", p.strip()).split(" as ") for p in what.strip(" {}\n").split(",") if p.strip()]
                out.append(({p[-1].strip(): p[0].strip() for p in pairs}, where))
        return out or None

    def names(self, f):
        """What a file exports itself, and the files of which it passes on everything."""
        text = (self.text(f) if f.endswith(SCRIPT) else None) or ""
        own = set(OWN_NAME.findall(text))
        for some in re.findall(r"\bexport\s+(?:type\s+)?\{([^}]*)\}", text):
            own |= {p.split(" as ")[-1].split()[-1] for p in some.split(",") if p.strip()}
        return own, [where for kind, what, where in FROM.findall(text) if kind == "export" and what.strip() == "*"]

    def take(self, name, f, seen=()):
        """The files behind one exported name. False if it is not known here."""
        if f in seen or f.startswith("npm:"):
            return False
        passes = self.exports(f)
        if passes is None:
            own, others = self.names(f)
            # Or passed on by a file that does more than that.
            if name not in own and not any(self.take(name, self.find(where, f), (*seen, f)) for where in others):
                return False
            self.add(f)
            return True
        self.lists.add(f)
        for names, where in passes:
            if names is not None and name in names:
                target = self.find(where, f)
                if not self.take(names[name], target, (*seen, f)):
                    self.add(target)
                return True
        return any([names is None and self.take(name, self.find(where, f), (*seen, f)) for names, where in passes])

    def add(self, f):
        left = [f]
        while left:
            f = left.pop()
            if f in self.files:
                continue
            self.files.add(f)
            text = None if f.startswith("npm:") or not f.endswith((*SCRIPT, ".css")) else self.text(f)
            if text is None:
                continue
            if f.endswith(".css"):
                names = [a or b for a, b in IN_CSS.findall(re.sub(r"/\*.*?\*/", "", text, flags=re.S))]
                left += [self.find(n, f) for n in names if not n.startswith(("data:", "#", "http", "/"))]
                continue
            left += [self.find(n, f) for m in ALONE.findall(text) for n in m if n]
            for _, what, where in FROM.findall(text):
                target = self.find(where, f)
                names = [re.sub(r"^type\s+", "", p.strip()).split(" as ")[0].strip() for p in what.strip(" {}\n").split(",") if p.strip()]
                if target.startswith("npm:") or self.exports(target) is None or "*" in what or not what.strip().startswith("{"):
                    left.append(target)
                elif not all([self.take(n, target) for n in names]):
                    left.append(target)  # Then all of it.


def parts(site, old=None):
    p = Parts(old)
    folder = WEB[site][0]
    for f in run("git", "ls-files", folder + "src", folder + "index.html").split():
        if f.endswith(SCRIPT) and ".test." not in f:
            p.add(f)
    return p


def dependency_change(old, new):
    """The packages that are other ones now. None if more than that has changed."""
    a, b = json.loads(old), json.loads(new)
    lists = ("dependencies", "devDependencies", "peerDependencies", "optionalDependencies")
    x, y = ({k: v for d in lists for k, v in t.pop(d, {}).items()} for t in (a, b))
    for t in (a, b):
        t.pop("scripts", None)
    return None if a != b else {n for n in x.keys() | y.keys() if x.get(n) != y.get(n)}


def app_change(site, c, commit, base):
    """Whether the website of an app is another one. Yes, if an import cannot be followed."""
    try:
        return site_change(site, c, commit, base)
    except Everything:
        return True


def site_change(site, c, commit, base):
    p = parts(site)
    used = {n for n, (folder, _) in WEB.items() if n == site or any(f.startswith(folder) for f in p.files)}
    lists = {}
    before = lambda f: read(base, f) if run("git", "ls-tree", "--name-only", base, "--", f) else None
    for f in c.files:
        if f in p.files:
            return True
        if f in p.lists:
            lists[f] = before(f)
        n = NAME_OF.get(os.path.dirname(f) + "/")  # A file of the package itself, such as tsconfig.json
        if n in used and f.endswith("package.json"):
            names = dependency_change(before(f) or "{}", read(commit, f))
            if names is None or any("npm:" + x in p.files for x in names):
                return True
        elif n in used and f.endswith((".json", ".config.ts", ".html")):
            return True
    for n, names in c.locked.items():
        if n in used and (n == site or names is None or any("npm:" + x in p.files for x in names)):
            return True
    # Another file behind the same name.
    return bool(lists) and parts(site, lists).files != p.files


# ---- What follows


def plan(commit, base):
    c, why = None, "everything"
    if base:
        try:
            c = Change(commit, base)
        except Everything as e:
            why = f"everything, because of {e}"
    tests = server_tests()
    rest = {n for n, (_, app, _) in tests.items() if not app}
    if not c:
        names, programs, build = set(FOLDER), set(tests), {"server", "worker", "keeper-extension", *APPS}
    else:
        why = f"{len(c.files)} files"
        hit = lambda all: bool(c.crates & all)
        web = lambda n: bool(c.web & website(n))
        names = {n for n in FOLDER if n != SERVER and (n in c.own or hit(tested(n)) or (n in USES_WEB and web(USES_WEB[n])))}
        # The server with its own tests: those of an app run if something of the app has changed.
        base_changed = hit(crates(SERVER, plugins=False)) or any(hit(crates(d, plugins=False)) for d in DEV[SERVER] if FOLDER[d].startswith("crates/"))
        ours = {f for f in c.files if f.startswith(FOLDER[SERVER] + "tests/")}
        known = set().union(*(files for files, _, _ in tests.values()))
        # Tests of the server that have a part of a plugin's tests in them.
        lent = {f.split("/")[1] for f in c.files if any(f.startswith(folder) and SERVER in users for folder, users in borrowed().items())}
        programs = set()
        for n, (files, app, crate) in tests.items():
            site = NAME_OF.get(f"webapp/{app}/")
            if base_changed or ours - known or files & ours or (app and (hit(crates(crate)) or (site and web(site)) or app in lent)):
                programs.add(n)
        if programs or c.web or SERVER in c.own or hit(tested(SERVER)):
            programs |= rest
        sites = {n for n, (f, _) in WEB.items() if f.startswith("webapp/")} - {"@twodb/keeper-extension"}
        build = set()
        if hit(crates(SERVER)) or any(web(n) for n in sites) or "image" in c.others:
            build.add("server")
        if hit(frozenset().union(*(crates(n) for n in WORKER))) or "worker image" in c.others:
            build.add("worker")
        if web("@twodb/keeper-extension") or "keeper-extension" in c.others:
            build.add("keeper-extension")
        for a, (folder, needs) in APPS.items():
            site = NAME_OF.get(folder)
            if a in c.apps or a in c.others or hit(frozenset().union(*(crates(n) for n in needs))) or (site and app_change(site, c, commit, base)):
                build.add(a)
        if c.test_all:
            names, programs = set(FOLDER), set(tests)
    return why, names, programs, build, set(tests)


def jobs(names, programs, all_programs):
    """Three jobs at most, of about the same length. Whatever needs the whole server is apart from what does not."""
    p = lambda all: " ".join(f"-p {n}" for n in sorted(all))
    names = names - {SERVER}
    big = {n for n in names if SERVER in DEV[n]}
    out = []
    if programs:
        some = "" if programs == all_programs else " --lib --bins " + " ".join(f"--test {n}" for n in sorted(programs))
        out.append({"name": "server", "first": f"-p {SERVER}{some}", "second": f"-p {SERVER} --doc" if some else ""})
    if big:
        out.append({"name": "apps", "first": p(big), "second": ""})
    if names - big:
        out.append({"name": "crates", "first": p(names - big), "second": ""})
    return out


if __name__ == "__main__":
    args = [a for a in sys.argv[1:] if a != "--explain"]
    commit, base = args[0], args[1] if len(args) > 1 else None
    why, names, programs, build, all_programs = plan(commit, base)
    if "--explain" in sys.argv:
        print(f"{(base or '')[:8]}..{commit[:8]}: {why}")
        print("  crates tested:", f"{len(names - {SERVER})} of {len(FOLDER) - 1}:", " ".join(sorted(names - {SERVER})) if len(names) < 30 else "")
        print("  tests of the server:", f"{len(programs)} of {len(all_programs)}:", " ".join(sorted(programs)))
        print("  built:", " ".join(sorted(build)) or "nothing")
    else:
        print(json.dumps({"why": why, "tests": jobs(names, programs, all_programs), "build": sorted(build)}))
