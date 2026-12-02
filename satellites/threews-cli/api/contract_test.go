package contract

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"strings"
	"testing"
)

func TestPinMatchesTheEmbeddedDocument(t *testing.T) {
	t.Parallel()
	var lock struct {
		SHA256 string `json:"sha256"`
		Source string `json:"source"`
	}
	if err := json.Unmarshal(lockDocument, &lock); err != nil {
		t.Fatal(err)
	}
	digest := sha256.Sum256(Document)
	if hex.EncodeToString(digest[:]) != lock.SHA256 {
		t.Fatal("api/openapi.json does not match api/spec.lock.json")
	}
	if lock.Source != "https://three.ws/openapi.json" {
		t.Fatalf("source = %q", lock.Source)
	}
}

func TestEveryCatalogCommandResolves(t *testing.T) {
	t.Parallel()
	spec, commands, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	if len(commands) < 40 {
		t.Fatalf("catalog has only %d commands", len(commands))
	}
	for _, command := range commands {
		entry, ok := spec.Find(command.OperationID)
		if !ok {
			t.Fatalf("%s is not in the contract", command.OperationID)
		}
		if got := strings.Count(entry.Path, "{"); got != len(command.Arguments) {
			t.Fatalf("%s: %d path parameters but %d arguments", command.OperationID, got, len(command.Arguments))
		}
	}
}

func TestAuthModesFollowTheSecurityRequirements(t *testing.T) {
	t.Parallel()
	spec, _, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	want := map[string]AuthMode{
		"agentsList":   AuthRequired,
		"v1SkillsList": AuthNone,
		"healthz":      AuthNone,
		"mcp_call":     AuthOptional,
	}
	for id, mode := range want {
		entry, ok := spec.Find(id)
		if !ok {
			t.Fatalf("%s missing", id)
		}
		if got := spec.Auth(entry.Operation); got != mode {
			t.Errorf("%s auth = %s, want %s", id, got, mode)
		}
	}
}

func TestSpendClassification(t *testing.T) {
	t.Parallel()
	spec, _, risk, err := LoadAll()
	if err != nil {
		t.Fatal(err)
	}
	want := map[string]SpendKind{
		"x402_pump_launch":     SpendOnchain,
		"x402_pay_by_name":     SpendOnchain,
		"x402_token_intel":     SpendPaid,
		"v1_x_openai_chat":     SpendPaid,
		"agentsList":           SpendNone,
		"agentsMessagesSend":   SpendNone,
		"capture_upload_sign":  SpendNone,
		"v1_x_coingecko_price": SpendNone,
	}
	for id, kind := range want {
		entry, _ := spec.Find(id)
		got, _, err := Spend(entry, risk)
		if err != nil {
			t.Fatalf("%s: %v", id, err)
		}
		if got != kind {
			t.Errorf("%s spend = %q, want %q", id, got, kind)
		}
	}
}

func TestNoOperationInThePinLooksLikeAnUnclassifiedSpend(t *testing.T) {
	t.Parallel()
	spec, _, risk, err := LoadAll()
	if err != nil {
		t.Fatal(err)
	}
	for _, entry := range spec.Entries() {
		if _, _, err := Spend(entry, risk); err != nil {
			t.Error(err)
		}
	}
}

func TestSpendGuardRejectsAnUnclassifiedWrite(t *testing.T) {
	t.Parallel()
	entry := Entry{Path: "/api/v1/agents/{id}/withdraw", Method: "POST", Operation: Operation{OperationID: "agentsWithdraw"}}
	if _, _, err := Spend(entry, Risk{}); err == nil || !strings.Contains(err.Error(), "agentsWithdraw") {
		t.Fatalf("err = %v", err)
	}
	reviewed := Risk{ReviewedSafe: []ReviewedSafe{{OperationID: "agentsWithdraw", Reason: "test"}}}
	if _, _, err := Spend(entry, reviewed); err != nil {
		t.Fatalf("reviewed operation still rejected: %v", err)
	}
	listed := Risk{Onchain: map[string]string{"agentsWithdraw": "withdraws funds"}}
	if kind, note, err := Spend(entry, listed); err != nil || kind != SpendOnchain || note == "" {
		t.Fatalf("listed operation = %q %q %v", kind, note, err)
	}
}

