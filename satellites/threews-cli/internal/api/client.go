package api

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	contract "github.com/nirholas/threews-cli/api"
	"github.com/nirholas/threews-cli/internal/credential"
)

const (
	maxResponseBytes = 32 << 20
	maxAttempts      = 3
	maxRetryWait     = 30 * time.Second
	// maxPages bounds --all so a server that never stops advertising a cursor
	// cannot loop the CLI forever.
	maxPages = 1000
)

// Client sends pinned operations to one three.ws origin. The credential is
// attached only to requests for that origin and is never forwarded on a
// redirect to another host.
type Client struct {
	BaseURL    string
	Credential *credential.Credential
	UserAgent  string
	HTTP       *http.Client
	// Sleep waits between retries; tests replace it.
	Sleep func(context.Context, time.Duration) error
}

// Request carries the caller's values for one operation.
type Request struct {
	Path  map[string]string
	Query url.Values
	Body  []byte
}

// Response is a successful (2xx) reply.
type Response struct {
	Status int
	Header http.Header
	Body   []byte
}

// NewClient builds a client for baseURL, which must already be normalized.
func NewClient(baseURL string, cred *credential.Credential, userAgent string) *Client {
	origin, _ := url.Parse(baseURL)
	return &Client{
		BaseURL:    baseURL,
		Credential: cred,
		UserAgent:  userAgent,
		HTTP: &http.Client{
			Timeout: 90 * time.Second,
			CheckRedirect: func(request *http.Request, via []*http.Request) error {
				if len(via) >= 5 {
					return errors.New("too many redirects")
				}
				if origin == nil || request.URL.Host != origin.Host || request.URL.Scheme != origin.Scheme {
					return errors.New("refusing to follow a redirect to a different origin")
				}
				return nil
			},
		},
		Sleep: sleep,
	}
}

func sleep(ctx context.Context, d time.Duration) error {
	timer := time.NewTimer(d)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-timer.C:
		return nil
	}
}

// Do validates the request against the pinned contract, sends it and returns
// the reply, or an *Error for any non-2xx status.
func (c *Client) Do(ctx context.Context, operation Operation, request Request) (Response, error) {
	if operation.Auth == contract.AuthRequired && c.Credential == nil {
		return Response{}, &Error{Status: 401, Code: "missing_credential", Message: "this operation needs an API key. Run `threews auth login` or set " + credential.EnvironmentToken + "."}
	}
	query := map[string]any{}
	for name, values := range request.Query {
		if len(values) == 0 {
			continue
		}
		query[name] = coerce(operation, name, values[0])
	}
	if err := contract.ValidateInput(operation.ID, query, request.Body); err != nil {
		return Response{}, &Error{Status: 0, Code: "invalid_request", Message: err.Error()}
	}
	target, err := c.url(operation, request)
	if err != nil {
		return Response{}, &Error{Status: 0, Code: "invalid_request", Message: err.Error()}
	}
	idempotent := operation.Method == http.MethodGet || operation.Method == http.MethodHead
	var lastErr error
	for attempt := 1; attempt <= maxAttempts; attempt++ {
		response, err := c.once(ctx, operation, target, request.Body)
		if err == nil {
			return response, nil
		}
		lastErr = err
		wait, retry := retryAfter(err)
		if !idempotent || !retry || attempt == maxAttempts {
			break
		}
		if err := c.Sleep(ctx, wait); err != nil {
			return Response{}, err
		}
	}
	return Response{}, lastErr
}

// coerce turns a command-line string into the JSON type the contract declares
// so integer and boolean parameters validate.
func coerce(operation Operation, name, value string) any {
	parameter, ok := operation.QueryParam(name)
	if !ok {
		return value
	}
	switch parameter.Type {
	case "integer":
		if n, err := strconv.ParseInt(value, 10, 64); err == nil {
			return n
		}
	case "number":
		if n, err := strconv.ParseFloat(value, 64); err == nil {
			return n
		}
	case "boolean":
		if b, err := strconv.ParseBool(value); err == nil {
			return b
		}
	}
	return value
}

