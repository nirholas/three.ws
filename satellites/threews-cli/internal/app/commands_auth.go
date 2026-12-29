package app

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"os"
	"strings"

	contract "github.com/nirholas/threews-cli/api"
	"github.com/nirholas/threews-cli/internal/api"
	"github.com/nirholas/threews-cli/internal/credential"
	"github.com/nirholas/threews-cli/internal/output"
	"github.com/spf13/cobra"
)

func (a *App) authCommand() *cobra.Command {
	root := &cobra.Command{
		Use:   "auth",
		Short: "Sign in with a three.ws API key",
		Long: "Create an API key in the three.ws dashboard, then store it with `threews auth login`.\n" +
			"The key is kept in the operating-system credential store, never in a file.\n" +
			"For CI and containers set " + credential.EnvironmentToken + " instead; it overrides any stored key.",
	}
	var noVerify bool
	login := &cobra.Command{
		Use:   "login",
		Short: "Store an API key for the current profile",
		Long: "Reads the key from a hidden prompt on a terminal, or from the first line of stdin in a pipe:\n" +
			"  printf '%s\\n' \"$KEY\" | threews auth login\n" +
			"The key is checked against GET /api/v1/me before it is stored.",
		Args: cobra.NoArgs,
		RunE: func(cmd *cobra.Command, args []string) error {
			t, err := a.target(cmd.Context())
			if err != nil {
				return err
			}
			if t.URL != t.ProfileURL {
				return usagef("login stores a key for the profile's own origin (%s); add a profile for %s with `threews profile add`", t.ProfileURL, t.URL)
			}
			value, err := a.readKey()
			if err != nil {
				return err
			}
			cred, err := credential.Parse(value)
			if err != nil {
				return usagef("%v", err)
			}
			if !noVerify {
				if _, err := a.whoami(cmd.Context(), t, &cred); err != nil {
					var apiErr *api.Error
					if errors.As(err, &apiErr) && apiErr.Status == 403 {
						fmt.Fprintln(a.opts.Err, "Warning: the key is valid but cannot read /api/v1/me; storing it anyway.")
					} else {
						return fmt.Errorf("the key was not stored: %w", err)
					}
				}
			}
			if err := a.opts.Secrets.Set(t.Profile, cred); err != nil {
				return err
			}
			fmt.Fprintf(a.opts.Out, "Stored an API key for profile %q (%s).\n", t.Profile, t.URL)
			return nil
		},
	}
	login.Flags().BoolVar(&noVerify, "no-verify", false, "store the key without checking it against three.ws")
	logout := &cobra.Command{
		Use:   "logout",
		Short: "Remove the stored API key for the current profile",
		Args:  cobra.NoArgs,
		RunE: func(cmd *cobra.Command, args []string) error {
			t, err := a.target(cmd.Context())
			if err != nil {
				return err
			}
			err = a.opts.Secrets.Delete(t.Profile)
			switch {
			case errors.Is(err, credential.ErrNotFound):
				fmt.Fprintf(a.opts.Out, "No stored key for profile %q.\n", t.Profile)
			case err != nil:
				return err
			default:
				fmt.Fprintf(a.opts.Out, "Removed the stored key for profile %q.\n", t.Profile)
			}
			if a.envKey() {
				fmt.Fprintf(a.opts.Err, "%s is still set in this shell and still applies.\n", credential.EnvironmentToken)
			}
			return nil
		},
	}
	var offline bool
	status := &cobra.Command{
		Use:   "status",
		Short: "Show which key applies and who it belongs to",
		Args:  cobra.NoArgs,
		RunE: func(cmd *cobra.Command, args []string) error {
			t, err := a.target(cmd.Context())
			if err != nil {
				return err
			}
			cred, source, err := a.statusCredential(t)
			if err != nil {
				return err
			}
			fmt.Fprintf(a.opts.Out, "profile  %s\norigin   %s\n", t.Profile, t.URL)
			if cred == nil {
				fmt.Fprintln(a.opts.Out, "key      none")
				return &api.Error{Code: "missing_credential", Message: "not signed in. Run `threews auth login` or set " + credential.EnvironmentToken + "."}
			}
			fmt.Fprintf(a.opts.Out, "key      %s (%s)\n", mask(cred.Value), source)
			if offline {
				return nil
			}
			body, err := a.whoami(cmd.Context(), t, cred)
			if err != nil {
				return err
			}
			format, err := a.format()
			if err != nil {
				return err
			}
			return output.Write(a.opts.Out, format, body)
		},
	}
	status.Flags().BoolVar(&offline, "offline", false, "show the local state only, without calling three.ws")
	root.AddCommand(login, logout, status)
	return root
}

func (a *App) envKey() bool { return os.Getenv(credential.EnvironmentToken) != "" }

func (a *App) statusCredential(t target) (*credential.Credential, string, error) {
	cred, source, err := credential.Resolve(a.opts.Secrets, t.Profile)
	switch {
	case err == nil:
		if source == "keyring" && t.URL != t.ProfileURL {
			return nil, "", nil
		}
		return &cred, source, nil
	case errors.Is(err, credential.ErrNotFound):
		return nil, "", nil
	}
	return nil, "", err
}

func (a *App) whoami(ctx context.Context, t target, cred *credential.Credential) ([]byte, error) {
	operation, ok := api.Lookup("meGet")
	if !ok || operation.Auth != contract.AuthRequired {
		return nil, errors.New("pinned contract has no authenticated identity operation")
	}
	response, err := a.client(t, cred).Do(ctx, operation, api.Request{})
	if err != nil {
		return nil, err
	}
	return response.Body, nil
}

func (a *App) readKey() (string, error) {
	if a.opts.ReadSecret != nil {
		fmt.Fprint(a.opts.Err, "three.ws API key: ")
		value, err := a.opts.ReadSecret()
		fmt.Fprintln(a.opts.Err)
		if err != nil {
			return "", fmt.Errorf("read API key: %w", err)
		}
		return strings.TrimSpace(value), nil
	}
	line, err := bufio.NewReader(a.opts.In).ReadString('\n')
	if err != nil && line == "" {
		return "", usagef("no API key on stdin; pipe one in or run on a terminal")
	}
	return strings.TrimSpace(line), nil
}

// mask shows enough of a key to recognise it and never enough to use it.
func mask(value string) string {
	if len(value) <= 12 {
		return "****"
	}
	return value[:8] + "..." + value[len(value)-4:]
}
