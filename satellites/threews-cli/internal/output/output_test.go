package output

import (
	"bytes"
	"strings"
	"testing"
)

func render(t *testing.T, format, body string) string {
	t.Helper()
	var out bytes.Buffer
	if err := Write(&out, format, []byte(body)); err != nil {
		t.Fatal(err)
	}
	return out.String()
}

func TestDefaultFormatFollowsTheTerminal(t *testing.T) {
	t.Parallel()
	if Default(true) != Table || Default(false) != JSON {
		t.Fatal("default format is wrong")
	}
}

func TestListTableShowsIdentifyingColumnsFirst(t *testing.T) {
	t.Parallel()
	got := render(t, Table, `{"data":[{"zeta":1,"name":"Ada","id":"agt_1","meta":{"a":1}},{"zeta":2,"name":"Bo","id":"agt_2"}],"meta":{}}`)
	lines := strings.Split(strings.TrimSpace(got), "\n")
	if len(lines) != 3 || !strings.HasPrefix(lines[0], "ID") || !strings.Contains(lines[0], "NAME") {
		t.Fatalf("table = %q", got)
	}
	if !strings.Contains(lines[1], "agt_1") || !strings.Contains(lines[2], "Bo") {
		t.Fatalf("rows = %q", got)
	}
	if strings.Contains(lines[0], "META") {
		t.Fatalf("nested objects must not become columns: %q", lines[0])
	}
}

func TestEmptyListSaysSo(t *testing.T) {
	t.Parallel()
	if got := render(t, Table, `{"data":[]}`); !strings.Contains(got, "No results") {
		t.Fatalf("empty table = %q", got)
	}
}

func TestRecordTableAndLongCellsAreTruncated(t *testing.T) {
	t.Parallel()
	got := render(t, Table, `{"data":{"id":"agt_1","bio":"`+strings.Repeat("word ", 40)+`"}}`)
	if !strings.Contains(got, "id") || !strings.Contains(got, "...") {
		t.Fatalf("record = %q", got)
	}
}

func TestJSONIsIndentedAndYAMLKeepsNumbers(t *testing.T) {
	t.Parallel()
	if got := render(t, JSON, `{"a":1}`); got != "{\n  \"a\": 1\n}\n" {
		t.Fatalf("json = %q", got)
	}
	if got := render(t, YAML, `{"a":12,"b":"x"}`); got != "a: 12\nb: x\n" {
		t.Fatalf("yaml = %q", got)
	}
}

func TestEmptyBodyWritesNothing(t *testing.T) {
	t.Parallel()
	if got := render(t, JSON, ""); got != "" {
		t.Fatalf("got %q", got)
	}
}

func TestNonJSONPassesThrough(t *testing.T) {
	t.Parallel()
	if got := render(t, JSON, "plain text"); got != "plain text" {
		t.Fatalf("got %q", got)
	}
}
