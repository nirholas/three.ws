package contract

import (
	"fmt"
	"net/url"
	"reflect"
	"slices"
	"strings"

	"github.com/nirholas/threews-cli/internal/jsonwire"
)

// Drift is the difference between the pinned contract and a live document.
type Drift struct {
	// Removed lists pinned operations the live document no longer serves.
	Removed []string
	// Changed lists pinned operations whose route, security, parameters, body or
	// payment terms differ from the pin.
	Changed []string
	// Added lists operations the pin does not know yet. They are reported, not
	// failures, because three.ws adds endpoints continually and every
	// operation is already reachable through `threews api call` once the pin is
	// refreshed.
	Added []string
}

// Breaking reports whether the pin is stale in a way that can mislead callers.
func (d Drift) Breaking() bool { return len(d.Removed) > 0 || len(d.Changed) > 0 }

// CheckUpstream compares a live OpenAPI document with the pinned contract for
// every operation, not only the curated commands. It is a reviewed-contract
// drift gate, not a semantic compatibility solver: any change to a pinned wire
// contract requires a deliberate pin refresh. It also fails when an added
// operation looks like a spend but is not classified in the catalog, so a new
// money-moving endpoint cannot appear unguarded.
func CheckUpstream(data []byte) (Drift, error) {
	pinned, _, risk, err := LoadAll()
	if err != nil {
		return Drift{}, err
	}
	var upstream Spec
	if err := jsonwire.Decode(data, &upstream); err != nil {
		return Drift{}, fmt.Errorf("decode upstream OpenAPI: %w", err)
	}
	var oldRoot, newRoot map[string]any
	if err := jsonwire.Decode(Document, &oldRoot); err != nil {
		return Drift{}, err
	}
	if err := jsonwire.Decode(data, &newRoot); err != nil {
		return Drift{}, err
	}
	var drift Drift
	for _, key := range []string{"openapi", "jsonSchemaDialect"} {
		if !reflect.DeepEqual(oldRoot[key], newRoot[key]) {
			drift.Changed = append(drift.Changed, "document:"+key)
		}
	}
	for _, old := range pinned.Entries() {
		id := old.Operation.OperationID
		current, ok := upstream.Find(id)
		if !ok {
			drift.Removed = append(drift.Removed, id)
			continue
		}
		oldPath, oldMethod := pinned.route(id)
		path, method := upstream.route(id)
		if path != oldPath || method != oldMethod {
			drift.Changed = append(drift.Changed, id+" (route)")
			continue
		}
		if err := compatibleSecurity(pinned, upstream, old.Operation, current.Operation); err != nil {
			drift.Changed = append(drift.Changed, id+" ("+err.Error()+")")
			continue
		}
		previous, err := operationSnapshot(oldRoot, old.Operation)
		if err != nil {
			return Drift{}, fmt.Errorf("%s: %w", id, err)
		}
		updated, err := operationSnapshot(newRoot, current.Operation)
		if err != nil {
			return Drift{}, fmt.Errorf("%s: %w", id, err)
		}
		if !reflect.DeepEqual(previous, updated) {
			drift.Changed = append(drift.Changed, id)
		}
	}
	known := map[string]bool{}
	for _, entry := range pinned.Entries() {
		known[entry.Operation.OperationID] = true
	}
	for _, entry := range upstream.Entries() {
		if known[entry.Operation.OperationID] {
			continue
		}
		drift.Added = append(drift.Added, entry.Operation.OperationID)
		if _, _, err := Spend(entry, risk); err != nil {
			return drift, err
		}
	}
	return drift, nil
}

type contractSnapshot struct {
	Operation  map[string]any
	References map[string]any
}

// Compare opaque schema keywords, serialization options, response headers,
// errors, and all owner metadata rather than maintaining a keyword allowlist.
// Traverse the reference graph once; recursive schemas cannot recurse forever.
func operationSnapshot(root map[string]any, operation Operation) (contractSnapshot, error) {
	value := map[string]any{}
	for key, field := range operation.Raw {
		switch key {
		case "parameters", "security", "servers", "summary", "description", "tags", "externalDocs", "responses", "x-codeSamples":
			continue
		}
		value[key] = field
	}
	parameters := map[string]any{}
	for _, parameter := range operation.Parameters {
		parameters[parameter.In+":"+parameter.Name] = parameter.Raw
	}
	value["parameters"] = parameters
	servers := []map[string]any{{"url": "/"}}
	if operation.Servers != nil && len(*operation.Servers) > 0 {
		servers = *operation.Servers
	}
	value["servers"] = servers
	result := contractSnapshot{Operation: value, References: map[string]any{}}
	queue := []string{}
	if err := collectReferences(value, &queue); err != nil {
		return contractSnapshot{}, err
	}
	for len(queue) > 0 {
		ref := queue[0]
		queue = queue[1:]
		if _, visited := result.References[ref]; visited {
			continue
		}
		resolved, err := localReference(root, ref)
		if err != nil {
			return contractSnapshot{}, err
		}
		result.References[ref] = resolved
		if err := collectReferences(resolved, &queue); err != nil {
			return contractSnapshot{}, err
		}
	}
	return result, nil
}

