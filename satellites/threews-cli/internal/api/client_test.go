package api

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/nirholas/threews-cli/internal/credential"
)

const testKey = "sk_test_0123456789abcdef0123456789abcdef"

func op(t *testing.T, id string) Operation {
	t.Helper()
	operation, ok := Lookup(id)
	if !ok {
		t.Fatalf("operation %s is not in the pinned contract", id)
	}
	return operation
}

func newTestClient(server *httptest.Server, withKey bool) *Client {
	var cred *credential.Credential
	if withKey {
		cred = &credential.Credential{Value: testKey}
	}
	client := NewClient(server.URL, cred, "threews-cli/test")
	client.Sleep = func(context.Context, time.Duration) error { return nil }
	return client
}

func TestBearerSentOnlyWhenTheOperationUsesAuth(t *testing.T) {
	t.Parallel()
	var seen atomic.Value
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		seen.Store(r.Header.Get("Authorization"))
		w.Write([]byte(`{"data":[],"meta":{}}`))
	}))
	defer server.Close()
	client := newTestClient(server, true)

	if _, err := client.Do(context.Background(), op(t, "agentsList"), Request{}); err != nil {
		t.Fatal(err)
	}
	if got := seen.Load(); got != "Bearer "+testKey {
		t.Fatalf("agentsList Authorization = %q", got)
	}
	if _, err := client.Do(context.Background(), op(t, "v1SkillsList"), Request{}); err != nil {
		t.Fatal(err)
	}
	if got := seen.Load(); got != "" {
		t.Fatalf("public operation leaked Authorization = %q", got)
	}
}

func TestRequiredAuthWithoutCredentialFailsBeforeAnyRequest(t *testing.T) {
	t.Parallel()
	var calls atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { calls.Add(1) }))
	defer server.Close()
	_, err := newTestClient(server, false).Do(context.Background(), op(t, "agentsList"), Request{})
	if ExitCode(err) != ExitAuth || calls.Load() != 0 {
		t.Fatalf("err = %v, exit = %d, calls = %d", err, ExitCode(err), calls.Load())
	}
}

func TestErrorEnvelopeIsMappedAndRedacted(t *testing.T) {
	t.Parallel()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusUnauthorized)
		w.Write([]byte(`{"error":{"code":"invalid_token","message":"key ` + testKey + ` was rejected","details":{"hint":"x"}},"meta":{"requestId":"req_123"}}`))
	}))
	defer server.Close()
	_, err := newTestClient(server, true).Do(context.Background(), op(t, "agentsList"), Request{})
	var apiErr *Error
	if !errors.As(err, &apiErr) {
		t.Fatalf("err = %v", err)
	}
	if apiErr.Status != 401 || apiErr.Code != "invalid_token" || apiErr.RequestID != "req_123" {
		t.Fatalf("mapped error = %+v", apiErr)
	}
	if strings.Contains(err.Error(), testKey) {
		t.Fatalf("error leaks the key: %v", err)
	}
	if ExitCode(err) != ExitAuth || Hint(err) == "" {
		t.Fatalf("exit = %d, hint = %q", ExitCode(err), Hint(err))
	}
}

func TestNonEnvelopeErrorBodyIsTruncatedAndRedacted(t *testing.T) {
	t.Parallel()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusBadGateway)
		w.Write([]byte(strings.Repeat("x", 500) + testKey))
	}))
	defer server.Close()
	client := newTestClient(server, true)
	client.Sleep = func(context.Context, time.Duration) error { return nil }
	_, err := client.Do(context.Background(), op(t, "agentsList"), Request{})
	if err == nil || strings.Contains(err.Error(), testKey) || len(err.Error()) > 300 {
		t.Fatalf("err = %v", err)
	}
	if ExitCode(err) != ExitServer {
		t.Fatalf("exit = %d", ExitCode(err))
	}
}

func TestGetRetriesAfterRateLimitButPostDoesNot(t *testing.T) {
	t.Parallel()
	var gets, posts atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodGet {
			if gets.Add(1) < 3 {
				w.Header().Set("Retry-After", "1")
				w.WriteHeader(http.StatusTooManyRequests)
				w.Write([]byte(`{"error":{"code":"rate_limited","message":"slow down"}}`))
				return
			}
			w.Write([]byte(`{"data":[]}`))
			return
		}
		posts.Add(1)
		w.WriteHeader(http.StatusTooManyRequests)
		w.Write([]byte(`{"error":{"code":"rate_limited","message":"slow down"}}`))
	}))
	defer server.Close()
	client := newTestClient(server, true)
	var waits []time.Duration
	client.Sleep = func(_ context.Context, d time.Duration) error { waits = append(waits, d); return nil }

	if _, err := client.Do(context.Background(), op(t, "agentsList"), Request{}); err != nil {
		t.Fatalf("GET did not recover: %v", err)
	}
	if gets.Load() != 3 || len(waits) != 2 || waits[0] != time.Second {
		t.Fatalf("gets = %d, waits = %v", gets.Load(), waits)
	}
	_, err := client.Do(context.Background(), op(t, "agentsCreate"), Request{Body: []byte(`{"name":"x"}`)})
	if ExitCode(err) != ExitRateLimited || posts.Load() != 1 {
		t.Fatalf("POST err = %v, posts = %d", err, posts.Load())
	}
}