func (c *Client) url(operation Operation, request Request) (string, error) {
	path := operation.Path
	for _, name := range operation.PathParams {
		value := request.Path[name]
		if value == "" {
			return "", fmt.Errorf("missing path parameter %q", name)
		}
		path = strings.ReplaceAll(path, "{"+name+"}", url.PathEscape(value))
	}
	target := c.BaseURL + path
	if encoded := request.Query.Encode(); encoded != "" {
		target += "?" + encoded
	}
	return target, nil
}

func (c *Client) once(ctx context.Context, operation Operation, target string, body []byte) (Response, error) {
	var reader io.Reader
	if len(body) > 0 {
		reader = bytes.NewReader(body)
	}
	httpRequest, err := http.NewRequestWithContext(ctx, operation.Method, target, reader)
	if err != nil {
		return Response{}, &Error{Code: "invalid_request", Message: err.Error()}
	}
	httpRequest.Header.Set("Accept", "application/json")
	httpRequest.Header.Set("User-Agent", c.UserAgent)
	if len(body) > 0 {
		httpRequest.Header.Set("Content-Type", "application/json")
	}
	if c.Credential != nil && operation.Auth != contract.AuthNone {
		httpRequest.Header.Set("Authorization", "Bearer "+c.Credential.Value)
	}
	httpResponse, err := c.HTTP.Do(httpRequest)
	if err != nil {
		return Response{}, &Error{Code: "network_error", Message: credential.Redact(err.Error(), c.secret()), Transient: true}
	}
	defer httpResponse.Body.Close()
	data, err := io.ReadAll(io.LimitReader(httpResponse.Body, maxResponseBytes+1))
	if err != nil {
		return Response{}, &Error{Status: httpResponse.StatusCode, Code: "network_error", Message: "read response: " + credential.Redact(err.Error(), c.secret()), Transient: true}
	}
	if len(data) > maxResponseBytes {
		return Response{}, &Error{Status: httpResponse.StatusCode, Code: "response_too_large", Message: "response is larger than 32 MiB"}
	}
	if httpResponse.StatusCode < 200 || httpResponse.StatusCode > 299 {
		return Response{}, mapError(httpResponse, data, c.secret())
	}
	return Response{Status: httpResponse.StatusCode, Header: httpResponse.Header, Body: data}, nil
}

func (c *Client) secret() string {
	if c.Credential == nil {
		return ""
	}
	return c.Credential.Value
}

// Error is any failure to complete a call: a three.ws error envelope, a
// transport failure, or input the pinned contract rejects before sending.
type Error struct {
	Status     int
	Code       string
	Message    string
	RequestID  string
	Details    json.RawMessage
	Payment    json.RawMessage
	RetryAfter time.Duration
	Transient  bool
}

func (e *Error) Error() string {
	var b strings.Builder
	if e.Status != 0 {
		fmt.Fprintf(&b, "HTTP %d ", e.Status)
	}
	if e.Code != "" {
		b.WriteString(e.Code + ": ")
	}
	b.WriteString(e.Message)
	if e.RequestID != "" {
		b.WriteString(" (request " + e.RequestID + ")")
	}
	return b.String()
}

// Exit codes. They are stable so scripts can branch on them.
const (
	ExitOK          = 0
	ExitFailure     = 1
	ExitUsage       = 2
	ExitAuth        = 3
	ExitNotFound    = 4
	ExitRateLimited = 5
	ExitPayment     = 6
	ExitServer      = 7
	ExitNetwork     = 8
)

// ExitCode maps an error to its process exit code.
func ExitCode(err error) int {
	var apiErr *Error
	if !errors.As(err, &apiErr) {
		return ExitFailure
	}
	switch {
	case apiErr.Code == "missing_credential", apiErr.Status == 401, apiErr.Status == 403:
		return ExitAuth
	case apiErr.Status == 404:
		return ExitNotFound
	case apiErr.Status == 429:
		return ExitRateLimited
	case apiErr.Status == 402:
		return ExitPayment
	case apiErr.Status >= 500:
		return ExitServer
	case apiErr.Code == "network_error":
		return ExitNetwork
	case apiErr.Code == "invalid_request":
		return ExitUsage
	}
	return ExitFailure
}

