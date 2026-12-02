// Package contract loads the pinned three.ws OpenAPI document, the reviewed
// command catalog and the risk rules that decide which operations need an
// explicit confirmation before they can spend money.
package contract

import (
	"bytes"
	"crypto/sha256"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"regexp"
	"slices"
	"sort"
	"strings"

	"github.com/nirholas/threews-cli/internal/jsonwire"

	"gopkg.in/yaml.v3"
)

// Document is the pinned OpenAPI document, byte for byte as three.ws served it.
//
//go:embed openapi.json
var Document []byte

//go:embed catalog.yaml
var catalogDocument []byte

//go:embed spec.lock.json
var lockDocument []byte

// Command is one curated, human-named command mapped to an operation. Every
// operation in the contract is also reachable through `threews api call`.
type Command struct {
	OperationID  string   `yaml:"operation_id"`
	Group        string   `yaml:"group"`
	Name         string   `yaml:"command"`
	Arguments    []string `yaml:"arguments"`
	FileRequired bool     `yaml:"file_required"`
}

// Risk holds the reviewed spend rules from catalog.yaml.
type Risk struct {
	// Onchain names operations that launch coins, send funds, sign or swap, with
	// a plain-language description shown in the confirmation preview.
	Onchain map[string]string `yaml:"onchain"`
	// ReviewedSafe lists operations whose names look like a spend but are not.
	ReviewedSafe []ReviewedSafe `yaml:"reviewed_safe"`
}

// ReviewedSafe is a reviewed exception to the spend-keyword guard.
type ReviewedSafe struct {
	OperationID string `yaml:"operation_id"`
	Reason      string `yaml:"reason"`
}

type Parameter struct {
	Ref      string         `json:"$ref"`
	Name     string         `json:"name"`
	In       string         `json:"in"`
	Required bool           `json:"required"`
	Schema   map[string]any `json:"schema"`
	Raw      map[string]any `json:"-"`
}

func (p *Parameter) UnmarshalJSON(data []byte) error {
	type plain Parameter
	if err := jsonwire.Decode(data, (*plain)(p)); err != nil {
		return err
	}
	return jsonwire.Decode(data, &p.Raw)
}

type PathItem struct {
	Ref        string
	Parameters []Parameter
	Servers    *[]map[string]any
	Operations map[string]Operation
}

func (p *PathItem) UnmarshalJSON(data []byte) error {
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(data, &fields); err != nil {
		return err
	}
	if ref, exists := fields["$ref"]; exists {
		if err := json.Unmarshal(ref, &p.Ref); err != nil {
			return err
		}
	}
	p.Operations = map[string]Operation{}
	if parameters, exists := fields["parameters"]; exists {
		if err := json.Unmarshal(parameters, &p.Parameters); err != nil {
			return err
		}
	}
	if servers, exists := fields["servers"]; exists {
		if err := jsonwire.Decode(servers, &p.Servers); err != nil {
			return err
		}
	}
	for _, method := range []string{"get", "put", "post", "delete", "options", "head", "patch", "trace"} {
		if value, exists := fields[method]; exists {
			var operation Operation
			if err := json.Unmarshal(value, &operation); err != nil {
				return err
			}
			p.Operations[method] = operation
		}
	}
	return nil
}

// Payment is the x-payment-info extension three.ws puts on paid endpoints.
type Payment struct {
	Price struct {
		Mode     string `json:"mode"`
		Currency string `json:"currency"`
		Amount   string `json:"amount"`
		Min      string `json:"min"`
		Max      string `json:"max"`
	} `json:"price"`
	Note string `json:"note"`
}

type Operation struct {
	OperationID string                 `json:"operationId"`
	Summary     string                 `json:"summary"`
	Tags        []string               `json:"tags"`
	Parameters  []Parameter            `json:"parameters"`
	Security    *[]SecurityRequirement `json:"security"`
	Servers     *[]map[string]any      `json:"servers"`
	Scope       string                 `json:"x-required-scope"`
	Payment     *Payment               `json:"x-payment-info"`
	RequestBody struct {
		Required bool `json:"required"`
		Content  map[string]struct {
			Schema map[string]any `json:"schema"`
		} `json:"content"`
	} `json:"requestBody"`
	Raw map[string]any `json:"-"`
}

func (o *Operation) UnmarshalJSON(data []byte) error {
	type plain Operation
	if err := jsonwire.Decode(data, (*plain)(o)); err != nil {
		return err
	}
	return jsonwire.Decode(data, &o.Raw)
}

