package app

import (
	"bytes"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/nirholas/threews-cli/internal/api"
	"github.com/nirholas/threews-cli/internal/config"
	"github.com/nirholas/threews-cli/internal/credential"
)

const testKey = "sk_test_abcdefghijklmnopqrstuvwx"

type memorySecrets struct {
	mu     sync.Mutex
	values map[string]credential.Credential
}

func (m *memorySecrets) Get(profile string) (credential.Credential, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	value, ok := m.values[profile]
	if !ok {
		return credential.Credential{}, credential.ErrNotFound
	}
	return value, nil
}

func (m *memorySecrets) Set(profile string, value credential.Credential) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.values == nil {
		m.values = map[string]credential.Credential{}
	}
	m.values[profile] = value
	return nil
}

func (m *memorySecrets) Delete(profile string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if _, ok := m.values[profile]; !ok {
		return credential.ErrNotFound
	}
	delete(m.values, profile)
	return nil
}

type seen struct {
	Method, Path, Query, Auth, Body string
}

type recorder struct {
	mu       sync.Mutex
	requests []seen
}

func (r *recorder) all() []seen {
	r.mu.Lock()
	defer r.mu.Unlock()
	return append([]seen(nil), r.requests...)
}

// server answers like three.ws: a data envelope on success and the error
// envelope for a key it does not know.
func server(t *testing.T) (*httptest.Server, *recorder) {
	t.Helper()
	rec := &recorder{}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		rec.mu.Lock()
		rec.requests = append(rec.requests, seen{r.Method, r.URL.Path, r.URL.RawQuery, r.Header.Get("Authorization"), string(body)})
		rec.mu.Unlock()
		w.Header().Set("Content-Type", "application/json")
		if strings.HasPrefix(r.URL.Path, "/api/v1/") && r.Header.Get("Authorization") != "Bearer "+testKey {
			w.WriteHeader(http.StatusUnauthorized)
			io.WriteString(w, `{"error":{"code":"unauthorized","message":"invalid api key"},"meta":{"requestId":"req_1"}}`)
			return
		}
		switch r.URL.Path {
		case "/api/v1/me":
			io.WriteString(w, `{"data":{"id":"usr_1","email":"qa@example.com"}}`)
		case "/api/v1/agents":
			if r.URL.Query().Get("cursor") == "" {
				io.WriteString(w, `{"data":[{"id":"agt_1"}],"meta":{"hasMore":true,"nextCursor":"c2"}}`)
				return
			}
			io.WriteString(w, `{"data":[{"id":"agt_2"}],"meta":{"hasMore":false}}`)
		case "/api/healthz":
			io.WriteString(w, `{"ok":true}`)
		default:
			io.WriteString(w, `{"data":{}}`)
		}
	}))
	t.Cleanup(srv.Close)
	return srv, rec
}

type harness struct {
	secrets *memorySecrets
	cfgPath string
	stdin   string
}

func newHarness(t *testing.T) *harness {
	t.Helper()
	t.Setenv(credential.EnvironmentToken, "")
	t.Setenv(envAPIURL, "")
	t.Setenv(envProfile, "")
	return &harness{secrets: &memorySecrets{}, cfgPath: filepath.Join(t.TempDir(), "config.yaml")}
}

func (h *harness) run(args ...string) (string, string, int) {
	var out, errOut bytes.Buffer
	code := Run(Options{
		In:      strings.NewReader(h.stdin),
		Out:     &out,
		Err:     &errOut,
		Version: "test",
		Config:  &config.FileStore{Path: h.cfgPath},
		Secrets: h.secrets,
	}, args)
	return out.String(), errOut.String(), code
}

func TestHealthNeedsNoKeyAndSendsNone(t *testing.T) {
	srv, rec := server(t)
	h := newHarness(t)
	out, _, code := h.run("--api-url", srv.URL, "health", "check")
	if code != 0 || !strings.Contains(out, `"ok"`) {
		t.Fatalf("code %d out %q", code, out)
	}
	requests := rec.all()
	if len(requests) != 1 || requests[0].Auth != "" {
		t.Fatalf("requests = %+v, want one without Authorization", requests)
	}
}

func TestEnvironmentKeyAuthenticatesAndWrongKeyExitsAuth(t *testing.T) {
	srv, rec := server(t)
	h := newHarness(t)
	t.Setenv(credential.EnvironmentToken, testKey)
	out, _, code := h.run("--api-url", srv.URL, "-o", "json", "agents", "list")
	if code != 0 || !strings.Contains(out, "agt_1") {
		t.Fatalf("code %d out %q", code, out)
	}
	if got := rec.all()[0].Auth; got != "Bearer "+testKey {
		t.Fatalf("Authorization = %q", got)
	}

	t.Setenv(credential.EnvironmentToken, "sk_test_wrongwrongwrongwrong1")
	_, errOut, code := h.run("--api-url", srv.URL, "agents", "list")
	if code != api.ExitAuth {
		t.Fatalf("code %d, want %d (stderr %q)", code, api.ExitAuth, errOut)
	}
	if !strings.Contains(errOut, "invalid api key") || strings.Contains(errOut, "wrongwrong") {
		t.Fatalf("stderr %q must explain the error and never echo the key", errOut)
	}
}

