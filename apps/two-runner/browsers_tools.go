package main

// Browser MCP 2.5 exposes one command-line-shaped `browser` tool. The runner
// turns its supported command surface into typed tools for Toolkit. Arguments
// are checked here, at the trust boundary, then serialized with Go's quoted
// string syntax (accepted by Browser MCP's command parser). This is a transport
// adapter, not a second browser implementation: Browser MCP still executes and
// validates every command against the live page.

import (
	"context"
	"fmt"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

type browserToolSpec struct {
	Name        string         `json:"name"`
	Description string         `json:"description"`
	InputSchema map[string]any `json:"inputSchema"`
}

type browserArgSpec struct {
	key      string
	typ      string
	desc     string
	required bool
	options  []string
	flag     string
	raw      bool // Browser MCP target expression, not a quoted text token
}

type browserCommandSpec struct {
	name string
	desc string
	args []browserArgSpec
}

const targetHelp = "A snapshot ref (e12), Playwright locator such as getByRole('button', { name: 'Go' }), or CSS selector."

func arg(key, typ, desc string, required bool) browserArgSpec {
	return browserArgSpec{key: key, typ: typ, desc: desc, required: required}
}
func target(key string, required bool) browserArgSpec {
	a := arg(key, "string", targetHelp, required)
	a.raw = true
	return a
}
func flagArg(key, typ, desc string) browserArgSpec {
	return browserArgSpec{key: key, typ: typ, desc: desc, flag: strings.ReplaceAll(key, "_", "-")}
}
func rawFlag(key, desc string) browserArgSpec {
	a := flagArg(key, "string", desc)
	a.raw = true
	return a
}
func enumArg(a browserArgSpec, values ...string) browserArgSpec { a.options = values; return a }

// Catalog version 1 matches @browsermcp/mcp 2.5's command engine. Compound
// commands have explicit actions (tab_new/get_text/wait_url) so agents never
// need to pass an untyped command string.
var browserCatalog = mustBrowserCatalog([]browserCommandSpec{
	{name: "goto", desc: "Open a URL in the current tab, or a new background tab on first use.", args: []browserArgSpec{arg("url", "string", "Absolute URL or host to visit.", true)}},
	{name: "back", desc: "Go back in the tab's history."},
	{name: "forward", desc: "Go forward in the tab's history."},
	{name: "reload", desc: "Reload the current page."},
	{name: "click", desc: "Click an element after scrolling it into view.", args: []browserArgSpec{
		target("target", true), flagArg("double", "boolean", "Double-click instead of a single click."),
		enumArg(flagArg("button", "string", "Mouse button."), "left", "right", "middle"),
		flagArg("modifiers", "string", "Comma-separated modifier keys, e.g. Shift,Control."),
	}},
	{name: "hover", desc: "Move the mouse over an element.", args: []browserArgSpec{target("target", true)}},
	{name: "drag", desc: "Drag a source element onto a target element.", args: []browserArgSpec{target("source", true), target("target", true)}},
	{name: "scroll", desc: "Scroll the page or scroll an element into view.", args: []browserArgSpec{
		enumArg(arg("direction", "string", "Page scroll direction; omit when target is set.", false), "down", "up", "top", "bottom"),
		arg("pixels", "number", "Pixels for down/up scrolling.", false), target("target", false), rawFlag("in", targetHelp),
	}},
	{name: "fill", desc: "Replace an input or textarea's value.", args: []browserArgSpec{target("target", true), arg("text", "string", "Text to enter.", true), flagArg("submit", "boolean", "Press Enter after filling.")}},
	{name: "type", desc: "Type into the focused element.", args: []browserArgSpec{arg("text", "string", "Text to type.", true), flagArg("submit", "boolean", "Press Enter afterwards."), flagArg("slowly", "boolean", "Type character by character.")}},
	{name: "press", desc: "Press a key or shortcut.", args: []browserArgSpec{arg("key", "string", "Key such as Enter, Escape, ArrowDown or Control+a.", true)}},
	{name: "select", desc: "Select options by value or label.", args: []browserArgSpec{target("target", true), arg("values", "string", "One or more values/labels; quote multiple values as Browser MCP arguments.", true)}},
	{name: "check", desc: "Check a checkbox or radio input.", args: []browserArgSpec{target("target", true)}},
	{name: "uncheck", desc: "Uncheck a checkbox.", args: []browserArgSpec{target("target", true)}},
	{name: "upload", desc: "Choose local files through a file input.", args: []browserArgSpec{target("target", true), arg("paths", "string", "One or more local file paths.", true)}},
	{name: "wait", desc: "Wait a number of milliseconds (up to 60000).", args: []browserArgSpec{arg("ms", "number", "Milliseconds to wait.", true)}},
	{name: "wait_text", desc: "Wait until text appears.", args: []browserArgSpec{flagArg("text", "string", "Visible text to wait for.")}},
	{name: "wait_gone", desc: "Wait until text disappears.", args: []browserArgSpec{flagArg("gone", "string", "Text to wait to disappear.")}},
	{name: "wait_url", desc: "Wait until the URL matches.", args: []browserArgSpec{flagArg("url", "string", "URL glob, substring, * or ** pattern.")}},
	{name: "wait_element", desc: "Wait until an element is visible.", args: []browserArgSpec{target("target", true), flagArg("timeout", "number", "Timeout in milliseconds.")}},
	{name: "dialog_accept", desc: "Accept the open browser dialog, optionally filling a prompt.", args: []browserArgSpec{arg("text", "string", "Prompt response text.", false)}},
	{name: "dialog_dismiss", desc: "Dismiss the open browser dialog."},
	{name: "profiles_list", desc: "List Browser MCP browser profiles attached to this Space's daemon."},
	{name: "profiles_use", desc: "Select a named browser profile within this Space's daemon. Does not switch TwoDB Spaces.", args: []browserArgSpec{arg("name_or_id", "string", "Browser name or id from browser_list.", true)}},
	{name: "tab_new", desc: "Open a background browser tab.", args: []browserArgSpec{arg("url", "string", "Optional URL for the new tab.", false)}},
	{name: "tab_select", desc: "Select a browser tab.", args: []browserArgSpec{arg("tab_id", "number", "Tab id from tab_list.", true)}},
	{name: "tab_close", desc: "Close a tab opened by Browser MCP.", args: []browserArgSpec{arg("tab_id", "number", "Tab id from tab_list.", true)}},
	{name: "snapshot", desc: "Return the page accessibility tree with element refs for subsequent actions.", args: []browserArgSpec{
		target("target", false), flagArg("i", "boolean", "Only interactive elements, headings and landmarks."),
		flagArg("depth", "number", "Maximum tree depth."), flagArg("max", "string", "Maximum output size, or all."),
	}},
	{name: "find", desc: "Find accessibility snapshot lines containing text, including ancestors.", args: []browserArgSpec{arg("text", "string", "Case-insensitive text to find.", true), flagArg("max", "string", "Maximum output size, or all.")}},
	{name: "get_text", desc: "Read an element's visible text, or the page text without a target.", args: []browserArgSpec{target("target", false), flagArg("max", "string", "Maximum output size, or all.")}},
	{name: "get_value", desc: "Read a form field's value.", args: []browserArgSpec{target("target", true), flagArg("max", "string", "Maximum output size, or all.")}},
	{name: "get_count", desc: "Count elements matching a target.", args: []browserArgSpec{target("target", true)}},
	{name: "get_attr", desc: "Read an element attribute.", args: []browserArgSpec{arg("name", "string", "Attribute name.", true), target("target", true)}},
	{name: "get_url", desc: "Read the current page URL."},
	{name: "get_title", desc: "Read the current page title."},
	{name: "screenshot", desc: "Capture a JPEG of the viewport, an element, or the full page.", args: []browserArgSpec{target("target", false), flagArg("full", "boolean", "Capture the full page."), flagArg("path", "string", "Optional file path where the screenshot is saved.")}},
	{name: "pdf", desc: "Save the page as a PDF.", args: []browserArgSpec{arg("path", "string", "Optional PDF file path.", false), flagArg("landscape", "boolean", "Use landscape orientation.")}},
	{name: "download", desc: "Download a URL or link as the current page would.", args: []browserArgSpec{arg("url_or_target", "string", "Absolute URL or element target.", true), flagArg("path", "string", "Optional destination path.")}},
	{name: "eval", desc: "Evaluate a JavaScript function in the page, optionally with an element argument.", args: []browserArgSpec{arg("function", "string", "JavaScript function, e.g. () => location.href.", true), target("target", false)}},
	{name: "console", desc: "Read browser console messages.", args: []browserArgSpec{flagArg("errors", "boolean", "Include uncaught errors.")}},
	{name: "requests", desc: "List network requests made by the page.", args: []browserArgSpec{flagArg("static", "boolean", "Include static asset requests."), flagArg("filter", "string", "Only requests containing this text.")}},
	{name: "request", desc: "Inspect one network request.", args: []browserArgSpec{arg("id", "number", "Request id from requests.", true), flagArg("body", "boolean", "Include the response body.")}},
})

func (s browserCommandSpec) tool() browserToolSpec {
	properties := map[string]any{}
	required := []string{}
	for _, a := range s.args {
		schema := map[string]any{"type": a.typ, "description": a.desc}
		if a.options != nil {
			schema["enum"] = a.options
		}
		properties[a.key] = schema
		if a.required {
			required = append(required, a.key)
		}
	}
	return browserToolSpec{
		Name:        "browser_" + s.name,
		Description: s.desc,
		InputSchema: map[string]any{"type": "object", "properties": properties, "additionalProperties": false, "required": required},
	}
}

func browserTools() []browserToolSpec {
	out := make([]browserToolSpec, len(browserCatalog))
	for i, command := range browserCatalog {
		out[i] = command.tool()
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Name < out[j].Name })
	return out
}