func TestInputValidation(t *testing.T) {
	t.Parallel()
	if err := ValidateInput("agentsList", map[string]any{"limit": int64(10)}, nil); err != nil {
		t.Fatalf("valid query rejected: %v", err)
	}
	if err := ValidateInput("agentsList", map[string]any{"limit": int64(1000)}, nil); err == nil {
		t.Fatal("limit above the contract maximum was accepted")
	}
	if err := ValidateInput("agentsList", nil, []byte(`{}`)); err == nil {
		t.Fatal("a body was accepted for a GET operation")
	}
	if err := ValidateInput("agentsCreate", nil, []byte(`not json`)); err == nil {
		t.Fatal("malformed JSON was accepted")
	}
	if err := ValidateInput("nope", nil, nil); err == nil {
		t.Fatal("unknown operation was accepted")
	}
}

func mutate(t *testing.T, change func(root map[string]any)) []byte {
	t.Helper()
	var root map[string]any
	if err := json.Unmarshal(Document, &root); err != nil {
		t.Fatal(err)
	}
	change(root)
	out, err := json.Marshal(root)
	if err != nil {
		t.Fatal(err)
	}
	return out
}

func paths(root map[string]any) map[string]any { return root["paths"].(map[string]any) }

func TestDriftOfThePinAgainstItselfIsEmpty(t *testing.T) {
	t.Parallel()
	drift, err := CheckUpstream(Document)
	if err != nil {
		t.Fatal(err)
	}
	if drift.Breaking() || len(drift.Added) != 0 {
		t.Fatalf("drift = %+v", drift)
	}
}

func TestDriftReportsRemovedAndChangedOperations(t *testing.T) {
	t.Parallel()
	removed := mutate(t, func(root map[string]any) { delete(paths(root), "/api/v1/agents/{id}/export") })
	drift, err := CheckUpstream(removed)
	if err != nil || !contains(drift.Removed, "agentsExport") {
		t.Fatalf("removed drift = %+v, %v", drift, err)
	}
	changed := mutate(t, func(root map[string]any) {
		get := paths(root)["/api/v1/agents"].(map[string]any)["get"].(map[string]any)
		for _, parameter := range get["parameters"].([]any) {
			if schema, ok := parameter.(map[string]any)["schema"].(map[string]any); ok && schema["maximum"] != nil {
				schema["maximum"] = 5
			}
		}
	})
	drift, err = CheckUpstream(changed)
	if err != nil || !drift.Breaking() || !contains(drift.Changed, "agentsList") {
		t.Fatalf("changed drift = %+v, %v", drift, err)
	}
	priced := mutate(t, func(root map[string]any) {
		op := paths(root)["/api/x402/token-intel"].(map[string]any)["get"].(map[string]any)
		op["x-payment-info"].(map[string]any)["price"].(map[string]any)["amount"] = "9.99"
	})
	drift, err = CheckUpstream(priced)
	if err != nil || !contains(drift.Changed, "x402_token_intel") {
		t.Fatalf("price change was not reported: %+v, %v", drift, err)
	}
}

func TestDriftTreatsAddedOperationsAsInformationUnlessTheyLookLikeASpend(t *testing.T) {
	t.Parallel()
	add := func(path, id string) []byte {
		return mutate(t, func(root map[string]any) {
			paths(root)[path] = map[string]any{"post": map[string]any{"operationId": id, "summary": "new", "responses": map[string]any{"200": map[string]any{"description": "ok"}}}}
		})
	}
	drift, err := CheckUpstream(add("/api/v1/widgets", "widgetsCreate"))
	if err != nil || drift.Breaking() || !contains(drift.Added, "widgetsCreate") {
		t.Fatalf("benign addition = %+v, %v", drift, err)
	}
	if _, err := CheckUpstream(add("/api/v1/agents/{id}/withdraw", "agentsWithdraw")); err == nil || !strings.Contains(err.Error(), "agentsWithdraw") {
		t.Fatalf("a new spend-looking operation was not flagged: %v", err)
	}
}

func TestLoadRejectsATamperedPin(t *testing.T) {
	original := Document
	defer func() { Document = original }()
	Document = bytes.Replace(Document, []byte("three.ws API"), []byte("other API"), 1)
	if _, _, err := Load(); err == nil {
		t.Fatal("Load accepted a document that does not match the lock")
	}
}

func contains(values []string, want string) bool {
	for _, value := range values {
		if strings.HasPrefix(value, want) {
			return true
		}
	}
	return false
}