func TestRedirectToAnotherOriginIsRefused(t *testing.T) {
	t.Parallel()
	var other atomic.Int32
	elsewhere := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		other.Add(1)
	}))
	defer elsewhere.Close()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, elsewhere.URL, http.StatusFound)
	}))
	defer server.Close()
	_, err := newTestClient(server, true).Do(context.Background(), op(t, "agentsList"), Request{})
	if err == nil || other.Load() != 0 {
		t.Fatalf("err = %v, other origin hits = %d", err, other.Load())
	}
}

func TestPaymentRequiredKeepsTheRequirements(t *testing.T) {
	t.Parallel()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusPaymentRequired)
		w.Write([]byte(`{"x402Version":2,"accepts":[{"scheme":"exact"}]}`))
	}))
	defer server.Close()
	_, err := newTestClient(server, false).Do(context.Background(), op(t, "x402_token_intel"), Request{Query: url.Values{"mint": {"x"}}})
	var apiErr *Error
	if !errors.As(err, &apiErr) || apiErr.Status != 402 || !strings.Contains(string(apiErr.Payment), "x402Version") {
		t.Fatalf("err = %v", err)
	}
	if ExitCode(err) != ExitPayment {
		t.Fatalf("exit = %d", ExitCode(err))
	}
}

func TestContractValidationRejectsBadQueryBeforeSending(t *testing.T) {
	t.Parallel()
	var calls atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { calls.Add(1) }))
	defer server.Close()
	client := newTestClient(server, true)
	for name, query := range map[string]url.Values{
		"limit above maximum": {"limit": {"500"}},
		"limit not a number":  {"limit": {"many"}},
		"unknown parameter":   {"bogus": {"1"}},
	} {
		_, err := client.Do(context.Background(), op(t, "agentsList"), Request{Query: query})
		if ExitCode(err) != ExitUsage {
			t.Fatalf("%s: err = %v", name, err)
		}
	}
	if calls.Load() != 0 {
		t.Fatalf("invalid input reached the server %d times", calls.Load())
	}
}

func TestAllFollowsCursorsAndHonoursTheLimit(t *testing.T) {
	t.Parallel()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Query().Get("cursor") {
		case "":
			w.Write([]byte(`{"data":[{"id":"a"},{"id":"b"}],"meta":{"hasMore":true,"nextCursor":"c1"}}`))
		case "c1":
			w.Write([]byte(`{"data":[{"id":"c"}],"meta":{"hasMore":true,"nextCursor":"c2"}}`))
		default:
			w.Write([]byte(`{"data":[{"id":"d"}],"meta":{"hasMore":false}}`))
		}
	}))
	defer server.Close()
	client := newTestClient(server, true)

	all, err := client.All(context.Background(), op(t, "agentsList"), Request{}, 0)
	if err != nil {
		t.Fatal(err)
	}
	var merged struct {
		Data []struct{ ID string } `json:"data"`
		Meta struct{ Count int }   `json:"meta"`
	}
	if err := json.Unmarshal(all.Body, &merged); err != nil || len(merged.Data) != 4 || merged.Meta.Count != 4 {
		t.Fatalf("merged = %s, %v", all.Body, err)
	}
	capped, err := client.All(context.Background(), op(t, "agentsList"), Request{}, 3)
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(capped.Body, &merged); err != nil || len(merged.Data) != 3 {
		t.Fatalf("capped = %s, %v", capped.Body, err)
	}
	if _, err := client.All(context.Background(), op(t, "agentsGet"), Request{Path: map[string]string{"id": "x"}}, 0); ExitCode(err) != ExitUsage {
		t.Fatalf("All on an unpaginated operation: %v", err)
	}
}

func TestPathParametersAreEscaped(t *testing.T) {
	t.Parallel()
	var got atomic.Value
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got.Store(r.URL.EscapedPath())
		w.Write([]byte(`{"data":{}}`))
	}))
	defer server.Close()
	client := newTestClient(server, true)
	if _, err := client.Do(context.Background(), op(t, "agentsGet"), Request{Path: map[string]string{"id": "a/b c"}}); err != nil {
		t.Fatal(err)
	}
	if got.Load() != "/api/v1/agents/a%2Fb%20c" {
		t.Fatalf("path = %v", got.Load())
	}
	if _, err := client.Do(context.Background(), op(t, "agentsGet"), Request{}); ExitCode(err) != ExitUsage {
		t.Fatalf("missing path parameter: %v", err)
	}
}
