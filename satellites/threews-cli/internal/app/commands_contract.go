package app

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	contract "github.com/nirholas/threews-cli/api"
	"github.com/nirholas/threews-cli/internal/api"
	"github.com/spf13/cobra"
)

func (a *App) contractCommand() *cobra.Command {
	root := &cobra.Command{
		Use:   "contract",
		Short: "Inspect the pinned three.ws API contract and check it for drift",
		Long: "The CLI is built from a pinned copy of https://three.ws/openapi.json (api/openapi.json).\n" +
			"`contract check` compares that pin with the live document, so a changed or removed\n" +
			"operation is caught before it surprises a script.",
	}
	root.AddCommand(&cobra.Command{
		Use:   "info",
		Short: "Show the pinned contract: source, date, checksum and size",
		Args:  cobra.NoArgs,
		RunE: func(cmd *cobra.Command, args []string) error {
			info, err := contract.Pin()
			if err != nil {
				return err
			}
			encoded, _ := json.MarshalIndent(map[string]any{
				"source": info.Source, "pinned": info.Pinned, "sha256": info.SHA256,
				"operations": len(api.Operations), "curatedCommands": curatedCount(),
			}, "", "  ")
			fmt.Fprintln(a.opts.Out, string(encoded))
			return nil
		},
	})
	var file, liveURL string
	check := &cobra.Command{
		Use:   "check",
		Short: "Compare the pinned contract with the live one and fail when it has drifted",
		Long: "Fails (exit 1) when a pinned operation was removed or its route, auth, parameters,\n" +
			"body or payment terms changed. New operations are listed but do not fail the check,\n" +
			"unless one looks like a spend and is not classified in api/catalog.yaml.\n\n" +
			"Refresh the pin after review: fetch the live document into api/openapi.json,\n" +
			"update api/spec.lock.json, run `go run ./tools/generate`, then `go test ./...`.",
		Args: cobra.NoArgs,
		RunE: func(cmd *cobra.Command, args []string) error {
			data, source, err := a.liveDocument(cmd.Context(), file, liveURL)
			if err != nil {
				return err
			}
			drift, err := contract.CheckUpstream(data)
			if err != nil {
				return err
			}
			fmt.Fprintf(a.opts.Out, "compared the pin with %s\n", source)
			report := func(label string, values []string) {
				for _, value := range values {
					fmt.Fprintf(a.opts.Out, "  %-8s %s\n", label, value)
				}
			}
			report("removed", drift.Removed)
			report("changed", drift.Changed)
			report("added", drift.Added)
			if drift.Breaking() {
				return fmt.Errorf("the pinned contract has drifted: %d removed, %d changed", len(drift.Removed), len(drift.Changed))
			}
			if len(drift.Added) == 0 {
				fmt.Fprintln(a.opts.Out, "no drift")
			} else {
				fmt.Fprintf(a.opts.Out, "no breaking drift; %d new operations are available after a pin refresh\n", len(drift.Added))
			}
			return nil
		},
	}
	check.Flags().StringVar(&file, "file", "", "compare against this OpenAPI file instead of fetching")
	check.Flags().StringVar(&liveURL, "url", "", "OpenAPI document URL (default: <origin>/openapi.json)")
	root.AddCommand(check)
	return root
}

func curatedCount() int {
	_, commands, err := contract.Load()
	if err != nil {
		return 0
	}
	return len(commands)
}

func (a *App) liveDocument(ctx context.Context, file, rawURL string) ([]byte, string, error) {
	if file != "" {
		data, err := readFile(file)
		if err != nil {
			return nil, "", usagef("read --file: %v", err)
		}
		return data, file, nil
	}
	if rawURL == "" {
		t, err := a.target(ctx)
		if err != nil {
			return nil, "", err
		}
		rawURL = t.URL + "/openapi.json"
	}
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return nil, "", usagef("--url: %v", err)
	}
	request.Header.Set("Accept", "application/json")
	request.Header.Set("User-Agent", "threews-cli/"+a.opts.Version)
	client := a.opts.HTTP
	if client == nil {
		client = &http.Client{Timeout: 60 * time.Second}
	}
	response, err := client.Do(request)
	if err != nil {
		return nil, "", fmt.Errorf("fetch %s: %w", rawURL, err)
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return nil, "", fmt.Errorf("fetch %s: HTTP %d", rawURL, response.StatusCode)
	}
	data, err := io.ReadAll(io.LimitReader(response.Body, 32<<20))
	if err != nil {
		return nil, "", fmt.Errorf("fetch %s: %w", rawURL, err)
	}
	return data, strings.TrimSpace(rawURL), nil
}

