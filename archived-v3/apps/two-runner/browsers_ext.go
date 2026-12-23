package main

// Browser MCP extension install. The runner downloads the Chrome Web Store CRX (no browser needed), strips the CRX3 header,
// unzips it, and loads it unpacked. Unpacked extensions get a path-derived ID (the store build has no "key"), so the daemon
// is told that ID via BROWSER_MCP_EXTENSION_IDS.

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// browserMCPStoreID is the Chrome Web Store ID of Browser MCP.
const browserMCPStoreID = "bjfgambnhccakkhmkepdoekmckoijdlc"
const protonPassStoreID = "ghmbeldphafepmbegfdlkpapadhbakde"

const crxURLFmt = "https://clients2.google.com/service/update2/crx?response=redirect&prodversion=140.0.0.0&acceptformat=crx2,crx3&x=id%%3D%s%%26uc"

// unpackedExtensionID computes the ID Chromium assigns to an unpacked extension without a manifest key: the first 16 bytes
// of sha256(absolute path), each nibble mapped to a..p.
func unpackedExtensionID(absPath string) string {
	sum := sha256.Sum256([]byte(absPath))
	var b strings.Builder
	for _, v := range sum[:16] {
		b.WriteByte('a' + (v >> 4))
		b.WriteByte('a' + (v & 0x0f))
	}
	return b.String()
}

// crxZip returns the zip payload of a CRX2 or CRX3 file.
func crxZip(data []byte) ([]byte, error) {
	if len(data) < 12 || string(data[:4]) != "Cr24" {
		return nil, errors.New("not a CRX file")
	}
	switch v := binary.LittleEndian.Uint32(data[4:8]); v {
	case 3:
		hl := int(binary.LittleEndian.Uint32(data[8:12]))
		if 12+hl > len(data) {
			return nil, errors.New("truncated CRX3 header")
		}
		return data[12+hl:], nil
	case 2:
		if len(data) < 16 {
			return nil, errors.New("truncated CRX2 header")
		}
		kl := int(binary.LittleEndian.Uint32(data[8:12]))
		sl := int(binary.LittleEndian.Uint32(data[12:16]))
		if 16+kl+sl > len(data) {
			return nil, errors.New("truncated CRX2 header")
		}
		return data[16+kl+sl:], nil
	default:
		return nil, fmt.Errorf("unsupported CRX version %d", v)
	}
}

// unzipTo extracts a zip into dir, rejecting paths that escape it, and skipping Chrome's _metadata directory (it breaks
// loading unpacked extensions).
func unzipTo(zipData []byte, dir string) error {
	zr, err := zip.NewReader(bytes.NewReader(zipData), int64(len(zipData)))
	if err != nil {
		return err
	}
	root := filepath.Clean(dir) + string(os.PathSeparator)
	for _, f := range zr.File {
		if strings.HasPrefix(f.Name, "_metadata/") {
			continue
		}
		dest := filepath.Join(dir, f.Name)
		if !strings.HasPrefix(dest, root) {
			return fmt.Errorf("zip entry %q escapes the target directory", f.Name)
		}
		if f.FileInfo().IsDir() {
			if err := os.MkdirAll(dest, 0o755); err != nil {
				return err
			}
			continue
		}
		if err := os.MkdirAll(filepath.Dir(dest), 0o755); err != nil {
			return err
		}
		rc, err := f.Open()
		if err != nil {
			return err
		}
		out, err := os.OpenFile(dest, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o644)
		if err != nil {
			rc.Close()
			return err
		}
		_, err = io.Copy(out, io.LimitReader(rc, 64<<20))
		rc.Close()
		if cerr := out.Close(); err == nil {
			err = cerr
		}
		if err != nil {
			return err
		}
	}
	return nil
}

// installExtension makes sure dir holds an unpacked Browser MCP extension, downloading it from url when it does not.
// It is idempotent: a dir with a manifest.json is left alone.
func installExtension(dir, url string) error {
	if _, err := os.Stat(filepath.Join(dir, "manifest.json")); err == nil {
		return nil
	}
	client := &http.Client{Timeout: 60 * time.Second}
	res, err := client.Get(url)
	if err != nil {
		return fmt.Errorf("downloading the extension: %w", err)
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return fmt.Errorf("downloading the extension: HTTP %d", res.StatusCode)
	}
	data, err := io.ReadAll(io.LimitReader(res.Body, 64<<20))
	if err != nil {
		return err
	}
	z, err := crxZip(data)
	if err != nil {
		return err
	}
	tmp := dir + ".tmp"
	_ = os.RemoveAll(tmp)
	if err := os.MkdirAll(tmp, 0o755); err != nil {
		return err
	}
	if err := unzipTo(z, tmp); err != nil {
		_ = os.RemoveAll(tmp)
		return err
	}
	if _, err := os.Stat(filepath.Join(tmp, "manifest.json")); err != nil {
		_ = os.RemoveAll(tmp)
		return errors.New("the downloaded extension has no manifest.json")
	}
	_ = os.RemoveAll(dir)
	return os.Rename(tmp, dir)
}

// installProtonPass installs the official, signed Web Store build. Its manifest
// has a stable public key, so loading it unpacked preserves the standard Proton
// Pass extension ID (unlike Browser MCP, whose ID is derived from its path).
func installProtonPass(ctx context.Context, stateDir string) (string, error) {
	dir := filepath.Join(stateDir, "ext", protonPassStoreID)
	abs, err := filepath.Abs(dir)
	if err != nil {
		return "", err
	}
	if _, err := os.Stat(filepath.Join(abs, "manifest.json")); err == nil {
		return abs, nil
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, protonPassDownloadURL(), nil)
	if err != nil {
		return "", err
	}
	res, err := (&http.Client{Timeout: 90 * time.Second}).Do(req)
	if err != nil {
		return "", fmt.Errorf("downloading Proton Pass: %w", err)
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return "", fmt.Errorf("downloading Proton Pass: HTTP %d", res.StatusCode)
	}
	data, err := io.ReadAll(io.LimitReader(res.Body, 64<<20))
	if err != nil {
		return "", err
	}
	zipped, err := crxZip(data)
	if err != nil {
		return "", fmt.Errorf("unpacking Proton Pass: %w", err)
	}
	tmp := abs + ".tmp"
	_ = os.RemoveAll(tmp)
	if err := os.MkdirAll(tmp, 0o755); err != nil {
		return "", err
	}
	if err := unzipTo(zipped, tmp); err != nil {
		_ = os.RemoveAll(tmp)
		return "", err
	}
	raw, err := os.ReadFile(filepath.Join(tmp, "manifest.json"))
	if err != nil {
		_ = os.RemoveAll(tmp)
		return "", err
	}
	var manifest struct {
		Name string `json:"name"`
		Key  string `json:"key"`
	}
	if err := json.Unmarshal(raw, &manifest); err != nil || manifest.Key == "" || !strings.Contains(manifest.Name, "Proton Pass") {
		_ = os.RemoveAll(tmp)
		return "", errors.New("the downloaded extension is not the signed Proton Pass package")
	}
	_ = os.RemoveAll(abs)
	if err := os.Rename(tmp, abs); err != nil {
		return "", err
	}
	return abs, nil
}

// Overridden in tests; production always downloads the official Web Store CRX.
var protonPassDownloadURL = func() string { return fmt.Sprintf(crxURLFmt, protonPassStoreID) }
