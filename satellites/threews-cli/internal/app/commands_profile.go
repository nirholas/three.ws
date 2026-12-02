package app

import (
	"errors"
	"fmt"
	"sort"
	"text/tabwriter"

	"github.com/nirholas/threews-cli/internal/config"
	"github.com/nirholas/threews-cli/internal/credential"
	"github.com/spf13/cobra"
)

func (a *App) profileCommand() *cobra.Command {
	root := &cobra.Command{
		Use:   "profile",
		Short: "Manage profiles: a name, a three.ws origin and its own stored key",
		Long: "A profile pairs a name with a three.ws origin (the default is " + config.DefaultAPIURL + ").\n" +
			"Use one to point the CLI at a local or staging server without touching your production key.",
	}
	root.AddCommand(&cobra.Command{
		Use:   "list",
		Short: "List profiles",
		Args:  cobra.NoArgs,
		RunE: func(cmd *cobra.Command, args []string) error {
			cfg, err := a.loadConfig(cmd.Context())
			if err != nil {
				return err
			}
			names := make([]string, 0, len(cfg.Profiles))
			for name := range cfg.Profiles {
				names = append(names, name)
			}
			sort.Strings(names)
			tab := tabwriter.NewWriter(a.opts.Out, 0, 4, 2, ' ', 0)
			fmt.Fprintln(tab, "PROFILE\tORIGIN\tCURRENT")
			for _, name := range names {
				current := ""
				if name == cfg.CurrentProfile {
					current = "*"
				}
				fmt.Fprintf(tab, "%s\t%s\t%s\n", name, cfg.Profiles[name].APIURL, current)
			}
			return tab.Flush()
		},
	})
	var apiURL string
	add := &cobra.Command{
		Use:   "add <name>",
		Short: "Add a profile for another three.ws origin",
		Args:  cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			if apiURL == "" {
				return usagef("--api-url is required")
			}
			normalized, err := config.NormalizeAPIURL(apiURL)
			if err != nil {
				return usagef("API URL: %v", err)
			}
			return a.mutateConfig(cmd, func(cfg *config.Config) error {
				if _, exists := cfg.Profiles[args[0]]; exists {
					return usagef("profile %q already exists", args[0])
				}
				cfg.Profiles[args[0]] = config.Profile{APIURL: normalized}
				fmt.Fprintf(a.opts.Out, "Added profile %q for %s. Sign in with `threews --profile %s auth login`.\n", args[0], normalized, args[0])
				return nil
			})
		},
	}
	add.Flags().StringVar(&apiURL, "api-url", "", "three.ws origin, for example http://localhost:3000")
	use := &cobra.Command{
		Use:   "use <name>",
		Short: "Make a profile the current one",
		Args:  cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			return a.mutateConfig(cmd, func(cfg *config.Config) error {
				if _, exists := cfg.Profiles[args[0]]; !exists {
					return usagef("profile %q does not exist", args[0])
				}
				cfg.CurrentProfile = args[0]
				fmt.Fprintf(a.opts.Out, "Current profile is now %q.\n", args[0])
				return nil
			})
		},
	}
	remove := &cobra.Command{
		Use:   "remove <name>",
		Short: "Remove a profile and its stored key",
		Args:  cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			return a.mutateConfig(cmd, func(cfg *config.Config) error {
				if _, exists := cfg.Profiles[args[0]]; !exists {
					return usagef("profile %q does not exist", args[0])
				}
				if cfg.CurrentProfile == args[0] {
					return usagef("profile %q is the current profile; switch with `threews profile use` first", args[0])
				}
				delete(cfg.Profiles, args[0])
				if err := a.opts.Secrets.Delete(args[0]); err != nil && !errors.Is(err, credential.ErrNotFound) {
					return err
				}
				fmt.Fprintf(a.opts.Out, "Removed profile %q.\n", args[0])
				return nil
			})
		},
	}
	root.AddCommand(add, use, remove)
	return root
}

// mutateConfig runs change under the configuration lock and saves the result.
func (a *App) mutateConfig(cmd *cobra.Command, change func(*config.Config) error) error {
	unlock, err := a.opts.Config.Lock(cmd.Context())
	if err != nil {
		return err
	}
	defer unlock()
	cfg, err := a.opts.Config.Load()
	if err != nil {
		return err
	}
	if err := change(&cfg); err != nil {
		return err
	}
	return a.opts.Config.Save(cfg)
}
