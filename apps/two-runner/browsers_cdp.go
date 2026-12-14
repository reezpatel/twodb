package main

// A minimal Chrome DevTools Protocol client, just enough for the browser manager:
//   - find the Browser MCP extension's service worker and run JS in it (seed chrome.storage.local.relayPort);
//   - open the extension popup page and read / click it (pairing).
// It speaks to the browser-level WebSocket from http://127.0.0.1:<cdp>/json/version.

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/gorilla/websocket"
)

type cdpClient struct {
	conn    *websocket.Conn
	write   sync.Mutex
	nextID  atomic.Int64
	mu      sync.Mutex
	waiters map[int64]chan cdpMessage
	closed  chan struct{}
}

type cdpMessage struct {
	ID     int64           `json:"id"`
	Method string          `json:"method"`
	Params json.RawMessage `json:"params"`
	Result json.RawMessage `json:"result"`
	Error  *struct {
		Message string `json:"message"`
	} `json:"error"`
	SessionID string `json:"sessionId"`
}

// dialCDP connects to the browser on the given loopback DevTools port.
func dialCDP(ctx context.Context, port int) (*cdpClient, error) {
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, fmt.Sprintf("http://127.0.0.1:%d/json/version", port), nil)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	var v struct {
		WS string `json:"webSocketDebuggerUrl"`
	}
	if err := json.Unmarshal(body, &v); err != nil || v.WS == "" {
		return nil, errors.New("the browser did not report a DevTools WebSocket URL")
	}
	d := websocket.Dialer{HandshakeTimeout: 10 * time.Second}
	conn, _, err := d.DialContext(ctx, v.WS, nil)
	if err != nil {
		return nil, err
	}
	c := &cdpClient{conn: conn, waiters: map[int64]chan cdpMessage{}, closed: make(chan struct{})}
	go c.readLoop()
	return c, nil
}

