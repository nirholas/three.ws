package credential

import (
	"errors"
	"fmt"
	"os"
	"strings"
	"unicode"

	"github.com/zalando/go-keyring"
)

const (
	// ServiceName is the keychain service the CLI stores API keys under.
	ServiceName = "ws.three.cli"
	// EnvironmentToken overrides any stored key for one process.
	EnvironmentToken = "THREE_WS_API_KEY"
)

var ErrNotFound = errors.New("credential not found")

// Credential is one three.ws API key (sk_live_ or sk_test_) or OAuth bearer
// token. The CLI only ever sends it as `Authorization: Bearer <value>`.
type Credential struct {
	Value string
}

type Store interface {
	Get(profile string) (Credential, error)
	Set(profile string, credential Credential) error
	Delete(profile string) error
}

type KeyringStore struct{}

func (KeyringStore) Get(profile string) (Credential, error) {
	value, err := keyring.Get(ServiceName, profile)
	if errors.Is(err, keyring.ErrNotFound) {
		return Credential{}, ErrNotFound
	}
	if err != nil {
		return Credential{}, fmt.Errorf("read operating-system credential store (set %s instead): %w", EnvironmentToken, err)
	}
	return Parse(value)
}

func (KeyringStore) Set(profile string, credential Credential) error {
	if _, err := Parse(credential.Value); err != nil {
		return err
	}
	if err := keyring.Set(ServiceName, profile, credential.Value); err != nil {
		return fmt.Errorf("write operating-system credential store (set %s instead): %w", EnvironmentToken, err)
	}
	return nil
}

func (KeyringStore) Delete(profile string) error {
	err := keyring.Delete(ServiceName, profile)
	if errors.Is(err, keyring.ErrNotFound) {
		return ErrNotFound
	}
	if err != nil {
		return fmt.Errorf("delete operating-system credential: %w", err)
	}
	return nil
}

// Resolve returns THREE_WS_API_KEY when set, otherwise the profile's stored
// key. The second result names where the credential came from.
func Resolve(store Store, profile string) (Credential, string, error) {
	if value := os.Getenv(EnvironmentToken); value != "" {
		credential, err := Parse(value)
		if err != nil {
			return Credential{}, "", fmt.Errorf("%s: %w", EnvironmentToken, err)
		}
		return credential, "environment", nil
	}
	credential, err := store.Get(profile)
	if err != nil {
		return Credential{}, "", err
	}
	return credential, "keyring", nil
}

// Parse validates the shape of a credential without judging whether the
// server will accept it.
func Parse(value string) (Credential, error) {
	if value == "" {
		return Credential{}, errors.New("credential is empty")
	}
	if value != strings.TrimSpace(value) {
		return Credential{}, errors.New("credential must not contain surrounding whitespace")
	}
	if len(value) < 16 || len(value) > 2048 {
		return Credential{}, errors.New("credential length is invalid")
	}
	if strings.ContainsFunc(value, isUnsafeRune) {
		return Credential{}, errors.New("credential must not contain whitespace or control characters")
	}
	return Credential{Value: value}, nil
}

func isUnsafeRune(r rune) bool {
	return unicode.IsSpace(r) || unicode.IsControl(r)
}