// Hint says what the caller can do about an error.
func Hint(err error) string {
	var apiErr *Error
	if !errors.As(err, &apiErr) {
		return ""
	}
	switch {
	case apiErr.Status == 401:
		return "The key was missing, expired or revoked. Create one in the three.ws dashboard, then run `threews auth login` or set " + credential.EnvironmentToken + "."
	case apiErr.Status == 403:
		return "The key is valid but lacks the scope this operation needs. Run `threews api describe <operation>` to see the scope."
	case apiErr.Status == 402:
		return "This endpoint settles over x402. The CLI never signs or pays; use an x402 client such as @x402/fetch, or call it with an account that has a plan."
	case apiErr.Status == 429:
		return "Rate limited. Wait and retry, or lower --limit."
	case apiErr.Status >= 500:
		return "three.ws had a server error. Retry shortly and quote the request id if it persists."
	}
	return ""
}

func mapError(response *http.Response, body []byte, secret string) *Error {
	result := &Error{Status: response.StatusCode, RequestID: response.Header.Get("X-Request-Id")}
	var envelope struct {
		Error struct {
			Code    string          `json:"code"`
			Message string          `json:"message"`
			Details json.RawMessage `json:"details"`
		} `json:"error"`
		Meta struct {
			RequestID string `json:"requestId"`
		} `json:"meta"`
		Accepts json.RawMessage `json:"accepts"`
	}
	if json.Unmarshal(body, &envelope) == nil && (envelope.Error.Code != "" || envelope.Error.Message != "") {
		result.Code = envelope.Error.Code
		result.Message = credential.Redact(envelope.Error.Message, secret)
		result.Details = envelope.Error.Details
		if envelope.Meta.RequestID != "" {
			result.RequestID = envelope.Meta.RequestID
		}
	} else {
		text := credential.Redact(strings.TrimSpace(string(body)), secret)
		if len(text) > 200 {
			text = text[:200] + "..."
		}
		if text == "" {
			text = http.StatusText(response.StatusCode)
		}
		result.Code = "http_" + strconv.Itoa(response.StatusCode)
		result.Message = text
	}
	if response.StatusCode == http.StatusPaymentRequired {
		result.Payment = json.RawMessage(body)
	}
	if seconds, err := strconv.Atoi(response.Header.Get("Retry-After")); err == nil && seconds >= 0 {
		result.RetryAfter = time.Duration(seconds) * time.Second
	}
	switch response.StatusCode {
	case 429, 502, 503, 504:
		result.Transient = true
	}
	return result
}

func retryAfter(err error) (time.Duration, bool) {
	var apiErr *Error
	if !errors.As(err, &apiErr) || !apiErr.Transient {
		return 0, false
	}
	wait := apiErr.RetryAfter
	if wait == 0 {
		wait = 500 * time.Millisecond
	}
	if wait > maxRetryWait {
		return 0, false
	}
	return wait, true
}

// Page is the envelope three.ws list endpoints return.
type page struct {
	Data []json.RawMessage `json:"data"`
	Meta struct {
		NextCursor string `json:"nextCursor"`
		HasMore    bool   `json:"hasMore"`
	} `json:"meta"`
}

// All follows meta.nextCursor until the list ends, or until max items have been
// collected when max is positive. It returns one envelope holding every item.
func (c *Client) All(ctx context.Context, operation Operation, request Request, max int) (Response, error) {
	if !operation.Paginated {
		return Response{}, &Error{Code: "invalid_request", Message: operation.ID + " is not a paginated operation"}
	}
	items := []json.RawMessage{}
	query := url.Values{}
	for name, values := range request.Query {
		query[name] = append([]string(nil), values...)
	}
	var last Response
	for pages := 0; pages < maxPages; pages++ {
		response, err := c.Do(ctx, operation, Request{Path: request.Path, Query: query, Body: request.Body})
		if err != nil {
			return Response{}, err
		}
		last = response
		var current page
		if err := json.Unmarshal(response.Body, &current); err != nil || current.Data == nil {
			return Response{}, &Error{Status: response.Status, Code: "unexpected_response", Message: "list response is not a { data: [...] } envelope"}
		}
		items = append(items, current.Data...)
		if max > 0 && len(items) >= max {
			items = items[:max]
			break
		}
		if !current.Meta.HasMore || current.Meta.NextCursor == "" {
			break
		}
		query.Set("cursor", current.Meta.NextCursor)
	}
	merged, err := json.Marshal(map[string]any{"data": items, "meta": map[string]any{"count": len(items)}})
	if err != nil {
		return Response{}, err
	}
	last.Body = merged
	return last, nil
}