func (c *mcpClient) mcpCall(ctx context.Context, name string, args map[string]any) (string, error) {
	for _, spec := range browserCatalog {
		if "browser_"+spec.name != name {
			continue
		}
		command, err := spec.command(args)
		if err != nil {
			return "", err
		}
		return c.browser(ctx, command)
	}
	return "", fmt.Errorf("unknown browser tool %q", name)
}

func (s browserCommandSpec) command(args map[string]any) (string, error) {
	known := map[string]browserArgSpec{}
	for _, a := range s.args {
		known[a.key] = a
	}
	for key, value := range args {
		a, ok := known[key]
		if !ok {
			return "", fmt.Errorf("unknown argument %q for browser_%s", key, s.name)
		}
		if err := checkBrowserArg(a, value); err != nil {
			return "", fmt.Errorf("argument %q: %w", key, err)
		}
	}
	for _, a := range s.args {
		value, ok := args[a.key]
		if a.required && (!ok || value == nil || strings.TrimSpace(fmt.Sprint(value)) == "") {
			return "", fmt.Errorf("missing required argument %q", a.key)
		}
	}
	prefix := s.name
	switch s.name {
	case "profiles_list", "profiles_use":
		prefix = "browser " + strings.TrimPrefix(s.name, "profiles_")
	case "wait_text", "wait_gone", "wait_url":
		prefix = "wait"
	case "wait_element":
		prefix = "wait"
	case "dialog_accept", "dialog_dismiss", "tab_list", "tab_new", "tab_select", "tab_close", "get_text", "get_value", "get_count", "get_attr", "get_url", "get_title":
		parts := strings.SplitN(s.name, "_", 2)
		prefix = parts[0] + " " + parts[1]
	}
	var b strings.Builder
	b.WriteString(prefix)
	for _, a := range s.args {
		value, ok := args[a.key]
		if !ok || value == nil {
			continue
		}
		if a.flag != "" {
			if a.typ == "boolean" {
				if value == true {
					b.WriteString(" --")
					b.WriteString(a.flag)
				}
			} else {
				b.WriteString(" --")
				b.WriteString(a.flag)
				b.WriteByte(' ')
				if a.raw {
					b.WriteString(fmt.Sprint(value))
				} else {
					b.WriteString(strconv.Quote(fmt.Sprint(value)))
				}
			}
			continue
		}
		// Positional alternatives are serialized in their accepted order.
		b.WriteByte(' ')
		if a.raw {
			b.WriteString(fmt.Sprint(value))
		} else {
			b.WriteString(strconv.Quote(fmt.Sprint(value)))
		}
	}
	return b.String(), nil
}

