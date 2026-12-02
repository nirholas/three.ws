package app

import (
	"fmt"
	"net/url"
	"strings"
	"text/tabwriter"

	contract "github.com/nirholas/threews-cli/api"
	"github.com/nirholas/threews-cli/internal/api"
	"github.com/spf13/cobra"
)

var groupSummaries = map[string]string{
	"agents":      "Create and manage agents, their wallets and exports",
	"messages":    "Send messages to an agent and read its conversation",
	"runs":        "Start, inspect and cancel agent runs",
	"automations": "Schedule and trigger agent automations",
	"skills":      "Browse the skill catalog",
	"webhooks":    "Manage webhooks and their deliveries",
	"me":          "Your account: identity, usage, budget and transactions",
	"intel":       "Market intelligence: prices, movers, indicators, signals",
	"strategies":  "Browse trading strategies",
	"avatars":     "List, browse and create 3D avatars",
	"health":      "Check that the three.ws API is up",
}

// addCatalog adds one command per curated catalog entry, grouped by resource.
// Every other operation stays reachable through `threews api call`.
func (a *App) addCatalog(root *cobra.Command) {
	commands, err := contract.Commands()
	if err != nil {
		panic("pinned contract is invalid: " + err.Error())
	}
	groups := map[string]*cobra.Command{}
	var order []string
	for _, command := range commands {
		operation, ok := api.Lookup(command.OperationID)
		if !ok {
			panic("catalog operation missing from generated table: " + command.OperationID)
		}
		group, exists := groups[command.Group]
		if !exists {
			group = &cobra.Command{Use: command.Group, Short: groupSummaries[command.Group]}
			groups[command.Group] = group
			order = append(order, command.Group)
		}
		group.AddCommand(a.operationCommand(command, operation))
	}
	for _, name := range order {
		root.AddCommand(groups[name])
	}
}

func (a *App) operationCommand(command contract.Command, operation api.Operation) *cobra.Command {
	use := command.Name
	for _, argument := range command.Arguments {
		use += " <" + argument + ">"
	}
	cmd := &cobra.Command{
		Use:   use,
		Short: operation.Summary,
		Long:  describe(operation),
		Args:  cobra.ExactArgs(len(command.Arguments)),
	}
	queryFlags := map[string]*string{}
	for _, parameter := range operation.Query {
		if a.reserved(parameter.Name) {
			continue
		}
		value := new(string)
		queryFlags[parameter.Name] = value
		usage := parameter.Type + " query parameter"
		if parameter.Required {
			usage += " (required)"
		}
		cmd.Flags().StringVar(value, parameter.Name, "", usage)
	}
	var data string
	var sets []string
	var all, dryRun bool
	var max int
	if operation.HasBody {
		cmd.Flags().StringVar(&data, "data", "", "JSON request body: a literal, @file or - for stdin")
		cmd.Flags().StringArrayVar(&sets, "set", nil, "set a body field, key=value (dotted keys nest); values that parse as JSON are sent as JSON")
	}
	if operation.Paginated {
		cmd.Flags().BoolVar(&all, "all", false, "follow every page and return one list")
		cmd.Flags().IntVar(&max, "max", 0, "with --all, stop after this many items")
	}
	cmd.Flags().BoolVar(&dryRun, "dry-run", false, "print the request without sending it")
	cmd.RunE = func(cmd *cobra.Command, args []string) error {
		pathValues := map[string]string{}
		for i, argument := range command.Arguments {
			pathValues[argument] = args[i]
		}
		query := url.Values{}
		for name, value := range queryFlags {
			if cmd.Flags().Changed(name) {
				query.Set(name, *value)
			}
		}
		return a.invoke(cmd.Context(), operation, callInput{Path: pathValues, Query: query, Data: data, Sets: sets, All: all, Max: max, DryRun: dryRun})
	}
	return cmd
}

// reserved reports whether a query parameter name would shadow a global flag
// or one of the per-command flags.
func (a *App) reserved(name string) bool {
	switch name {
	case "data", "set", "all", "max", "dry-run", "yes", "profile", "api-url", "output", "help", "version":
		return true
	}
	return false
}

func describe(operation api.Operation) string {
	var b strings.Builder
	fmt.Fprintf(&b, "%s\n\n%s %s\noperation  %s\nauth       %s", operation.Summary, operation.Method, operation.Path, operation.ID, operation.Auth)
	if operation.Scope != "" {
		fmt.Fprintf(&b, "\nscope      %s", operation.Scope)
	}
	switch operation.Spend {
	case contract.SpendPaid:
		fmt.Fprintf(&b, "\nspend      pays over x402, %s per call. Needs --yes.", operation.Price)
	case contract.SpendOnchain:
		fmt.Fprintf(&b, "\nspend      %s. Needs --yes.", operation.SpendNote)
	}
	return b.String()
}