func (c *cdpClient) readLoop() {
	defer close(c.closed)
	for {
		_, raw, err := c.conn.ReadMessage()
		if err != nil {
			c.mu.Lock()
			for id, ch := range c.waiters {
				close(ch)
				delete(c.waiters, id)
			}
			c.mu.Unlock()
			return
		}
		var m cdpMessage
		if json.Unmarshal(raw, &m) != nil || m.ID == 0 {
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
}

func (c *cdpClient) Close() { _ = c.conn.Close() }

// call sends one command (optionally to a session) and waits for its reply.
func (c *cdpClient) call(ctx context.Context, sessionID, method string, params any) (json.RawMessage, error) {
	id := c.nextID.Add(1)
	ch := make(chan cdpMessage, 1)
	c.mu.Lock()
	c.waiters[id] = ch
	c.mu.Unlock()
	msg := map[string]any{"id": id, "method": method}
	if params != nil {
		msg["params"] = params
	}
	if sessionID != "" {
		msg["sessionId"] = sessionID
	}
	c.write.Lock()
	err := c.conn.WriteJSON(msg)
	c.write.Unlock()
	if err != nil {
		return nil, err
	}
	select {
	case m, ok := <-ch:
		if !ok {
			return nil, errors.New("DevTools connection closed")
		}
		if m.Error != nil {
			return nil, errors.New(m.Error.Message)
		}
		return m.Result, nil
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

type cdpTarget struct {
	ID   string `json:"targetId"`
	Type string `json:"type"`
	URL  string `json:"url"`
}

func (c *cdpClient) targets(ctx context.Context) ([]cdpTarget, error) {
	raw, err := c.call(ctx, "", "Target.getTargets", nil)
	if err != nil {
		return nil, err
	}
	var out struct {
		TargetInfos []cdpTarget `json:"targetInfos"`
	}
	if err := json.Unmarshal(raw, &out); err != nil {
		return nil, err
	}
	return out.TargetInfos, nil
}

// attach attaches to a target in flat mode and returns the session ID.
func (c *cdpClient) attach(ctx context.Context, targetID string) (string, error) {
	raw, err := c.call(ctx, "", "Target.attachToTarget", map[string]any{"targetId": targetID, "flatten": true})
	if err != nil {
		return "", err
	}
	var out struct {
		SessionID string `json:"sessionId"`
	}
	if err := json.Unmarshal(raw, &out); err != nil || out.SessionID == "" {
		return "", errors.New("attach returned no session")
	}
	return out.SessionID, nil
}

// evaluate runs a JS expression in a session and returns its JSON value. Promises are awaited.
func (c *cdpClient) evaluate(ctx context.Context, sessionID, expr string) (json.RawMessage, error) {
	raw, err := c.call(ctx, sessionID, "Runtime.evaluate", map[string]any{"expression": expr, "awaitPromise": true, "returnByValue": true})
	if err != nil {
		return nil, err
	}
	var out struct {
		Result           struct{ Value json.RawMessage } `json:"result"`
		ExceptionDetails *struct {
			Text      string `json:"text"`
			Exception struct {
				Description string `json:"description"`
			} `json:"exception"`
		} `json:"exceptionDetails"`
	}
	if err := json.Unmarshal(raw, &out); err != nil {
		return nil, err
	}
	if out.ExceptionDetails != nil {
		return nil, fmt.Errorf("page script failed: %s %s", out.ExceptionDetails.Text, out.ExceptionDetails.Exception.Description)
	}
	return out.Result.Value, nil
}

// waitForTarget polls until a target satisfying match exists.
func (c *cdpClient) waitForTarget(ctx context.Context, match func(cdpTarget) bool) (cdpTarget, error) {
	for {
		ts, err := c.targets(ctx)
		if err == nil {
			for _, t := range ts {
				if match(t) {
					return t, nil
				}
			}
		}
		select {
		case <-ctx.Done():
			return cdpTarget{}, fmt.Errorf("target not found: %w", ctx.Err())
		case <-time.After(300 * time.Millisecond):
		}
	}
}

// extensionWorker finds the service worker of the extension with the given ID and attaches to it.
func (c *cdpClient) extensionWorker(ctx context.Context, extID string) (string, error) {
	prefix := "chrome-extension://" + extID + "/"
	t, err := c.waitForTarget(ctx, func(t cdpTarget) bool {
		return t.Type == "service_worker" && strings.HasPrefix(t.URL, prefix)
	})
	if err != nil {
		return "", err
	}
	return c.attach(ctx, t.ID)
}

// seedRelayPort sets chrome.storage.local.relayPort in the extension, so it only dials the given daemon port.
func (c *cdpClient) seedRelayPort(ctx context.Context, extID string, port int) error {
	sid, err := c.extensionWorker(ctx, extID)
	if err != nil {
		return err
	}
	// A freshly created worker target can briefly exist before its extension
	// API bindings are installed (seen with Helium). Re-evaluate in the same
	// worker instead of forcing the user to restart a failed browser.
	for {
		_, err = c.evaluate(ctx, sid, fmt.Sprintf("chrome.storage.local.set({ relayPort: %d }).then(() => true)", port))
		if err == nil {
			return nil
		}
		if !strings.Contains(err.Error(), "chrome is not defined") {
			return err
		}
		select {
		case <-ctx.Done():
			return fmt.Errorf("extension API did not initialize: %w", err)
		case <-time.After(200 * time.Millisecond):
		}
	}
}

// popupSession opens the extension popup page in a new tab and attaches to it. The caller closes the target with closeTarget.
func (c *cdpClient) popupSession(ctx context.Context, extID string) (targetID, sessionID string, err error) {
	raw, err := c.call(ctx, "", "Target.createTarget", map[string]any{"url": "chrome-extension://" + extID + "/popup.html"})
	if err != nil {
		return "", "", err
	}
	var out struct {
		TargetID string `json:"targetId"`
	}
	if err := json.Unmarshal(raw, &out); err != nil {
		return "", "", err
	}
	sid, err := c.attach(ctx, out.TargetID)
	if err != nil {
		_ = c.closeTarget(ctx, out.TargetID)
		return "", "", err
	}
	return out.TargetID, sid, nil
}

func (c *cdpClient) closeTarget(ctx context.Context, targetID string) error {
	_, err := c.call(ctx, "", "Target.closeTarget", map[string]any{"targetId": targetID})
	return err
}
