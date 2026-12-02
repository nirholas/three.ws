// Package app wires the threews command tree: authentication, profiles, the
// curated command groups generated from the pinned catalog, the generic
// `api call` runner and the contract drift check.
package app

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"strings"

	contract "github.com/nirholas/threews-cli/api"
	"github.com/nirholas/threews-cli/internal/api"
	"github.com/nirholas/threews-cli/internal/config"
	"github.com/nirholas/threews-cli/internal/credential"
	"github.com/nirholas/threews-cli/internal/output"
	"github.com/spf13/cobra"
)

// Options injects everything the commands touch outside the process, so tests
// run the real command tree against a local server and in-memory stores.
type Options struct {
	In      io.Reader
	Out     io.Writer
	Err     io.Writer
	Version string
	Config  config.Store
	Secrets credential.Store
	// HTTP overrides the transport for commands that call three.ws; nil uses
	// the default client.
	HTTP *http.Client
	// Terminal reports whether stdout is an interactive terminal.
	Terminal func() bool
	// ReadSecret reads a hidden line from the terminal.
	ReadSecret func() (string, error)
}

type globalFlags struct {
	profile string
	apiURL  string
	output  string
	yes     bool
}

// App holds the state shared by every command.
type App struct {
	opts  Options
	flags globalFlags
}

// usageError marks a mistake in how the command was invoked (exit code 2).
type usageError struct{ message string }

func (e *usageError) Error() string { return e.message }

func usagef(format string, args ...any) error { return &usageError{message: fmt.Sprintf(format, args...)} }

// Run executes the CLI and returns the process exit code. Errors are printed
// to stderr with a hint when one applies.
func Run(opts Options, args []string) int {
	root := New(opts)
	root.SetArgs(args)
	err := root.ExecuteContext(context.Background())
	if err == nil {
		return api.ExitOK
	}
	fmt.Fprintln(opts.Err, "Error: "+err.Error())
	if hint := api.Hint(err); hint != "" {
		fmt.Fprintln(opts.Err, hint)
	}
	var usage *usageError
	if errors.As(err, &usage) {
		return api.ExitUsage
	}
	return api.ExitCode(err)
}

// New builds the root command.
func New(opts Options) *cobra.Command {
	if opts.Terminal == nil {
		opts.Terminal = func() bool { return false }
	}
	a := &App{opts: opts}
	root := &cobra.Command{
		Use:   "threews",
		Short: "Command line for the three.ws API",
		Long: "threews calls the three.ws API from your terminal: agents, runs, automations,\n" +
			"webhooks, skills, market intelligence and everything else in the OpenAPI contract.\n\n" +
			"Authenticate with `threews auth login` or the " + credential.EnvironmentToken + " environment variable.\n" +
			"Operations that can spend money print what they do and need --yes.",
		Version:       opts.Version,
		SilenceUsage:  true,
		SilenceErrors: true,
	}
	root.SetIn(opts.In)
	root.SetOut(opts.Out)
	root.SetErr(opts.Err)
	root.SetFlagErrorFunc(func(_ *cobra.Command, err error) error { return &usageError{message: err.Error()} })
	root.SetVersionTemplate("threews {{.Version}}\n")
	flags := root.PersistentFlags()
	flags.StringVar(&a.flags.profile, "profile", "", "profile to use (default: the current profile, or "+envProfile+")")
	flags.StringVar(&a.flags.apiURL, "api-url", "", "three.ws origin to call (default: the profile's, or "+envAPIURL+")")
	flags.StringVarP(&a.flags.output, "output", "o", "", "output format: table, json or yaml (default: table on a terminal, json in a pipe)")
	flags.BoolVar(&a.flags.yes, "yes", false, "confirm an operation that can spend money, after reading what it will do")
	root.AddCommand(a.authCommand(), a.profileCommand(), a.apiCommand(), a.contractCommand(), a.versionCommand())
	a.addCatalog(root)
	return root
}

const (
	envAPIURL  = "THREE_WS_API_URL"
	envProfile = "THREE_WS_PROFILE"
)

func (a *App) versionCommand() *cobra.Command {
	return &cobra.Command{
		Use:   "version",
		Short: "Print the CLI version",
		Args:  cobra.NoArgs,
		RunE: func(*cobra.Command, []string) error {
			_, err := fmt.Fprintf(a.opts.Out, "threews %s\n", a.opts.Version)
			return err
		},
	}
}

// format resolves the output format for this invocation.
func (a *App) format() (string, error) {
	value := a.flags.output
	if value == "" {
		return output.Default(a.opts.Terminal()), nil
	}
	if !output.Valid(value) {
		return "", usagef("unknown output format %q (use table, json or yaml)", value)
	}
	return value, nil
}

// target is the origin and profile one invocation talks to.
type target struct {
	Profile    string
	URL        string
	ProfileURL string
}

func (a *App) target(ctx context.Context) (target, error) {
	cfg, err := a.loadConfig(ctx)
	if err != nil {
		return target{}, err
	}
	name := firstNonEmpty(a.flags.profile, os.Getenv(envProfile), cfg.CurrentProfile)
	profile, ok := cfg.Profiles[name]
	if !ok {
		return target{}, usagef("profile %q does not exist; create it with `threews profile add %s --api-url <origin>`", name, name)
	}
	result := target{Profile: name, URL: profile.APIURL, ProfileURL: profile.APIURL}
	if override := firstNonEmpty(a.flags.apiURL, os.Getenv(envAPIURL)); override != "" {
		normalized, err := config.NormalizeAPIURL(override)
		if err != nil {
			return target{}, usagef("API URL: %v", err)
		}
		result.URL = normalized
	}
	return result, nil
}

func (a *App) loadConfig(ctx context.Context) (config.Config, error) {
	unlock, err := a.opts.Config.Lock(ctx)
	if err != nil {
		return config.Config{}, err
	}
	defer unlock()
	return a.opts.Config.Load()
}

// credential returns the key to send for a target, or nil when none applies.
// A key stored in the keychain belongs to its profile's origin and is never
// sent to a different one; only THREE_WS_API_KEY, which the caller set for
// this process, travels with --api-url.
func (a *App) credential(t target, mode contract.AuthMode) (*credential.Credential, error) {
	if value := os.Getenv(credential.EnvironmentToken); value != "" {
		cred, err := credential.Parse(value)
		if err != nil {
			return nil, usagef("%s: %v", credential.EnvironmentToken, err)
		}
		return &cred, nil
	}
	if t.URL != t.ProfileURL {
		return nil, nil
	}
	cred, err := a.opts.Secrets.Get(t.Profile)
	switch {
	case err == nil:
		return &cred, nil
	case errors.Is(err, credential.ErrNotFound):
		return nil, nil
	case mode == contract.AuthRequired:
		return nil, err
	}
	return nil, nil
}

func (a *App) client(t target, cred *credential.Credential) *api.Client {
	client := api.NewClient(t.URL, cred, "threews-cli/"+a.opts.Version)
	if a.opts.HTTP != nil {
		client.HTTP = a.opts.HTTP
	}
	return client
}

func firstNonEmpty(values ...string) string {
	for _, value := range values {
		if strings.TrimSpace(value) != "" {
			return value
		}
	}
	return ""
}
