package main

// A tiny MCP stdio client for the Browser MCP server (`node .../dist/index.js --port N`). The server speaks newline-delimited
// JSON-RPC 2.0 (verified in the spike): initialize, notifications/initialized, then tools/call. Only the `browser` tool is
// used, so no MCP SDK is needed.

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

type mcpClient struct {
	cmd     *exec.Cmd
	stdin   io.WriteCloser
	mu      sync.Mutex
	nextID  atomic.Int64
	waiters map[int64]chan mcpResponse
	done    chan struct{}
	write   sync.Mutex
}

type mcpResponse struct {
	ID     int64           `json:"id"`
	Result json.RawMessage `json:"result"`
	Error  *struct {
		Message string `json:"message"`
	} `json:"error"`
}

// startMCP launches the server and completes the initialize handshake.
func startMCP(ctx context.Context, node, entry string, port int, home string, extraEnv []string) (*mcpClient, error) {
	if err := os.MkdirAll(home, 0o700); err != nil {
		return nil, err
	}
	// MkdirAll keeps an existing directory's mode; the server insists on 0700.
	_ = os.Chmod(home, 0o700)
	cmd := exec.Command(node, entry, "--port", fmt.Sprint(port))
	cmd.Env = append(append(spawnEnv(), "BROWSER_MCP_HOME="+home), extraEnv...)
	cmd.Stderr = io.Discard
	stdin, err := cmd.StdinPipe()
	if err != nil {
		return nil, err
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return nil, err
	}
	if err := cmd.Start(); err != nil {
		return nil, err
	}
	c := &mcpClient{cmd: cmd, stdin: stdin, waiters: map[int64]chan mcpResponse{}, done: make(chan struct{})}
	go c.readLoop(stdout)
	if _, err := c.request(ctx, "initialize", map[string]any{
		"protocolVersion": "2025-06-18",
		"capabilities":    map[string]any{},
		"clientInfo":      map[string]any{"name": "two-runner", "version": version},
	}); err != nil {
		c.Close()
		return nil, fmt.Errorf("initializing the Browser MCP server: %w", err)
	}
	if err := c.notify("notifications/initialized"); err != nil {
		c.Close()
		return nil, err
	}
	return c, nil
}

func (c *mcpClient) readLoop(r io.Reader) {
	defer close(c.done)
	sc := bufio.NewScanner(r)
	sc.Buffer(make([]byte, 0, 1<<20), 32<<20) // screenshots arrive as large base64 lines
	for sc.Scan() {
		var m mcpResponse
		if json.Unmarshal(sc.Bytes(), &m) != nil || m.ID == 0 {
			continue
		}
		c.mu.Lock()
		ch := c.waiters[m.ID]
		delete(c.waiters, m.ID)
		c.mu.Unlock()
		if ch != nil {
			ch <- m
		}
	}
	c.mu.Lock()
	for id, ch := range c.waiters {
		close(ch)
		delete(c.waiters, id)
	}
	c.mu.Unlock()
}

func (c *mcpClient) send(v any) error {
	b, err := json.Marshal(v)
	if err != nil {
		return err
	}
	c.write.Lock()
	defer c.write.Unlock()
	_, err = c.stdin.Write(append(b, '\n'))
	return err
}

func (c *mcpClient) notify(method string) error {
	return c.send(map[string]any{"jsonrpc": "2.0", "method": method})
}

func (c *mcpClient) request(ctx context.Context, method string, params any) (json.RawMessage, error) {
	id := c.nextID.Add(1)
	ch := make(chan mcpResponse, 1)
	c.mu.Lock()
	c.waiters[id] = ch
	c.mu.Unlock()
	if err := c.send(map[string]any{"jsonrpc": "2.0", "id": id, "method": method, "params": params}); err != nil {
		return nil, err
	}
	select {
	case m, ok := <-ch:
		if !ok {
			return nil, errors.New("the Browser MCP server exited")
		}
		if m.Error != nil {
			return nil, errors.New(m.Error.Message)
		}
		return m.Result, nil
	case <-ctx.Done():
		c.mu.Lock()
		delete(c.waiters, id)
		c.mu.Unlock()
		return nil, ctx.Err()
	}
}

// browser runs one `browser` tool call and returns its text content.
func (c *mcpClient) browser(ctx context.Context, commands string) (string, error) {
	raw, err := c.request(ctx, "tools/call", map[string]any{"name": "browser", "arguments": map[string]any{"commands": commands}})
	if err != nil {
		return "", err
	}
	var res struct {
		Content []struct {
			Type string `json:"type"`
			Text string `json:"text"`
		} `json:"content"`
		IsError bool `json:"isError"`
	}
	if err := json.Unmarshal(raw, &res); err != nil {
		return "", err
	}
	var parts []string
	for _, p := range res.Content {
		if p.Type == "text" {
			parts = append(parts, p.Text)
		} else if p.Type != "" {
			parts = append(parts, "["+p.Type+" content omitted]")
		}
	}
	text := strings.Join(parts, "\n")
	if res.IsError {
		return text, errors.New(text)
	}
	return text, nil
}

func (c *mcpClient) alive() bool {
	select {
	case <-c.done:
		return false
	default:
		return true
	}
}

// Close stops the server (and with it, its daemon is left to idle out; the manager also kills it by port if needed).
func (c *mcpClient) Close() {
	_ = c.stdin.Close()
	if c.cmd.Process != nil {
		_ = c.cmd.Process.Kill()
	}
	select {
	case <-c.done:
	case <-time.After(2 * time.Second):
	}
	_ = c.cmd.Wait()
}
