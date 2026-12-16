export type CompletionShell = "bash" | "zsh" | "fish";

export const AEOLUS_SUBCOMMANDS = [
  "init",
  "setup",
  "onboard",
  "embody",
  "presence",
  "briefing",
  "remind",
  "connect",
  "project",
  "recall",
  "mission",
  "journal",
  "people",
  "flow",
  "quota",
  "spawn",
  "fleet",
  "pack",
  "watch",
  "tools",
  "voice",
  "doctor",
  "memory",
  "skill",
  "backup",
  "sandbox",
  "daemon",
  "remote",
  "gateway",
  "discord",
  "search",
  "insights",
  "schedule",
  "kanban",
  "pairing",
  "webhook",
  "plugin",
  "mcp-tools",
  "completion",
  "upgrade",
] as const;

export const AEOLUS_GLOBAL_FLAGS = [
  "--profile",
  "--cwd",
  "--theme",
  "--preset",
  "--model",
  "--effort",
  "--mode",
  "--resume",
  "--worktree",
  "--inline",
  "--process-per-session",
  "--sandbox",
  "--yolo",
  "--disable-telemetry",
  "--no-default-customizations",
  "--agent",
  "--add-dir",
  "--ide-mcp-port",
  "--log-file",
  "--remote-control",
  "--version",
  "--help",
] as const;

export function parseCompletionShell(input: string | undefined): CompletionShell | null {
  const norm = (input ?? "").trim().toLowerCase();
  if (norm === "bash" || norm === "zsh" || norm === "fish") return norm;
  return null;
}