type SecurityRequirement map[string][]string

type Spec struct {
	Paths      map[string]PathItem   `json:"paths"`
	Security   []SecurityRequirement `json:"security"`
	Servers    []map[string]any      `json:"servers"`
	Components struct {
		Schemas         map[string]map[string]any `json:"schemas"`
		SecuritySchemes map[string]map[string]any `json:"securitySchemes"`
		Parameters      map[string]Parameter      `json:"parameters"`
	} `json:"components"`
}

// Entry is one operation with the route it is served on.
type Entry struct {
	Path      string
	Method    string
	Operation Operation
}

// Load verifies the pin, decodes the document and reads the catalog.
func Load() (Spec, []Command, error) {
	spec, commands, _, err := LoadAll()
	return spec, commands, err
}

// LoadAll is Load plus the risk rules.
func LoadAll() (Spec, []Command, Risk, error) {
	var lock struct {
		SHA256 string `json:"sha256"`
	}
	if err := json.Unmarshal(lockDocument, &lock); err != nil {
		return Spec{}, nil, Risk{}, err
	}
	digest := sha256.Sum256(Document)
	if hex.EncodeToString(digest[:]) != lock.SHA256 {
		return Spec{}, nil, Risk{}, fmt.Errorf("pinned OpenAPI checksum does not match api/spec.lock.json")
	}
	var spec Spec
	if err := jsonwire.Decode(Document, &spec); err != nil {
		return Spec{}, nil, Risk{}, err
	}
	catalog, err := decodeCatalog()
	if err != nil {
		return Spec{}, nil, Risk{}, err
	}
	seen := map[string]bool{}
	for _, command := range catalog.Commands {
		entry, ok := spec.Find(command.OperationID)
		key := command.Group + " " + command.Name
		if !ok || seen[key] {
			return Spec{}, nil, Risk{}, fmt.Errorf("unknown or duplicate catalog command %q", command.OperationID)
		}
		seen[key] = true
		for _, argument := range command.Arguments {
			if !strings.Contains(entry.Path, "{"+argument+"}") {
				return Spec{}, nil, Risk{}, fmt.Errorf("catalog command %q: %q is not a path parameter of %s", command.OperationID, argument, entry.Path)
			}
		}
	}
	for id := range catalog.Risk.Onchain {
		if _, ok := spec.Find(id); !ok {
			return Spec{}, nil, Risk{}, fmt.Errorf("risk rule names unknown operation %q", id)
		}
	}
	return spec, catalog.Commands, catalog.Risk, nil
}

type catalogFile struct {
	Version  int       `yaml:"version"`
	Commands []Command `yaml:"commands"`
	Risk     Risk      `yaml:"risk"`
}

func decodeCatalog() (catalogFile, error) {
	var catalog catalogFile
	decoder := yaml.NewDecoder(bytes.NewReader(catalogDocument))
	decoder.KnownFields(true)
	if err := decoder.Decode(&catalog); err != nil {
		return catalogFile{}, fmt.Errorf("decode command catalog: %w", err)
	}
	if catalog.Version != 1 {
		return catalogFile{}, fmt.Errorf("unsupported command catalog")
	}
	return catalog, nil
}

// Commands returns the curated command list without decoding the OpenAPI
// document, so the CLI starts fast. Load validates the same list against the
// contract; the generator and the tests run that validation.
func Commands() ([]Command, error) {
	catalog, err := decodeCatalog()
	if err != nil {
		return nil, err
	}
	return catalog.Commands, nil
}

// PinInfo describes the pinned OpenAPI document.
type PinInfo struct {
	Source    string `json:"source"`
	Generator string `json:"generator"`
	Pinned    string `json:"pinned"`
	SHA256    string `json:"sha256"`
}

// Pin returns the metadata recorded in api/spec.lock.json.
func Pin() (PinInfo, error) {
	var info PinInfo
	if err := json.Unmarshal(lockDocument, &info); err != nil {
		return PinInfo{}, err
	}
	return info, nil
}

// Entries returns every operation sorted by operation ID.
func (s Spec) Entries() []Entry {
	var entries []Entry
	for path, item := range s.Paths {
		for method, operation := range item.Operations {
			entries = append(entries, Entry{Path: path, Method: strings.ToUpper(method), Operation: s.effective(item, operation)})
		}
	}
	sort.Slice(entries, func(i, j int) bool { return entries[i].Operation.OperationID < entries[j].Operation.OperationID })
	return entries
}