func TestPaginationFollowsEveryPage(t *testing.T) {
	srv, rec := server(t)
	h := newHarness(t)
	t.Setenv(credential.EnvironmentToken, testKey)
	out, _, code := h.run("--api-url", srv.URL, "-o", "json", "agents", "list", "--all")
	if code != 0 || !strings.Contains(out, "agt_1") || !strings.Contains(out, "agt_2") {
		t.Fatalf("code %d out %q", code, out)
	}
	if n := len(rec.all()); n != 2 {
		t.Fatalf("%d requests, want 2 pages", n)
	}
}

func TestSpendOperationNeedsYesAndSendsNothingWithout(t *testing.T) {
	srv, rec := server(t)
	h := newHarness(t)
	t.Setenv(credential.EnvironmentToken, testKey)
	_, errOut, code := h.run("--api-url", srv.URL, "api", "call", "x402_pump_launch", "--data", `{"name":"Probe","symbol":"PRB"}`)
	if code != api.ExitUsage {
		t.Fatalf("code %d, want usage exit; stderr %q", code, errOut)
	}
	if !strings.Contains(errOut, "--yes") || !strings.Contains(errOut, "Probe") {
		t.Fatalf("stderr %q must show the request and ask for --yes", errOut)
	}
	if n := len(rec.all()); n != 0 {
		t.Fatalf("%d requests left the machine without --yes", n)
	}
}

func TestSpendDryRunPrintsAndSendsNothing(t *testing.T) {
	srv, rec := server(t)
	h := newHarness(t)
	t.Setenv(credential.EnvironmentToken, testKey)
	out, _, code := h.run("--api-url", srv.URL, "api", "call", "x402_pump_launch", "--dry-run", "--data", `{"name":"Probe","symbol":"PRB"}`)
	if code != 0 || !strings.Contains(out, "dry run: nothing was sent") {
		t.Fatalf("code %d out %q", code, out)
	}
	if n := len(rec.all()); n != 0 {
		t.Fatalf("%d requests during a dry run", n)
	}
}

func TestSpendWithYesSendsAfterPreview(t *testing.T) {
	srv, rec := server(t)
	h := newHarness(t)
	t.Setenv(credential.EnvironmentToken, testKey)
	_, errOut, code := h.run("--api-url", srv.URL, "--yes", "api", "call", "x402_pump_launch", "--data", `{"name":"Probe","symbol":"PRB"}`)
	if code != 0 {
		t.Fatalf("code %d stderr %q", code, errOut)
	}
	if !strings.Contains(errOut, "can spend money") {
		t.Fatalf("stderr %q must preview the spend", errOut)
	}
	if n := len(rec.all()); n != 1 {
		t.Fatalf("%d requests, want 1", n)
	}
}

func TestStoredKeyIsNeverSentToAnotherOrigin(t *testing.T) {
	srv, rec := server(t)
	h := newHarness(t)
	if err := h.secrets.Set(config.DefaultProfileName, credential.Credential{Value: testKey}); err != nil {
		t.Fatal(err)
	}
	// --api-url points the default profile at a different origin than its own.
	_, _, code := h.run("--api-url", srv.URL, "agents", "list")
	if code != api.ExitAuth {
		t.Fatalf("code %d, want auth failure because no key may travel to %s", code, srv.URL)
	}
	for _, request := range rec.all() {
		if request.Auth != "" {
			t.Fatalf("stored key leaked to another origin: %+v", request)
		}
	}
}

func TestLoginStoresVerifiedKeyAndLogoutRemovesIt(t *testing.T) {
	srv, _ := server(t)
	h := newHarness(t)
	if _, _, code := h.run("profile", "add", "local", "--api-url", srv.URL); code != 0 {
		t.Fatal("profile add failed")
	}
	h.stdin = testKey + "\n"
	out, errOut, code := h.run("--profile", "local", "auth", "login")
	if code != 0 {
		t.Fatalf("login code %d stderr %q", code, errOut)
	}
	if strings.Contains(out+errOut, testKey) {
		t.Fatal("login printed the key")
	}
	if _, err := h.secrets.Get("local"); err != nil {
		t.Fatalf("key not stored: %v", err)
	}
	out, _, code = h.run("--profile", "local", "-o", "json", "auth", "status")
	if code != 0 || !strings.Contains(out, "usr_1") || strings.Contains(out, testKey) {
		t.Fatalf("status code %d out %q", code, out)
	}
	if _, _, code = h.run("--profile", "local", "auth", "logout"); code != 0 {
		t.Fatal("logout failed")
	}
	if _, err := h.secrets.Get("local"); !errors.Is(err, credential.ErrNotFound) {
		t.Fatalf("key still stored: %v", err)
	}
	if _, _, code = h.run("--profile", "local", "auth", "status", "--offline"); code != api.ExitAuth {
		t.Fatalf("status after logout code %d, want %d", code, api.ExitAuth)
	}
}

