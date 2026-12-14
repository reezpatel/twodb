package main

// The per-instance HTTP API (decision D-29). Toolkit reaches it through Dispatch's proxy.http (the runner proxies to
// 127.0.0.1:<httpPort>), so it only ever listens on loopback. It owns the instance's MCP stdio client:
//
//	POST /browser  {"commands":"goto https://example.com"}  ->  {"ok":true,"text":"..."} | {"ok":false,"error":"..."}
//	GET  /status                                           ->  BrowserInstance

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"strings"
	"time"
)

type instanceAPI struct {
	srv *http.Server
}

func startInstanceAPI(m *browserManager, p *browserProc) (*instanceAPI, error) {
	mux := http.NewServeMux()
	mux.HandleFunc("/status", func(w http.ResponseWriter, _ *http.Request) {
		m.mu.Lock()
		in := p.inst
		m.mu.Unlock()
		writeJSON(w, http.StatusOK, in)
	})
	mux.HandleFunc("/browser", func(w http.ResponseWriter, req *http.Request) {
		if req.Method != http.MethodPost {
			writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "POST only"})
			return
		}
		var body struct {
			Commands string `json:"commands"`
		}
		raw, _ := io.ReadAll(io.LimitReader(req.Body, 1<<20))
		if err := json.Unmarshal(raw, &body); err != nil || strings.TrimSpace(body.Commands) == "" {
			writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "body must be {\"commands\": \"...\"}"})
			return
		}
		m.mu.Lock()
		state := p.inst.State
		m.mu.Unlock()
		if state != browserRunning {
			writeJSON(w, http.StatusConflict, map[string]any{"ok": false, "state": state, "error": "the browser is not ready (state: " + state + ")"})
			return
		}
		if p.mcp == nil || !p.mcp.alive() {
			writeJSON(w, http.StatusBadGateway, map[string]any{"ok": false, "error": "the Browser MCP server is not running"})
			return
		}
		// One tool call at a time per instance: the browser is a single shared session.
		p.runMu.Lock()
		defer p.runMu.Unlock()
		text, err := p.mcp.browser(req.Context(), body.Commands)
		if err != nil {
			writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": err.Error(), "text": text})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "text": text})
	})

	ln, err := net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", p.inst.HTTPPort))
	if err != nil {
		return nil, fmt.Errorf("instance API port %d: %w", p.inst.HTTPPort, err)
	}
	srv := &http.Server{Handler: mux, ReadHeaderTimeout: 10 * time.Second}
	go func() {
		if err := srv.Serve(ln); err != nil && !errors.Is(err, http.ErrServerClosed) {
			fmt.Println("browsers: instance API:", err)
		}
	}()
	return &instanceAPI{srv: srv}, nil
}

func (a *instanceAPI) Close() {
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	_ = a.srv.Shutdown(ctx)
	_ = a.srv.Close()
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}
