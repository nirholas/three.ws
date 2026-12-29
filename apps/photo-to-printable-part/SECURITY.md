# Security Policy

This tool runs Python code written by a language model. The sandbox
(`src/photo_to_part/sandbox.py` and `sandbox_child.py`) is the main security
boundary, so escapes from it are the most important thing to report.

## Reporting a vulnerability

Please **don't open a public issue**. Use GitHub's private reporting instead:
the **Security** tab of this repository, then **Report a vulnerability**.
Include the model output or `part.py` that escapes, your OS and Python
version, and what it was able to do.

You should get a reply within a week. Fixes go to `main`; there are no
maintained release branches.

## In scope

- Code in `part.py` that reads or writes files, opens sockets, starts
  processes, reaches the API key, or otherwise gets out of the sandbox
- Photo handling that leaks EXIF or GPS data
- Injection through text in photos that changes what the pipeline does

## Out of scope

- Running the tool as a service for untrusted users without the extra
  container or VM isolation the README recommends
- Costs from live runs within the `--max-usd` limit you set
