# OpenCode Codex Setup

Portable, zero-dependency Node.js tool that configures **Codex** to use your **OpenCode** models with your OpenCode API key (`oc_sk_...`).

It replaces the old session-reuse workaround: only a real OpenCode API key is used.

## What the program does

1. **Detects Codex** (CLI and/or Desktop app). If Codex is not installed anywhere, it offers to install it:
   - the **Codex Desktop app (GUI)** — via `winget`/Microsoft Store (`9PLM9XGG6VKS`), otherwise by opening the official download page;
   - the **Codex CLI** — `npm install -g @openai/codex`, falling back to `winget install --id OpenAI.Codex`, then the official installer (macOS/Linux);
   - or skip for now.
   **OpenCode does not need to be installed**: only your OpenCode API key is required.
2. **Handles the OpenCode API key**:
   - if an `OPENCODE_API_KEY` is already configured, it shows it masked and asks whether you want to replace it;
   - otherwise it prompts for the key (hidden input) and validates it against OpenCode;
   - it fetches the list of models available for that key.
3. **Stores the key** in the `OPENCODE_API_KEY` user environment variable (Windows user registry, or a managed block in your shell profile on macOS/Linux).
4. **Updates the Codex config** (`$CODEX_HOME/config.toml`, default `~/.codex/config.toml`):
   - primary provider `opencode-go` (plus an `opencode` alias with the same endpoint/key so older chats created with either id keep working) pointing to `https://opencode.ai/inference/openai/v1` with **command-backed auth** (`[model_providers.<id>.auth]`);
   - `model_catalog_url` pointing to OpenCode's Codex model catalog, refreshed live by Codex (on launch, on window focus, and through the background refresh worker) so models show up and can be selected in Codex's `/model` picker;
   - default model = your current model if it is still in the catalog, otherwise the first model from the catalog;
   - **Windows sandbox check**: if the installed Codex Desktop Store package (MSIX) is one of the builds affected by the elevated-sandbox regression (Windows error 3/1920 when launching the sandbox command runner from `WindowsApps`, [openai/codex#69384](https://github.com/openai/codex/issues/69384) / [#65658](https://github.com/openai/codex/issues/65658)) and `config.toml` uses `[windows] sandbox = "elevated"` (or leaves it unset), the setup sets `[windows] sandbox = "unelevated"` so Codex commands work again. Fully quit Codex (tray → Exit) and reopen it afterwards; you can switch back to `"elevated"` once Codex is updated.
   - Settings and sections added to `config.toml` by Codex (marketplaces, plugins, MCP servers, `[windows]`, `[desktop]`, `notify`, etc.) are preserved, even when Codex inserted them between the setup's marker comments.
5. **Backs up** the previous Codex config before changing it (`config.toml.bak-YYYYMMDD-HHMMSS`).

Nothing is hardcoded to your machine: the Codex home comes from `--codex-home`, then `CODEX_HOME`, then `~/.codex`. Codex is looked up on `PATH`, in the global npm prefix, in WinGet links, and in the Microsoft Store package (`Get-AppxPackage`).

## Requirements

- **Node.js 18+** (to run the program).
- **Codex** (the program offers to install it if missing).
- A personal OpenCode API key: Console → **Account → Personal API keys → Add API key** (`oc_sk_...`). The full key is shown only once.

## Usage

```bash
node index.js
```

or, on Windows:

```bat
run.cmd
```

The interface is in French or English depending on your system language (override with `--lang fr` / `--lang en`).

### Standalone Windows executable (no Node.js required)

Grab `opencode-codex-setup.exe` from the [latest GitHub release](https://github.com/Timothee-Robin/opencode-codex-setup/releases/latest) and double-click it (or run it from a terminal). It bundles Node.js and does not require installing anything else besides Codex itself.

When the setup runs from the standalone executable, it copies itself to `$CODEX_HOME/opencode-auth.exe` and uses `--print-api-key` as Codex's command-backed auth helper, so the key keeps working even if you move or delete the original setup file.

### Options

| Option | Description |
|---|---|
| `--codex-home <dir>` | Codex home directory to configure (default: `CODEX_HOME` or `~/.codex`) |
| `--api-key <key>` | Provide the key directly (useful for scripted deployments) |
| `--model <slug>` | Force the default model, e.g. `opencode-go/kimi-k3` |
| `--catalog-url <url>` | Codex model catalog URL |
| `--lang <fr\|en>` | Interface language |
| `--help`, `--version` | Help / version |

Equivalent environment variables: `CODEX_HOME`, `OPENCODE_API_KEY`, `OPENCODE_CATALOG_URL`, `OPENCODE_INFERENCE_BASE_URL`, `SETUP_LANG`.

### Re-running the program

If an API key is already stored, the program shows it (masked) and asks:

```text
An OpenCode API key is already configured: oc_sk_1…abcd
Do you want to replace it? [y/N]
```

- `N` (or Enter): keep the existing key and just verify the config.
- `y`: prompt for and validate a new key before saving it (the old key stays in place if the new one is invalid).

## Why command-backed auth (`auth`) instead of `env_key`

Codex Desktop sends `api_key_model_discovery: false` at startup: with `env_key` auth, the remote `model_catalog_url` is ignored by the desktop app (empty picker / “Custom”), even though the CLI sees the models (openai/codex#54881). With **command-backed auth** (`[model_providers.<id>.auth]`), Codex Desktop loads and refreshes `model_catalog_url` normally — models stay up to date in real time (on launch, on window focus, and via Codex's refresh worker roughly every 4 min 30 s).

The program therefore installs:

- `$CODEX_HOME/opencode-auth.js`: a small Node helper that prints the API key;
- `$CODEX_HOME/opencode-api-key.txt`: the API key (restricted permissions), read by the helper when `OPENCODE_API_KEY` is not present in the environment;
- `[model_providers.opencode-go.auth]` (and the `opencode` alias) with `command` = the Node binary that ran the setup, `args` = the helper, `refresh_interval_ms = 240000`.

## Files created / modified

- `$CODEX_HOME/config.toml`: managed blocks between the `# >>> opencode-codex-setup >>>` and `# <<< opencode-codex-setup provider <<<` markers. All other settings (plugins, MCP servers, notifications, etc.) are preserved. Existing `[model_providers.opencode-go]` / `[model_providers.opencode]` tables (and their `.auth` sub-tables) are cleanly replaced.
- `$CODEX_HOME/opencode-auth.js` + `$CODEX_HOME/opencode-api-key.txt`: command-backed auth helper and its key file.
- `$CODEX_HOME/config.toml.bak-...`: automatic backup before modification.
- `OPENCODE_API_KEY` user environment variable (preferred by the helper when defined).

After setup, **restart Codex** (desktop app or terminal) so it picks up the new environment variable and config. Then use `/model` in Codex to pick any available OpenCode model.

## Project structure

```text
opencode-codex-setup/
├── index.js                  # entry point
├── run.cmd / run.sh          # convenience launchers
├── assets/
│   └── opencode-auth.js      # helper copied into $CODEX_HOME for command-backed auth
├── src/
│   ├── cli.js                # flow: Codex detection/install, key, config, summary
│   ├── i18n.js               # French / English messages
│   ├── ui.js                 # prompts, hidden input, colors
│   ├── paths.js              # dynamic path resolution (CODEX_HOME, etc.)
│   ├── env-store.js          # persistent read/write of OPENCODE_API_KEY
│   ├── codex-config.js       # managed-block TOML patching (idempotent)
│   ├── opencode-api.js       # key validation + OpenCode model catalog
│   └── codex-install.js      # Codex GUI/CLI detection and installation
└── test/                     # unit tests (node --test)
```

## Tests

```bash
npm test
```

## Building the standalone executable

```bash
npm install
npm run build:exe
```

The output is `dist/opencode-codex-setup.exe`. Pushing a `v*` tag (or running the Release workflow manually) builds and attaches it to a GitHub release via `.github/workflows/release.yml`.

## Uninstall / roll back

1. Restore `config.toml` from the `config.toml.bak-...` backup.
2. Remove the `OPENCODE_API_KEY` user environment variable.
3. In Codex, your original settings (OpenAI/ChatGPT provider, voice, etc.) become active again.
