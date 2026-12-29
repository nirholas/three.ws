# Contributing

Thanks for helping. Bug fixes, documentation and new examples are all welcome.

## Before you start

- For a bug, [open an issue](https://github.com/nirholas/three.ws/issues) with the steps to reproduce it, what you expected and what happened. Add the model file if it matters and you can share it.
- For a new feature or a new dependency, ask in [Discussions](https://github.com/nirholas/three.ws/discussions) first.
- Never report a security problem in public. Use [SECURITY.md](./.github/SECURITY.md).

## Make a change

1. Fork the repository and create a branch.
2. Work inside one folder where you can. Each folder is its own project with its own README and tests.
3. Install and test there:

   ```bash
   cd packages/forge
   npm install
   npm test
   ```

4. Update the README and examples if behavior changed.
5. Open a pull request against `main`.

## Guidelines

- Keep a pull request to one subject.
- Add a test for a bug you fix.
- Tests must run without real keys and without spending money.
- Never commit keys, tokens or personal data.
- Code copied from another project needs a compatible licence, and its notice must stay with it.
- Changes to a file format or protocol in [specs](./specs) need a new version number if they break older readers.

Commit messages follow this form: `fix: handle empty prompts`. Common prefixes are `feat`, `fix`, `docs`, `refactor`, `test` and `chore`.

## Skills

To add a skill for three.ws agents, see [community-skills/CONTRIBUTING.md](./community-skills/CONTRIBUTING.md).

## Conduct and licence

Everyone follows the [Code of Conduct](./CODE_OF_CONDUCT.md). Your contributions are licensed under the [Apache License 2.0](./LICENSE), or under the folder's own licence if it has one.
