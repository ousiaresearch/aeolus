# Aeolus

Aeolus is an independent AI agent harness for Google Antigravity CLI (`agy`). Work in a terminal, or check in through Telegram, Discord, or a mobile browser when you're away from your desk.

Aeolus handles the interface, local profiles, and jobs you want to leave running. `agy` still signs you in and runs the models. Aeolus doesn't add model access or quota, and it isn't affiliated with Google.

[Quick start](#quick-start) · [Releases](https://github.com/ousiaresearch/aeolus-agent/releases) · [The Far Watch](https://ousiaresearch.xyz/development/aeolus/)

## Quick start

On macOS or Linux (arm64 or x64), install [Antigravity CLI](https://antigravity.google), sign in with `agy login`, and make sure `agy` and Python 3.9+ are on your `PATH`. You don't need Bun for the standalone release.

Download the installer, then run it:

```sh
curl -fsSLo aeolus-install.sh https://raw.githubusercontent.com/ousiaresearch/aeolus-agent/main/install.sh
sh aeolus-install.sh
```

The installer verifies the release checksum, puts `aeolus` in `~/.local/bin`, and tries to install the bundled `aeolus-guard` plugin if `agy` is available. Follow its `PATH` instructions if your shell can't find the command.

```sh
aeolus init
aeolus doctor
aeolus
```

`init` guides you through setup. `doctor` checks the local install and your `agy` connection. The last command opens the terminal workspace.

For manual downloads, use the [release assets](https://github.com/ousiaresearch/aeolus-agent/releases/latest). The [Homebrew formula source](Formula/aeolus.rb) records the same platform archives.

## Leave a watch running

One failed response isn't always an outage. In [The Far Watch](https://ousiaresearch.xyz/development/aeolus/), Aeolus waited for two failed HTTP checks before reporting a problem. The recording shows the first failure, the alert, and the recovery. The probe checks the endpoint without asking a model; it doesn't repair the service.

- [Operate Aeolus](plugins/aeolus-guard/skills/aeolus-agent/references/operations.md): profiles, watches, scheduled work, memory, and remote access.
- [Run it on a server](docs/VPS_DEPLOY.md): setup for Telegram, Discord, and mobile browser access.
- [Use the desktop shell](desktop/README.md): the separate Electron app.
- [Build from source](plugins/aeolus-guard/skills/aeolus-agent/references/development.md): source layout, build, and isolated test instructions.

## License

[MIT](LICENSE). Aeolus uses [OpenTUI](https://github.com/anomalyco/opentui) and takes inspiration from [Hermes Agent](https://github.com/NousResearch/hermes-agent).

<p align="center">
  <a href="https://ousiaresearch.xyz">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/ousia-seal-masthead-dark.svg" />
      <source media="(prefers-color-scheme: light)" srcset="./docs/assets/ousia-seal-masthead-light.svg" />
      <img src="./docs/assets/ousia-seal-masthead-light.svg" alt="Ousia Research — orbital seal with masthead" width="240" />
    </picture>
  </a>
</p>
<p align="center">
  <sub>Built by <a href="https://ousiaresearch.xyz">Ousia Research</a> · What we study, we build.</sub>
</p>