export function generateShellCompletion(shell: CompletionShell): string {
  const subs = AEOLUS_SUBCOMMANDS.join(" ");
  const flags = AEOLUS_GLOBAL_FLAGS.join(" ");

  if (shell === "bash") {
    return `# aeolus bash completion — add via: eval "$(aeolus completion bash)"
_aeolus_completions() {
  local cur prev cmd
  COMPREPLY=()
  cur="\${COMP_WORDS[COMP_CWORD]}"
  prev="\${COMP_WORDS[COMP_CWORD-1]}"
  cmd="\${COMP_WORDS[1]}"

  if [[ \${COMP_CWORD} -eq 1 ]]; then
    COMPREPLY=( $(compgen -W "${subs} ${flags}" -- "\${cur}") )
    return 0
  fi

  case "\${cmd}" in
    daemon|remote|gateway)
      COMPREPLY=( $(compgen -W "install uninstall start stop restart status logs --telegram --web --tunnel --port --host --no-tunnel --no-qr --detach --set-token --allow-user" -- "\${cur}") )
      return 0
      ;;
    setup)
      COMPREPLY=( $(compgen -W "auth plugin theme model identity mcp import --express --full --quick --minimal --reset --non-interactive" -- "\${cur}") )
      return 0
      ;;
    schedule)
      COMPREPLY=( $(compgen -W "list add run tick rm" -- "\${cur}") )
      return 0
      ;;
    kanban)
      COMPREPLY=( $(compgen -W "list ready add dep move rm" -- "\${cur}") )
      return 0
      ;;
    pairing)
      COMPREPLY=( $(compgen -W "list approve revoke clear" -- "\${cur}") )
      return 0
      ;;
    webhook)
      COMPREPLY=( $(compgen -W "list add rm" -- "\${cur}") )
      return 0
      ;;
    plugin)
      COMPREPLY=( $(compgen -W "install validate path" -- "\${cur}") )
      return 0
      ;;
    completion)
      COMPREPLY=( $(compgen -W "bash zsh fish" -- "\${cur}") )
      return 0
      ;;
    upgrade)
      COMPREPLY=( $(compgen -W "--check" -- "\${cur}") )
      return 0
      ;;
  esac

  COMPREPLY=( $(compgen -W "${flags}" -- "\${cur}") )
}
complete -F _aeolus_completions aeolus
`;
  }

  if (shell === "zsh") {
    return `#compdef aeolus
# aeolus zsh completion — add via: eval "$(aeolus completion zsh)"

_aeolus() {
  local -a subcommands
  subcommands=(
    'init:Guided 45-second terminal onboarding & setup wizard'
    'setup:Guided TUI onboarding & configuration wizard'
    'onboard:Start or manage First-Breath chat onboarding'
    'embody:Design, animate & compile companion 8-frame pixel sprites'
    'presence:Manage proactive companion/ops presence'
    'briefing:Daily briefing & morning/evening ritual'
    'remind:Natural-language reminders'
    'connect:1-click OAuth app connections via Composio'
    'project:Bookmark & switch workspaces'
    'recall:Zero-key local FTS5 Deep Recall knowledge vault'
    'mission:Autonomous multi-step background missions'
    'journal:Companion journal & habit streaks'
    'people:People & commitments continuity graph'
    'flow:Event-driven automation flows'
    'quota:Smart first-party quota floor & pool autopilot'
    'spawn:1-command isolated specialist provisioning'
    'fleet:View, coordinate, council & control agent profiles'
    'pack:Browse, inspect, install & export Specialist Packs'
    'watch:Zero-token HTTP/command watch probes'
    'tools:Manage optional BYO tooling keys (0o600 vault)'
    'voice:Manage Voice Presence TTS & modes'
    'doctor:Audit harness health & self-heal (--fix)'
    'memory:Inspect living memory, weekly digest & dream audit'
    'skill:Security-audited skill installer (SG-01..12)'
    'backup:AES-256-GCM encrypted portable backup & restore'
    'sandbox:Sync .aeolus/policy.json to native agy OS sandbox'
    'daemon:Manage background launchd/systemd remote hub'
    'remote:Run Mobile Web Companion PWA + HTTPS tunnel'
    'gateway:Run Telegram Bot Gateway'
    'discord:Run native zero-dep Discord Bot Gateway'
    'search:Full-text FTS5 search across sessions'
    'insights:Print pool, cache-hit, tool & workspace telemetry'
    'schedule:Manage scheduled agy -p cron automations'
    'kanban:Manage durable SQLite Kanban DAG tasks'
    'pairing:Manage Telegram DM pairing codes & users'
    'webhook:Manage HMAC-SHA256 inbound webhook triggers'
    'plugin:Install or validate bundled aeolus-guard AGY plugin'
    'mcp-tools:Run built-in aeolus-tools stdio MCP server'
    'completion:Generate shell completion script (bash|zsh|fish)'
    'upgrade:Check for latest Aeolus release & upgrade instructions'
  )

  local -a global_flags
  global_flags=(
    '--profile[Isolate state under profile]:profile:'
    '--cwd[Working directory]:directory:_files -/'
    '--theme[Pin initial theme]:theme:'
    '--preset[Eikon render preset]:preset:(braille d30)'
    '--model[Startup model override]:model:'
    '--effort[Reasoning effort]:effort:(none low medium high xhigh max)'
    '--mode[Execution mode]:mode:(default accept-edits auto plan)'
    '--resume[Resume Antigravity session ID]:session:'
    '--worktree[Launch inside isolated git worktree]'
    '--inline[Split-footer inline terminal mode (preserve scrollback)]'
    '--process-per-session[Isolated ACP worker per workspace tab]'
    '--sandbox[Launch agy acp with terminal sandbox enabled]'
    '--yolo[Pass --dangerously-skip-permissions to agy acp]'
    '--remote-control[Auto-start native agy remote-control]'
    '--version[Print Aeolus version]'
    '--help[Show help]'
  )

  if (( CURRENT == 2 )); then
    _describe 'command' subcommands
    _arguments $global_flags
    return
  fi

  case "$words[2]" in
    daemon|remote|gateway)
      _values 'action' install uninstall start stop restart status logs
      ;;
    setup)
      _values 'section' auth plugin theme model identity mcp import --express --full --quick --minimal --reset --non-interactive
      ;;
    schedule)
      _values 'action' list add run tick rm
      ;;
    kanban)
      _values 'action' list ready add dep move rm
      ;;
    pairing)
      _values 'action' list approve revoke clear
      ;;
    webhook)
      _values 'action' list add rm
      ;;
    plugin)
      _values 'action' install validate path
      ;;
    completion)
      _values 'shell' bash zsh fish
      ;;
    upgrade)
      _values 'flag' --check
      ;;
    *)
      _arguments $global_flags
      ;;
  esac
}

compdef _aeolus aeolus
`;
  }

  return `# aeolus fish completion — save to ~/.config/fish/completions/aeolus.fish
complete -c aeolus -f
complete -c aeolus -n "__fish_use_subcommand" -a "init" -d "Guided 45s onboarding wizard"
complete -c aeolus -n "__fish_use_subcommand" -a "setup" -d "Guided TUI setup wizard"
complete -c aeolus -n "__fish_use_subcommand" -a "onboard" -d "First-Breath onboarding"
complete -c aeolus -n "__fish_use_subcommand" -a "embody" -d "Companion pixel sprite studio"
complete -c aeolus -n "__fish_use_subcommand" -a "presence" -d "Proactive presence settings"
complete -c aeolus -n "__fish_use_subcommand" -a "briefing" -d "Daily briefing"
complete -c aeolus -n "__fish_use_subcommand" -a "remind" -d "Natural-language reminders"
complete -c aeolus -n "__fish_use_subcommand" -a "connect" -d "Composio OAuth app hub"
complete -c aeolus -n "__fish_use_subcommand" -a "project" -d "Workspace bookmarks"
complete -c aeolus -n "__fish_use_subcommand" -a "recall" -d "Local FTS5 Deep Recall vault"
complete -c aeolus -n "__fish_use_subcommand" -a "mission" -d "Autonomous background missions"
complete -c aeolus -n "__fish_use_subcommand" -a "journal" -d "Companion journal & streaks"
complete -c aeolus -n "__fish_use_subcommand" -a "people" -d "People & commitments graph"
complete -c aeolus -n "__fish_use_subcommand" -a "flow" -d "Event-driven automation flows"
complete -c aeolus -n "__fish_use_subcommand" -a "quota" -d "Quota floor & pool autopilot"
complete -c aeolus -n "__fish_use_subcommand" -a "spawn" -d "Spawn isolated specialist profile"
complete -c aeolus -n "__fish_use_subcommand" -a "fleet" -d "Manage multi-agent fleet & council"
complete -c aeolus -n "__fish_use_subcommand" -a "pack" -d "Specialist Packs manager"
complete -c aeolus -n "__fish_use_subcommand" -a "watch" -d "Zero-token watch probes"
complete -c aeolus -n "__fish_use_subcommand" -a "tools" -d "Tool Secrets Vault (0o600)"
complete -c aeolus -n "__fish_use_subcommand" -a "voice" -d "Voice Presence TTS settings"
complete -c aeolus -n "__fish_use_subcommand" -a "doctor" -d "Health audit & --fix"
complete -c aeolus -n "__fish_use_subcommand" -a "memory" -d "Living memory, timeline & digest"
complete -c aeolus -n "__fish_use_subcommand" -a "skill" -d "Audited skill installer"
complete -c aeolus -n "__fish_use_subcommand" -a "backup" -d "Encrypted portable backup"
complete -c aeolus -n "__fish_use_subcommand" -a "sandbox" -d "Sync policy to native OS sandbox"
complete -c aeolus -n "__fish_use_subcommand" -a "daemon" -d "Manage background remote hub daemon"
complete -c aeolus -n "__fish_use_subcommand" -a "remote" -d "Run Mobile Web Companion PWA"
complete -c aeolus -n "__fish_use_subcommand" -a "gateway" -d "Run Telegram Bot Gateway"
complete -c aeolus -n "__fish_use_subcommand" -a "discord" -d "Run Discord Bot Gateway"
complete -c aeolus -n "__fish_use_subcommand" -a "search" -d "Full-text FTS5 session search"
complete -c aeolus -n "__fish_use_subcommand" -a "insights" -d "Print telemetry insights"
complete -c aeolus -n "__fish_use_subcommand" -a "schedule" -d "Manage scheduled automations"
complete -c aeolus -n "__fish_use_subcommand" -a "kanban" -d "Manage SQLite Kanban DAG tasks"
complete -c aeolus -n "__fish_use_subcommand" -a "pairing" -d "Manage Telegram pairing codes"
complete -c aeolus -n "__fish_use_subcommand" -a "webhook" -d "Manage HMAC-SHA256 webhook triggers"
complete -c aeolus -n "__fish_use_subcommand" -a "plugin" -d "Install/validate bundled aeolus-guard plugin"
complete -c aeolus -n "__fish_use_subcommand" -a "mcp-tools" -d "Run built-in aeolus-tools MCP server"
complete -c aeolus -n "__fish_use_subcommand" -a "completion" -d "Generate shell completion script"
complete -c aeolus -n "__fish_use_subcommand" -a "upgrade" -d "Check for latest Aeolus release & upgrade instructions"

complete -c aeolus -l inline -d "Split-footer inline terminal mode"
complete -c aeolus -l profile -d "Profile name"
complete -c aeolus -l cwd -d "Working directory"
complete -c aeolus -l theme -d "Initial theme"
complete -c aeolus -l preset -xa "braille d30" -d "Eikon render preset"
complete -c aeolus -l effort -xa "none low medium high xhigh max" -d "Reasoning effort"
complete -c aeolus -l mode -xa "default accept-edits auto plan" -d "Execution mode"
complete -c aeolus -l worktree -d "Launch inside isolated git worktree"
complete -c aeolus -l sandbox -d "Enable terminal sandbox"
complete -c aeolus -l version -d "Print Aeolus version"
complete -c aeolus -l help -d "Show help"

complete -c aeolus -n "__fish_seen_subcommand_from daemon remote gateway" -a "install uninstall start stop restart status logs"
complete -c aeolus -n "__fish_seen_subcommand_from webhook" -a "list add rm"
complete -c aeolus -n "__fish_seen_subcommand_from completion" -a "bash zsh fish"
complete -c aeolus -n "__fish_seen_subcommand_from upgrade" -l check -d "Only check without installing"
`;
}
