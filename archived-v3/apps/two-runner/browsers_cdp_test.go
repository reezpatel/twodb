package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/gorilla/websocket"
)

// Regression: a fresh extension service worker may be discoverable before
// chrome.storage is available. Seeding should recover without a browser restart.
func TestSeedRelayPortRetriesInitializingExtensionWorker(t *testing.T) {
	const (
		extID   = "gbmdpdcphngmippjclcicdbcolhipmge"
		worker  = "worker-1"
		session = "session-1"
	)
	var evaluations atomic.Int32
	upgrader := websocket.Upgrader{CheckOrigin: func(*http.Request) bool { return true }}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		if req.URL.Path == "/json/version" {
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]string{
				"webSocketDebuggerUrl": "ws://" + req.Host + "/devtools/browser",
			})
			return
		}
		conn, err := upgrader.Upgrade(w, req, nil)
		if err != nil {
			return
		}
		defer conn.Close()
		for {
			var msg struct {
				ID        int64  `json:"id"`
				Method    string `json:"method"`
				SessionID string `json:"sessionId"`
			}
			if err := conn.ReadJSON(&msg); err != nil {
				return
			}
			reply := map[string]any{"id": msg.ID}
			switch msg.Method {
			case "Target.getTargets":
				reply["result"] = map[string]any{"targetInfos": []cdpTarget{{
					ID: worker, Type: "service_worker", URL: "chrome-extension://" + extID + "/background.js",
				}}}
			case "Target.attachToTarget":
				reply["result"] = map[string]string{"sessionId": session}
			case "Runtime.evaluate":
				reply["sessionId"] = msg.SessionID
				if evaluations.Add(1) == 1 {
					reply["result"] = map[string]any{
						"exceptionDetails": map[string]any{
							"text":      "Uncaught ReferenceError: chrome is not defined",
							"exception": map[string]string{"description": "ReferenceError: chrome is not defined"},
						},
					}
				} else {
					reply["result"] = map[string]any{"result": map[string]any{"value": true}}
				}
			default:
				t.Errorf("unexpected CDP method %q", msg.Method)
				return
			}
			if err := conn.WriteJSON(reply); err != nil {
				return
			}
		}
	}))
	defer srv.Close()
	port := srv.Listener.Addr().String()
	port = port[strings.LastIndex(port, ":")+1:]
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	cdp, err := dialCDP(ctx, mustPort(t, port))
	if err != nil {
		t.Fatal(err)
	}
	defer cdp.Close()
	if err := cdp.seedRelayPort(ctx, extID, 9306); err != nil {
		t.Fatalf("seedRelayPort: %v", err)
	}
	if got := evaluations.Load(); got != 2 {
		t.Fatalf("evaluations = %d, want 2", got)
	}
}

func mustPort(t *testing.T, s string) int {
	t.Helper()
	n, err := strconv.Atoi(s)
	if err != nil {
		t.Fatalf("invalid port %q: %v", s, err)
	}
	return n
}