func (a *App) apiCommand() *cobra.Command {
	root := &cobra.Command{
		Use:   "api",
		Short: "Browse and call any operation in the three.ws OpenAPI contract",
	}
	root.AddCommand(&cobra.Command{
		Use:   "list [search words]",
		Short: "List operations, optionally filtered by words in the ID, path, summary or tag",
		RunE: func(cmd *cobra.Command, args []string) error {
			found := api.Search(strings.Join(args, " "))
			tab := tabwriter.NewWriter(a.opts.Out, 0, 4, 2, ' ', 0)
			fmt.Fprintln(tab, "OPERATION\tMETHOD\tPATH\tAUTH\tSPEND")
			for _, operation := range found {
				spend := string(operation.Spend)
				if spend == "" {
					spend = "-"
				}
				fmt.Fprintf(tab, "%s\t%s\t%s\t%s\t%s\n", operation.ID, operation.Method, operation.Path, operation.Auth, spend)
			}
			if err := tab.Flush(); err != nil {
				return err
			}
			fmt.Fprintf(a.opts.Err, "%d operations\n", len(found))
			return nil
		},
	})
	root.AddCommand(&cobra.Command{
		Use:   "describe <operation>",
		Short: "Show the route, auth, scope, parameters and spend rules of an operation",
		Args:  cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			operation, ok := api.Lookup(args[0])
			if !ok {
				return usagef("unknown operation %q; try `threews api list`", args[0])
			}
			fmt.Fprintln(a.opts.Out, describe(operation))
			if len(operation.PathParams) > 0 {
				fmt.Fprintf(a.opts.Out, "path       %s\n", strings.Join(operation.PathParams, ", "))
			}
			for _, parameter := range operation.Query {
				required := ""
				if parameter.Required {
					required = " (required)"
				}
				fmt.Fprintf(a.opts.Out, "query      %s: %s%s\n", parameter.Name, parameter.Type, required)
			}
			if operation.HasBody {
				fmt.Fprintln(a.opts.Out, "body       JSON, validated against the pinned schema")
			}
			if operation.Paginated {
				fmt.Fprintln(a.opts.Out, "pages      cursor/limit; use --all to follow every page")
			}
			return nil
		},
	})
	var pathPairs, queryPairs, sets []string
	var data string
	var all, dryRun bool
	var max int
	call := &cobra.Command{
		Use:   "call <operation>",
		Short: "Call any operation by its operationId",
		Example: "  threews api call agentsList --query limit=5\n" +
			"  threews api call agentsGet --path id=agt_123\n" +
			"  threews api call agentsCreate --set name=Ada --set 'persona.tone=\"warm\"'",
		Args: cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			operation, ok := api.Lookup(args[0])
			if !ok {
				return usagef("unknown operation %q; try `threews api list`", args[0])
			}
			paths, err := parsePairs("path", pathPairs, func(name string) bool {
				for _, known := range operation.PathParams {
					if known == name {
						return true
					}
				}
				return false
			})
			if err != nil {
				return err
			}
			pathValues := map[string]string{}
			for name, values := range paths {
				pathValues[name] = values[0]
			}
			query, err := parsePairs("query", queryPairs, func(name string) bool {
				_, known := operation.QueryParam(name)
				return known
			})
			if err != nil {
				return err
			}
			return a.invoke(cmd.Context(), operation, callInput{Path: pathValues, Query: query, Data: data, Sets: sets, All: all, Max: max, DryRun: dryRun})
		},
	}
	call.Flags().StringArrayVar(&pathPairs, "path", nil, "path parameter, name=value (repeatable)")
	call.Flags().StringArrayVar(&queryPairs, "query", nil, "query parameter, name=value (repeatable)")
	call.Flags().StringVar(&data, "data", "", "JSON request body: a literal, @file or - for stdin")
	call.Flags().StringArrayVar(&sets, "set", nil, "set a body field, key=value (dotted keys nest)")
	call.Flags().BoolVar(&all, "all", false, "follow every page of a list operation")
	call.Flags().IntVar(&max, "max", 0, "with --all, stop after this many items")
	call.Flags().BoolVar(&dryRun, "dry-run", false, "print the request without sending it")
	root.AddCommand(call)
	return root
}