func collectReferences(value any, queue *[]string) error {
	switch value := value.(type) {
	case map[string]any:
		for key, field := range value {
			switch key {
			case "$dynamicRef", "$recursiveRef":
				return fmt.Errorf("unsupported contract reference keyword %s", key)
			case "$ref":
				ref, ok := field.(string)
				if !ok {
					return fmt.Errorf("contract reference must be a string")
				}
				*queue = append(*queue, ref)
			default:
				if err := collectReferences(field, queue); err != nil {
					return err
				}
			}
		}
	case []any:
		for _, field := range value {
			if err := collectReferences(field, queue); err != nil {
				return err
			}
		}
	}
	return nil
}

func localReference(root map[string]any, ref string) (any, error) {
	if !strings.HasPrefix(ref, "#/components/") {
		return nil, fmt.Errorf("unsupported contract reference %q", ref)
	}
	pointer, err := url.PathUnescape(strings.TrimPrefix(ref, "#/"))
	if err != nil {
		return nil, fmt.Errorf("invalid contract reference %q", ref)
	}
	var result any = root
	for _, token := range strings.Split(pointer, "/") {
		token = strings.ReplaceAll(strings.ReplaceAll(token, "~1", "/"), "~0", "~")
		object, ok := result.(map[string]any)
		if !ok {
			return nil, fmt.Errorf("unresolved contract reference %q", ref)
		}
		result, ok = object[token]
		if !ok || result == nil {
			return nil, fmt.Errorf("unresolved contract reference %q", ref)
		}
	}
	return result, nil
}

func (s Spec) effectiveSecurity(operation Operation) []SecurityRequirement {
	if operation.Security != nil {
		return *operation.Security
	}
	return s.Security
}

func compatibleSecurity(oldSpec, newSpec Spec, old, current Operation) error {
	previous := normalizedSecurity(oldSpec.effectiveSecurity(old))
	updated := normalizedSecurity(newSpec.effectiveSecurity(current))
	if len(previous) != len(updated) {
		return fmt.Errorf("upstream changed authentication alternatives")
	}
	for _, requirement := range previous {
		if !slices.ContainsFunc(updated, func(value SecurityRequirement) bool {
			return reflect.DeepEqual(requirement, value)
		}) {
			return fmt.Errorf("upstream changed authentication requirements")
		}
		for name := range requirement {
			oldScheme, err := oldSpec.securityScheme(name, map[string]bool{})
			if err != nil {
				return err
			}
			newScheme, err := newSpec.securityScheme(name, map[string]bool{})
			if err != nil {
				return err
			}
			if !reflect.DeepEqual(oldScheme, newScheme) {
				return fmt.Errorf("upstream changed authentication scheme %s", name)
			}
		}
	}
	return nil
}

// Alternative order and scope order do not change OpenAPI authorization.
func normalizedSecurity(requirements []SecurityRequirement) []SecurityRequirement {
	result := []SecurityRequirement{}
	for _, requirement := range requirements {
		value := SecurityRequirement{}
		for name, scopes := range requirement {
			ordered := append([]string{}, scopes...)
			slices.Sort(ordered)
			value[name] = slices.Compact(ordered)
		}
		if !slices.ContainsFunc(result, func(existing SecurityRequirement) bool {
			return reflect.DeepEqual(existing, value)
		}) {
			result = append(result, value)
		}
	}
	return result
}

func (s Spec) securityScheme(name string, seen map[string]bool) (map[string]any, error) {
	scheme, exists := s.Components.SecuritySchemes[name]
	if !exists || seen[name] {
		return nil, fmt.Errorf("unresolved authentication scheme %s", name)
	}
	ref, isRef := scheme["$ref"].(string)
	if !isRef {
		return scheme, nil
	}
	const prefix = "#/components/securitySchemes/"
	if !strings.HasPrefix(ref, prefix) {
		return nil, fmt.Errorf("unsupported authentication scheme reference %s", name)
	}
	seen[name] = true
	resolved, err := s.securityScheme(strings.TrimPrefix(ref, prefix), seen)
	if err != nil {
		return nil, err
	}
	result := map[string]any{}
	for key, value := range resolved {
		result[key] = value
	}
	for key, value := range scheme {
		if key != "$ref" {
			result[key] = value
		}
	}
	return result, nil
}

func (s Spec) route(id string) (string, string) {
	foundPath, foundMethod := "", ""
	for path, item := range s.Paths {
		for method, op := range item.Operations {
			if op.OperationID == id {
				if foundPath != "" {
					return "", ""
				}
				foundPath, foundMethod = path, method
			}
		}
	}
	return foundPath, foundMethod
}