func (s Spec) effective(item PathItem, operation Operation) Operation {
	parameters, ok := s.effectiveParameters(item.Parameters, operation.Parameters)
	if ok {
		operation.Parameters = parameters
	}
	if operation.Servers == nil {
		operation.Servers = item.Servers
		if operation.Servers == nil {
			operation.Servers = &s.Servers
		}
	}
	return operation
}

// Find returns an operation by ID with inherited parameters merged in.
func (s Spec) Find(id string) (Entry, bool) {
	for path, item := range s.Paths {
		for method, operation := range item.Operations {
			if operation.OperationID == id {
				if item.Ref != "" {
					return Entry{}, false
				}
				return Entry{Path: path, Method: strings.ToUpper(method), Operation: s.effective(item, operation)}, true
			}
		}
	}
	return Entry{}, false
}

func (s Spec) effectiveParameters(inherited, declared []Parameter) ([]Parameter, bool) {
	result := []Parameter{}
	positions := map[string]int{}
	for _, parameters := range [][]Parameter{inherited, declared} {
		for _, parameter := range parameters {
			seen := map[string]bool{}
			for parameter.Ref != "" {
				const prefix = "#/components/parameters/"
				if !strings.HasPrefix(parameter.Ref, prefix) || seen[parameter.Ref] {
					return nil, false
				}
				seen[parameter.Ref] = true
				var exists bool
				parameter, exists = s.Components.Parameters[strings.TrimPrefix(parameter.Ref, prefix)]
				if !exists {
					return nil, false
				}
			}
			key := parameter.In + ":" + parameter.Name
			if index, exists := positions[key]; exists {
				result[index] = parameter
			} else {
				positions[key] = len(result)
				result = append(result, parameter)
			}
		}
	}
	return result, true
}

func (s Spec) Resolve(schema map[string]any) map[string]any {
	if ref, ok := schema["$ref"].(string); ok {
		return s.Components.Schemas[strings.TrimPrefix(ref, "#/components/schemas/")]
	}
	return schema
}

// AuthMode says whether an operation wants credentials.
type AuthMode string

const (
	// AuthNone is a public operation: no credential is ever sent.
	AuthNone AuthMode = "none"
	// AuthOptional accepts an anonymous call and a signed one.
	AuthOptional AuthMode = "optional"
	// AuthRequired needs an API key or bearer token.
	AuthRequired AuthMode = "required"
)

// Auth derives the mode from the operation's effective security requirements.
func (s Spec) Auth(operation Operation) AuthMode {
	requirements := s.effectiveSecurity(operation)
	if len(requirements) == 0 {
		return AuthNone
	}
	for _, requirement := range requirements {
		if len(requirement) == 0 {
			return AuthOptional
		}
	}
	return AuthRequired
}

// SpendKind classifies how an operation can spend money.
type SpendKind string

const (
	SpendNone SpendKind = ""
	// SpendPaid is an x402 pay-per-call endpoint.
	SpendPaid SpendKind = "paid"
	// SpendOnchain launches coins, sends funds, signs, swaps or mints.
	SpendOnchain SpendKind = "onchain"
)

var spendWords = regexp.MustCompile(`(?i)(launch|mint|swap|bridge|cross-chain|cross_chain|transfer|send|sign|pay|spend|purchase|tip|order|withdraw|trade|buy|sell)`)

// Spend classifies one operation. Paid endpoints carry x-payment-info; the
// catalog adds the reviewed on-chain kinds. A write whose name looks like a
// spend but is neither paid, listed, nor reviewed safe is a contract error, so
// a new endpoint cannot slip past the confirmation gate unnoticed.
func Spend(entry Entry, risk Risk) (SpendKind, string, error) {
	id := entry.Operation.OperationID
	if reason, ok := risk.Onchain[id]; ok {
		return SpendOnchain, reason, nil
	}
	if entry.Operation.Payment != nil {
		return SpendPaid, "pays for this call over x402", nil
	}
	if spendWords.MatchString(id) || spendWords.MatchString(entry.Path) {
		if slices.ContainsFunc(risk.ReviewedSafe, func(r ReviewedSafe) bool { return r.OperationID == id }) {
			return SpendNone, "", nil
		}
		if entry.Method == "GET" || entry.Method == "DELETE" {
			return SpendNone, "", nil
		}
		return SpendNone, "", fmt.Errorf("operation %s (%s %s) looks like a spend but is not classified; add it to risk.onchain or risk.reviewed_safe in api/catalog.yaml", id, entry.Method, entry.Path)
	}
	return SpendNone, "", nil
}
