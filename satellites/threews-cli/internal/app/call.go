package app

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/url"
	"os"
	"strings"

	contract "github.com/nirholas/threews-cli/api"
	"github.com/nirholas/threews-cli/internal/api"
	"github.com/nirholas/threews-cli/internal/credential"
	"github.com/nirholas/threews-cli/internal/jsonwire"
	"github.com/nirholas/threews-cli/internal/output"
)

const maxBodyBytes = 10 << 20

// callInput is everything a command collected for one operation.
type callInput struct {
	Path   map[string]string
	Query  url.Values
	Data   string
	Sets   []string
	All    bool
	Max    int
	DryRun bool
}

// invoke runs one operation: build the body, apply the spend gate, then either
// print the request (--dry-run) or send it and render the reply.
func (a *App) invoke(ctx context.Context, operation api.Operation, in callInput) error {
	format, err := a.format()
	if err != nil {
		return err
	}
	body, err := a.buildBody(in.Data, in.Sets)
	if err != nil {
		return err
	}
	if len(body) > 0 && !operation.HasBody {
		return usagef("%s does not accept a request body", operation.ID)
	}
	if in.All && !operation.Paginated {
		return usagef("--all only works on paginated list operations; %s is not one", operation.ID)
	}
	t, err := a.target(ctx)
	if err != nil {
		return err
	}
	request := api.Request{Path: in.Path, Query: in.Query, Body: body}
	if operation.Spend != contract.SpendNone {
		a.previewSpend(operation, t, request)
		if !in.DryRun && !a.flags.yes {
			return usagef("%s can spend money. Nothing was sent. Re-run with --yes to confirm.", operation.ID)
		}
	}
	if in.DryRun {
		return a.printDryRun(operation, t, request)
	}
	var key *credential.Credential
	if operation.Auth != contract.AuthNone {
		if key, err = a.credential(t, operation.Auth); err != nil {
			return err
		}
	}
	client := a.client(t, key)
	var response api.Response
	if in.All {
		response, err = client.All(ctx, operation, request, in.Max)
	} else {
		response, err = client.Do(ctx, operation, request)
	}
	if err != nil {
		return err
	}
	return output.Write(a.opts.Out, format, response.Body)
}

// previewSpend states what the operation does before anything is sent. It goes
// to stderr so piped output stays clean. The request body is shown in full so
// the recipient and amount of a payment are visible before --yes.
func (a *App) previewSpend(operation api.Operation, t target, request api.Request) {
	w := a.opts.Err
	kind := "pays for the call over x402"
	if operation.Spend == contract.SpendOnchain {
		kind = "moves funds, signs or launches on-chain"
	}
	fmt.Fprintf(w, "This operation can spend money: it %s.\n", kind)
	fmt.Fprintf(w, "  operation  %s\n", operation.ID)
	fmt.Fprintf(w, "  request    %s %s%s\n", operation.Method, t.URL, expandPath(operation, request))
	if operation.SpendNote != "" {
		fmt.Fprintf(w, "  effect     %s\n", operation.SpendNote)
	}
	if operation.Price != "" {
		fmt.Fprintf(w, "  price      %s per call, settled by three.ws\n", operation.Price)
	}
	if len(request.Query) > 0 {
		fmt.Fprintf(w, "  query      %s\n", request.Query.Encode())
	}
	if len(request.Body) > 0 {
		fmt.Fprintf(w, "  body       %s\n", compact(request.Body))
	}
	fmt.Fprintln(w, "  note       the CLI never signs or pays by itself; an x402 payment is made only by an x402 client you run")
}

func (a *App) printDryRun(operation api.Operation, t target, request api.Request) error {
	fmt.Fprintf(a.opts.Out, "%s %s%s\n", operation.Method, t.URL, expandPath(operation, request))
	fmt.Fprintf(a.opts.Out, "auth: %s\n", operation.Auth)
	if len(request.Body) > 0 {
		fmt.Fprintf(a.opts.Out, "body: %s\n", compact(request.Body))
	}
	fmt.Fprintln(a.opts.Out, "dry run: nothing was sent")
	return nil
}

func expandPath(operation api.Operation, request api.Request) string {
	path := operation.Path
	for _, name := range operation.PathParams {
		value := request.Path[name]
		if value == "" {
			value = "{" + name + "}"
		}
		path = strings.ReplaceAll(path, "{"+name+"}", url.PathEscape(value))
	}
	if encoded := request.Query.Encode(); encoded != "" {
		path += "?" + encoded
	}
	return path
}

func compact(body []byte) string {
	var out bytes.Buffer
	if json.Compact(&out, body) != nil {
		return string(body)
	}
	return out.String()
}

// buildBody assembles the JSON request body from --data and --set.
func (a *App) buildBody(data string, sets []string) ([]byte, error) {
	var raw []byte
	switch {
	case data == "-":
		read, err := io.ReadAll(io.LimitReader(a.opts.In, maxBodyBytes+1))
		if err != nil {
			return nil, usagef("read --data from stdin: %v", err)
		}
		raw = read
	case strings.HasPrefix(data, "@"):
		read, err := readFile(strings.TrimPrefix(data, "@"))
		if err != nil {
			return nil, usagef("read --data file: %v", err)
		}
		raw = read
	case data != "":
		raw = []byte(data)
	}
	if len(raw) > maxBodyBytes {
		return nil, usagef("request body is larger than 10 MiB")
	}
	if len(sets) == 0 {
		if len(bytes.TrimSpace(raw)) == 0 {
			return nil, nil
		}
		return raw, nil
	}
	object := map[string]any{}
	if len(bytes.TrimSpace(raw)) > 0 {
		if err := jsonwire.Decode(raw, &object); err != nil {
			return nil, usagef("--set needs --data to be a JSON object: %v", err)
		}
	}
	for _, pair := range sets {
		key, value, ok := strings.Cut(pair, "=")
		if !ok || key == "" {
			return nil, usagef("--set %q must look like key=value", pair)
		}
		setPath(object, strings.Split(key, "."), parseValue(value))
	}
	encoded, err := json.Marshal(object)
	if err != nil {
		return nil, usagef("encode request body: %v", err)
	}
	return encoded, nil
}

// parseValue sends numbers, booleans, null, arrays and objects as JSON and
// everything else as a string. Quote a value ('name="123"') to force a string.
func parseValue(value string) any {
	var parsed any
	if err := jsonwire.Decode([]byte(value), &parsed); err == nil {
		return parsed
	}
	return value
}

func setPath(object map[string]any, path []string, value any) {
	for _, key := range path[:len(path)-1] {
		next, ok := object[key].(map[string]any)
		if !ok {
			next = map[string]any{}
			object[key] = next
		}
		object = next
	}
	object[path[len(path)-1]] = value
}

func readFile(path string) ([]byte, error) {
	file, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer file.Close()
	return io.ReadAll(io.LimitReader(file, maxBodyBytes+1))
}

// parsePairs turns repeated key=value flags into values, rejecting duplicates
// and malformed pairs.
func parsePairs(flag string, pairs []string, allowed func(string) bool) (url.Values, error) {
	values := url.Values{}
	for _, pair := range pairs {
		key, value, ok := strings.Cut(pair, "=")
		if !ok || key == "" {
			return nil, usagef("--%s %q must look like key=value", flag, pair)
		}
		if allowed != nil && !allowed(key) {
			return nil, usagef("--%s: unknown name %q", flag, key)
		}
		values.Add(key, value)
	}
	return values, nil
}
