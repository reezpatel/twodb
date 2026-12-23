package main

// Verified pairing (decision D-27). Browser MCP makes a human compare a six-digit code: the AI app's reply says
// "...The code is 970 077", the extension popup says "Code: 970 077", and the human clicks Allow if they match. The runner
// does the same comparison and clicks Allow only on a match, so a program squatting the daemon port cannot get itself paired.

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"time"
)

var (
	// "Click Allow in the Browser MCP extension's popup. The code is 970 077"
	toolCodeRe = regexp.MustCompile(`The code is (\d{3}) ?(\d{3})`)
	// "Code: 970 077" in the popup's text.
	popupCodeRe = regexp.MustCompile(`Code:\s*(\d{3}) ?(\d{3})`)
)

// errNeedsPairing / errPairingMismatch are the two non-fatal outcomes the manager reports as instance states.
var (
	errPairingMismatch = errors.New("the pairing code in the popup does not match the one the daemon reported")
	errNoPairingCode   = errors.New("no pairing code found")
)

// codeFromToolReply extracts the six digits from the daemon's "Click Allow" reply; ok is false when the reply is not one.
func codeFromToolReply(text string) (string, bool) {
	m := toolCodeRe.FindStringSubmatch(text)
	if m == nil {
		return "", false
	}
	return m[1] + m[2], true
}

// codeFromPopupText extracts the six digits from the popup's text.
func codeFromPopupText(text string) (string, bool) {
	m := popupCodeRe.FindStringSubmatch(text)
	if m == nil {
		return "", false
	}
	return m[1] + m[2], true
}

// codesMatch is the whole security check: both sides must show the same non-empty code.
func codesMatch(toolCode, popupCode string) bool {
	return toolCode != "" && toolCode == popupCode
}

// needsPairing reports whether a tool reply is the daemon asking for Allow.
func needsPairing(reply string) bool {
	return strings.Contains(reply, "Click Allow in the Browser MCP extension")
}

// pairViaPopup reads the code from the popup over CDP, compares it with the code from the tool reply, and clicks Allow on a
// match. It returns errPairingMismatch (no click made) when they differ.
func pairViaPopup(ctx context.Context, cdp *cdpClient, extID, toolCode string) error {
	targetID, sid, err := cdp.popupSession(ctx, extID)
	if err != nil {
		return fmt.Errorf("opening the extension popup: %w", err)
	}
	defer func() {
		cctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = cdp.closeTarget(cctx, targetID)
	}()

	// The popup renders asynchronously; wait for its code to appear.
	var popupCode string
	deadline := time.Now().Add(15 * time.Second)
	for time.Now().Before(deadline) {
		raw, err := cdp.evaluate(ctx, sid, "document.body ? document.body.innerText : ''")
		if err == nil {
			var text string
			_ = json.Unmarshal(raw, &text)
			if c, ok := codeFromPopupText(text); ok {
				popupCode = c
				break
			}
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(300 * time.Millisecond):
		}
	}
	if popupCode == "" {
		return errNoPairingCode
	}
	if !codesMatch(toolCode, popupCode) {
		return errPairingMismatch
	}
	// Click the button whose text is exactly "Allow".
	raw, err := cdp.evaluate(ctx, sid, `(() => { const b = [...document.querySelectorAll("button")].find((x) => x.innerText.trim() === "Allow"); if (!b) return false; b.click(); return true; })()`)
	if err != nil {
		return err
	}
	var clicked bool
	_ = json.Unmarshal(raw, &clicked)
	if !clicked {
		return errors.New("the Allow button was not found in the popup")
	}
	return nil
}