func TestLoginRejectsABadKeyWithoutStoringIt(t *testing.T) {
	srv, _ := server(t)
	h := newHarness(t)
	h.run("profile", "add", "local", "--api-url", srv.URL)
	h.stdin = "sk_test_wrongwrongwrongwrong1\n"
	_, _, code := h.run("--profile", "local", "auth", "login")
	if code != api.ExitAuth {
		t.Fatalf("code %d, want %d", code, api.ExitAuth)
	}
	if _, err := h.secrets.Get("local"); !errors.Is(err, credential.ErrNotFound) {
		t.Fatalf("a rejected key was stored: %v", err)
	}
}

func TestProfileLifecycle(t *testing.T) {
	h := newHarness(t)
	out, _, code := h.run("profile", "list")
	if code != 0 || !strings.Contains(out, config.DefaultAPIURL) {
		t.Fatalf("code %d out %q", code, out)
	}
	if _, _, code = h.run("profile", "add", "staging", "--api-url", "https://staging.example.com"); code != 0 {
		t.Fatal("add failed")
	}
	if _, _, code = h.run("profile", "add", "staging", "--api-url", "https://staging.example.com"); code != api.ExitUsage {
		t.Fatalf("duplicate add code %d", code)
	}
	if _, _, code = h.run("profile", "add", "plain", "--api-url", "http://staging.example.com"); code != api.ExitUsage {
		t.Fatalf("plain http to a remote host code %d, want usage", code)
	}
	if _, _, code = h.run("profile", "use", "staging"); code != 0 {
		t.Fatal("use failed")
	}
	if _, _, code = h.run("profile", "remove", "staging"); code != api.ExitUsage {
		t.Fatalf("removing the current profile code %d", code)
	}
	h.run("profile", "use", config.DefaultProfileName)
	if _, _, code = h.run("profile", "remove", "staging"); code != 0 {
		t.Fatal("remove failed")
	}
	if _, err := os.Stat(h.cfgPath); err != nil {
		t.Fatalf("config not written: %v", err)
	}
}

func TestContractCheckFileReportsNoDriftAndDetectsRemoval(t *testing.T) {
	h := newHarness(t)
	pinned, err := os.ReadFile(filepath.Join("..", "..", "api", "openapi.json"))
	if err != nil {
		t.Fatal(err)
	}
	same := filepath.Join(t.TempDir(), "same.json")
	if err := os.WriteFile(same, pinned, 0o600); err != nil {
		t.Fatal(err)
	}
	out, errOut, code := h.run("contract", "check", "--file", same)
	if code != 0 || !strings.Contains(out, "no drift") {
		t.Fatalf("code %d out %q err %q", code, out, errOut)
	}
	trimmed := filepath.Join(t.TempDir(), "trimmed.json")
	if err := os.WriteFile(trimmed, []byte(`{"openapi":"3.1.0","info":{"title":"x","version":"1"},"paths":{}}`), 0o600); err != nil {
		t.Fatal(err)
	}
	out, _, code = h.run("contract", "check", "--file", trimmed)
	if code == 0 || !strings.Contains(out, "removed") {
		t.Fatalf("code %d out %q, want a breaking drift", code, out)
	}
}

func TestContractCheckFetchesTheLiveDocument(t *testing.T) {
	pinned, err := os.ReadFile(filepath.Join("..", "..", "api", "openapi.json"))
	if err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/openapi.json" {
			http.NotFound(w, r)
			return
		}
		w.Write(pinned)
	}))
	defer srv.Close()
	h := newHarness(t)
	out, _, code := h.run("--api-url", srv.URL, "contract", "check")
	if code != 0 || !strings.Contains(out, "no drift") {
		t.Fatalf("code %d out %q", code, out)
	}
}

func TestUnknownOperationAndFlagsAreUsageErrors(t *testing.T) {
	h := newHarness(t)
	if _, _, code := h.run("api", "describe", "nope"); code != api.ExitUsage {
		t.Fatalf("code %d", code)
	}
	if _, _, code := h.run("agents", "list", "--bogus"); code != api.ExitUsage {
		t.Fatalf("code %d", code)
	}
}