func checkBrowserArg(a browserArgSpec, value any) error {
	switch a.typ {
	case "number":
		v, ok := value.(float64)
		if !ok {
			return fmt.Errorf("must be a number")
		}
		if a.key == "id" || a.key == "tab_id" || a.key == "ms" || a.key == "depth" {
			if v != float64(int64(v)) {
				return fmt.Errorf("must be an integer")
			}
		}
	case "boolean":
		if _, ok := value.(bool); !ok {
			return fmt.Errorf("must be a boolean")
		}
	case "string":
		if _, ok := value.(string); !ok {
			return fmt.Errorf("must be a string")
		}
	}
	if len(a.options) > 0 {
		for _, option := range a.options {
			if value == option {
				return nil
			}
		}
		return fmt.Errorf("must be one of %s", strings.Join(a.options, ", "))
	}
	return nil
}

// Tool metadata is immutable for the pinned Browser MCP version. The cache is
// per instance so future daemon-derived catalogs can differ by Space/version.
type browserToolCache struct {
	mu    sync.Mutex
	at    time.Time
	tools []browserToolSpec
}

func (c *browserToolCache) get() []browserToolSpec {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.tools == nil || time.Since(c.at) >= time.Minute {
		c.tools, c.at = browserTools(), time.Now()
	}
	return c.tools
}

var browserToolName = regexp.MustCompile(`^browser_[a-z][a-z0-9_]*$`)

func mustBrowserCatalog(specs []browserCommandSpec) []browserCommandSpec {
	seen := map[string]bool{}
	for _, spec := range specs {
		name := "browser_" + spec.name
		if !browserToolName.MatchString(name) || seen[name] {
			panic("invalid or duplicate Browser MCP tool " + name)
		}
		seen[name] = true
	}
	return specs
}
