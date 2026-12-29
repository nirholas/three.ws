// Command threews is the command line for the three.ws API.
package main

import (
	"os"

	"github.com/nirholas/threews-cli/internal/app"
	"github.com/nirholas/threews-cli/internal/config"
	"github.com/nirholas/threews-cli/internal/credential"
	"golang.org/x/term"
)

// version, commit and date are set by goreleaser through -ldflags.
var (
	version = "dev"
	commit  = "none"
	date    = "unknown"
)

func main() {
	store, err := config.NewFileStore()
	if err != nil {
		os.Stderr.WriteString("Error: " + err.Error() + "\n")
		os.Exit(1)
	}
	opts := app.Options{
		In:      os.Stdin,
		Out:     os.Stdout,
		Err:     os.Stderr,
		Version: version,
		Config:  store,
		Secrets: credential.KeyringStore{},
		Terminal: func() bool {
			return term.IsTerminal(int(os.Stdout.Fd()))
		},
	}
	if term.IsTerminal(int(os.Stdin.Fd())) {
		opts.ReadSecret = func() (string, error) {
			value, err := term.ReadPassword(int(os.Stdin.Fd()))
			return string(value), err
		}
	}
	os.Exit(app.Run(opts, os.Args[1:]))
}
