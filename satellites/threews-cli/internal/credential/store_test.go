package credential

import (
	"errors"
	"strings"
	"testing"
)

type memoryStore struct {
	value Credential
	err   error
}

func (s *memoryStore) Get(string) (Credential, error) { return s.value, s.err }
func (s *memoryStore) Set(_ string, value Credential) error {
	s.value, s.err = value, nil
	return nil
}
func (s *memoryStore) Delete(string) error { s.err = ErrNotFound; return nil }

func TestParseAcceptsAPIKey(t *testing.T) {
	t.Parallel()
	got, err := Parse("sk_test_0123456789abcdef0123456789abcdef")
	if err != nil || got.Value != "sk_test_0123456789abcdef0123456789abcdef" {
		t.Fatalf("Parse = %#v, %v", got, err)
	}
}

func TestParseRejectsUnsafeValues(t *testing.T) {
	t.Parallel()
	for _, value := range []string{"", "short", " sk_live_leading-space-0123456789", "sk_live_with\nnewline0123456789"} {
		if _, err := Parse(value); err == nil {
			t.Fatalf("Parse(%q) unexpectedly succeeded", value)
		}
	}
}

func TestResolveEnvironmentTakesPrecedence(t *testing.T) {
	t.Setenv(EnvironmentToken, "sk_test_fromenvironment0123456789")
	store := &memoryStore{value: Credential{Value: "sk_test_fromkeyring000000000000"}}
	resolved, source, err := Resolve(store, "default")
	if err != nil {
		t.Fatalf("Resolve: %v", err)
	}
	if source != "environment" || resolved.Value != "sk_test_fromenvironment0123456789" {
		t.Fatalf("Resolve = %#v, %q", resolved, source)
	}
}

func TestResolveRejectsMalformedEnvironment(t *testing.T) {
	t.Setenv(EnvironmentToken, "bad key with spaces")
	if _, _, err := Resolve(&memoryStore{}, "default"); err == nil {
		t.Fatal("malformed THREE_WS_API_KEY was accepted")
	}
}

func TestResolvePropagatesNotFound(t *testing.T) {
	t.Setenv(EnvironmentToken, "")
	_, _, err := Resolve(&memoryStore{err: ErrNotFound}, "default")
	if !errors.Is(err, ErrNotFound) {
		t.Fatalf("Resolve error = %v, want ErrNotFound", err)
	}
}

func TestRedactRemovesKeysAndBearerHeaders(t *testing.T) {
	t.Parallel()
	got := Redact("failed with Bearer sk_live_abcdefghijklmnop and sk_test_zzzzzzzzzzzzzzzz", "other-secret-value")
	for _, leak := range []string{"sk_live_abcdefghijklmnop", "sk_test_zzzzzzzzzzzzzzzz"} {
		if strings.Contains(got, leak) {
			t.Fatalf("Redact leaked %q: %s", leak, got)
		}
	}
}
