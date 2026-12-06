<h1 align="center">Go Extras</h1>

<p align="center">
  <strong>Practical tools and libraries for Go.</strong><br>
  Code intelligence, static analysis, error handling and automation.
</p>

<p align="center">
  <a href="https://github.com/go-extras/goplsd">goplsd</a> ·
  <a href="https://github.com/go-extras/errx">errx</a> ·
  <a href="https://github.com/go-extras/nolintguard">nolintguard</a> ·
  <a href="https://github.com/go-extras/qtlint">qtlint</a> ·
  <a href="https://github.com/orgs/go-extras/repositories">All repositories</a>
</p>

Go Extras develops open-source tools for working with Go code and libraries
for building Go applications. The projects cover shared code analysis, focused
linters, structured errors, declarative workflows and data serialization.

### goplsd: one service for agents, editors and worktrees

[**goplsd**](https://github.com/go-extras/goplsd) runs a Go code-intelligence
service per user. Agents connect over MCP, editors over LSP, and related Git
worktrees can share an index instead of repeating the same package analysis.

<p align="center">
  <a href="https://github.com/go-extras/goplsd#measured-not-estimated">
    <img src="https://raw.githubusercontent.com/go-extras/goplsd/master/docs/readme/hero.gif" width="880" alt="goplsd shared-index architecture and published benchmark results for multiple agents working in related Git worktrees.">
  </a>
</p>

- **Share analysis across worktrees:** reuse package results and rebuild the
  packages affected by a saved edit.
- **Connect agents and editors:** MCP access to indexed navigation and native
  gopls tools, with isolated editor sessions for unsaved buffers.
- **Keep it running:** service installation for macOS, Linux and Windows.

The shared index focuses on definitions and references in saved files; native
gopls handles the broader tool set. The animation shows measured indexed-mode
workloads. See the [benchmark report](https://github.com/go-extras/goplsd/blob/master/docs/indexed-agent-acceptance.md)
and [current limits](https://github.com/go-extras/goplsd#limits) for the scope of
those results.

[Install goplsd](https://github.com/go-extras/goplsd/blob/master/docs/install.md) ·
[Read the runtime guide](https://github.com/go-extras/goplsd/blob/master/docs/runtime.md) ·
[Browse releases](https://github.com/go-extras/goplsd/releases)

### Tools and libraries

| Project | What it does |
| --- | --- |
| [**errx**](https://github.com/go-extras/errx) | Error classification through `errors.Is`, separate user-facing messages and structured attributes, with optional stack traces and JSON serialization. |
| [**errx-migrate**](https://github.com/go-extras/errx-migrate) | Type-aware migration from `pkg/errors` to `errx`, with a diff preview and markers for changes that need review. |
| [**nolintguard**](https://github.com/go-extras/nolintguard) | Enforce policies for `//nolint`, gosec and revive suppressions, including optional justification requirements. |
| [**qtlint**](https://github.com/go-extras/qtlint) | Find and fix common quicktest assertion patterns; available standalone or as a golangci-lint plugin. |
| [**godexer**](https://github.com/go-extras/godexer) | Run declarative YAML/JSON workflows with templates, conditions and extensible command types. **Alpha.** |
| [**tahwil**](https://github.com/go-extras/tahwil) | Encode and decode cyclic Go object graphs through a JSON-serializable representation. |
| [**elogrus**](https://github.com/go-extras/elogrus) | Send Logrus events to Elasticsearch using the official Go client. |

### Get involved

Start with the README and contribution guide in the relevant repository.
Bug reports, reproducible examples, tests, documentation and focused pull
requests are welcome. Each project documents its own API, compatibility and
license.

[Explore all repositories](https://github.com/orgs/go-extras/repositories).
