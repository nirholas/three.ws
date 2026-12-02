// Package output renders a three.ws JSON reply for people (a table) or for
// programs (JSON or YAML).
package output

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"sort"
	"strings"
	"text/tabwriter"
	"unicode/utf8"

	"github.com/nirholas/threews-cli/internal/jsonwire"
	"gopkg.in/yaml.v3"
)

// Formats the -o flag accepts.
const (
	JSON  = "json"
	YAML  = "yaml"
	Table = "table"
)

// Valid reports whether format is a supported output format.
func Valid(format string) bool { return format == JSON || format == YAML || format == Table }

// Default picks table output for a terminal and JSON for a pipe.
func Default(terminal bool) string {
	if terminal {
		return Table
	}
	return JSON
}

// Write renders body in the requested format. An empty body (HTTP 204) writes
// nothing.
func Write(w io.Writer, format string, body []byte) error {
	if len(bytes.TrimSpace(body)) == 0 {
		return nil
	}
	switch format {
	case JSON:
		var out bytes.Buffer
		if err := json.Indent(&out, body, "", "  "); err != nil {
			_, err = w.Write(body)
			return err
		}
		out.WriteByte('\n')
		_, err := w.Write(out.Bytes())
		return err
	case YAML:
		var value any
		if err := jsonwire.Decode(body, &value); err != nil {
			_, err = w.Write(body)
			return err
		}
		data, err := yaml.Marshal(plain(value))
		if err != nil {
			return err
		}
		_, err = w.Write(data)
		return err
	case Table:
		return writeTable(w, body)
	}
	return fmt.Errorf("unknown output format %q", format)
}

var preferred = []string{"id", "name", "title", "slug", "status", "type", "kind", "event", "url", "createdAt", "created_at", "updatedAt"}

func writeTable(w io.Writer, body []byte) error {
	var value any
	if err := jsonwire.Decode(body, &value); err != nil {
		return Write(w, JSON, body)
	}
	if envelope, ok := value.(map[string]any); ok {
		if data, has := envelope["data"]; has {
			value = data
		}
	}
	switch v := value.(type) {
	case []any:
		return listTable(w, v, body)
	case map[string]any:
		return recordTable(w, v)
	}
	return Write(w, JSON, body)
}

func listTable(w io.Writer, rows []any, body []byte) error {
	if len(rows) == 0 {
		_, err := fmt.Fprintln(w, "No results.")
		return err
	}
	objects := make([]map[string]any, 0, len(rows))
	for _, row := range rows {
		object, ok := row.(map[string]any)
		if !ok {
			return Write(w, JSON, body)
		}
		objects = append(objects, object)
	}
	columns := columnsFor(objects[0])
	if len(columns) == 0 {
		return Write(w, JSON, body)
	}
	tab := tabwriter.NewWriter(w, 0, 4, 2, ' ', 0)
	fmt.Fprintln(tab, strings.ToUpper(strings.Join(columns, "\t")))
	for _, object := range objects {
		cells := make([]string, len(columns))
		for i, column := range columns {
			cells[i] = cell(object[column])
		}
		fmt.Fprintln(tab, strings.Join(cells, "\t"))
	}
	return tab.Flush()
}

func recordTable(w io.Writer, record map[string]any) error {
	keys := columnsFor(record)
	if len(keys) == 0 {
		keys = sortedKeys(record)
	}
	tab := tabwriter.NewWriter(w, 0, 4, 2, ' ', 0)
	for _, key := range keys {
		fmt.Fprintf(tab, "%s\t%s\n", key, cell(record[key]))
	}
	return tab.Flush()
}

// columnsFor picks up to six scalar fields, the usual identifying ones first.
func columnsFor(object map[string]any) []string {
	var columns []string
	seen := map[string]bool{}
	add := func(key string) {
		if len(columns) >= 6 || seen[key] {
			return
		}
		if value, ok := object[key]; ok && isScalar(value) {
			columns = append(columns, key)
			seen[key] = true
		}
	}
	for _, key := range preferred {
		add(key)
	}
	for _, key := range sortedKeys(object) {
		add(key)
	}
	return columns
}

func sortedKeys(object map[string]any) []string {
	keys := make([]string, 0, len(object))
	for key := range object {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	return keys
}

func isScalar(value any) bool {
	switch value.(type) {
	case nil, string, bool, json.Number, float64:
		return true
	}
	return false
}

// plain converts json.Number to int64 or float64 so YAML prints numbers, not
// quoted strings.
func plain(value any) any {
	switch v := value.(type) {
	case json.Number:
		if n, err := v.Int64(); err == nil {
			return n
		}
		if f, err := v.Float64(); err == nil {
			return f
		}
		return v.String()
	case map[string]any:
		for key, field := range v {
			v[key] = plain(field)
		}
		return v
	case []any:
		for i, field := range v {
			v[i] = plain(field)
		}
		return v
	}
	return value
}

func cell(value any) string {
	var text string
	switch v := value.(type) {
	case nil:
		text = "-"
	case string:
		text = v
	case json.Number:
		text = v.String()
	case map[string]any, []any:
		encoded, _ := json.Marshal(v)
		text = string(encoded)
	default:
		text = fmt.Sprint(v)
	}
	text = strings.Join(strings.Fields(text), " ")
	if utf8.RuneCountInString(text) > 48 {
		runes := []rune(text)
		text = string(runes[:47]) + "..."
	}
	return text
}
