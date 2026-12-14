package main

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestBrowserCatalogHasTypedToolsOnly(t *testing.T) {
	tools := browserTools()
	if len(tools) < 30 {
		t.Fatalf("catalog has only %d tools", len(tools))
	}
	byName := map[string]browserToolSpec{}
	for _, tool := range tools {
		if tool.Name == "browser" || !strings.HasPrefix(tool.Name, "browser_") {
			t.Fatalf("aggregate or invalid tool advertised: %q", tool.Name)
		}
		byName[tool.Name] = tool
	}
	gotoTool := byName["browser_goto"]
	if gotoTool.Name == "" {
		t.Fatal("browser_goto missing")
	}
	props := gotoTool.InputSchema["properties"].(map[string]any)
	if props["url"].(map[string]any)["type"] != "string" {
		t.Fatalf("goto schema: %#v", gotoTool)
	}
	required := gotoTool.InputSchema["required"].([]string)
	if len(required) != 1 || required[0] != "url" {
		t.Fatalf("goto required: %v", required)
	}
}

func TestBrowserCommandSerialization(t *testing.T) {
	for _, tc := range []struct {
		name string
		args map[string]any
		want string
	}{
		{"browser_goto", map[string]any{"url": "https://example.com/a b"}, `goto "https://example.com/a b"`},
		{"browser_click", map[string]any{"target": "e12", "double": true, "button": "right"}, `click e12 --double --button "right"`},
		{"browser_tab_select", map[string]any{"tab_id": float64(3)}, `tab select "3"`},
		{"browser_get_attr", map[string]any{"name": "href", "target": "a"}, `get attr "href" a`},
		{"browser_get_text", map[string]any{"target": "h1", "max": "all"}, `get text h1 --max "all"`},
		{"browser_wait_url", map[string]any{"url": "**/done"}, `wait --url "**/done"`},
		{"browser_snapshot", map[string]any{"i": true, "depth": float64(4)}, `snapshot --i --depth "4"`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var got string
			for _, spec := range browserCatalog {
				if "browser_"+spec.name == tc.name {
					var err error
					got, err = spec.command(tc.args)
					if err != nil {
						t.Fatal(err)
					}
				}
			}
			if got != tc.want {
				t.Fatalf("command = %q, want %q", got, tc.want)
			}
		})
	}
}

func TestBrowserCommandRejectsMalformedArguments(t *testing.T) {
	for _, tc := range []struct {
		name string
		args map[string]any
	}{
		{"browser_goto", map[string]any{}},
		{"browser_goto", map[string]any{"url": "x", "extra": true}},
		{"browser_click", map[string]any{"target": "x", "button": "sideways"}},
		{"browser_wait", map[string]any{"ms": "1000"}},
		{"browser_snapshot", map[string]any{"i": "yes"}},
		{"browser_tab_select", map[string]any{"tab_id": 1.5}},
	} {
		for _, spec := range browserCatalog {
			if "browser_"+spec.name == tc.name {
				if command, err := spec.command(tc.args); err == nil {
					t.Errorf("%s(%v) accepted: %s", tc.name, tc.args, command)
				}
			}
		}
	}
}

func TestBrowserToolJSONRoundTrip(t *testing.T) {
	for _, tool := range browserTools() {
		if _, err := json.Marshal(tool); err != nil {
			t.Fatal(err)
		}
	}
}
