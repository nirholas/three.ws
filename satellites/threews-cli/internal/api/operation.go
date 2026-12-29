// Package api turns a pinned three.ws operation into one authenticated HTTP
// call and maps the response, including three.ws error envelopes, into typed
// results. operations.gen.go is generated from api/openapi.json by
// tools/generate; do not edit it by hand.
package api

import (
	"sort"
	"strings"

	contract "github.com/nirholas/threews-cli/api"
)

// QueryParam is one declared query parameter of an operation.
type QueryParam struct {
	Name     string
	Type     string
	Required bool
}

// Operation is the generated description of one three.ws REST operation.
type Operation struct {
	ID         string
	Method     string
	Path       string
	Summary    string
	Tag        string
	Auth       contract.AuthMode
	Scope      string
	PathParams []string
	Query      []QueryParam
	HasBody    bool
	Paginated  bool
	Spend      contract.SpendKind
	SpendNote  string
	Price      string
}

// Lookup returns an operation by its operationId.
func Lookup(id string) (Operation, bool) {
	for _, operation := range Operations {
		if operation.ID == id {
			return operation, true
		}
	}
	return Operation{}, false
}

// Search returns operations whose ID, path, summary or tag contains every word
// of the query, sorted by ID. An empty query returns all of them.
func Search(query string) []Operation {
	words := strings.Fields(strings.ToLower(query))
	var found []Operation
	for _, operation := range Operations {
		haystack := strings.ToLower(operation.ID + " " + operation.Method + " " + operation.Path + " " + operation.Summary + " " + operation.Tag)
		match := true
		for _, word := range words {
			if !strings.Contains(haystack, word) {
				match = false
				break
			}
		}
		if match {
			found = append(found, operation)
		}
	}
	sort.Slice(found, func(i, j int) bool { return found[i].ID < found[j].ID })
	return found
}

// QueryParam returns the declared query parameter with the given name.
func (o Operation) QueryParam(name string) (QueryParam, bool) {
	for _, parameter := range o.Query {
		if parameter.Name == name {
			return parameter, true
		}
	}
	return QueryParam{}, false
}
