import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import { AGY_PASSTHROUGH_SUBCOMMANDS, parseCliArgs } from "../src/setup/cliArgs.js";

describe("Bucket 1 — Drop-in alias agy=aeolus CLI passthrough", () => {
  test("passes through every stock agy subcommand verbatim (including --help)", () => {
    for (const sub of AGY_PASSTHROUGH_SUBCOMMANDS) {
      const parsed = parseCliArgs([sub, "--help"]);
      expect(parsed.command).toBe("passthrough");
      expect(parsed.passthroughArgs).toEqual([sub, "--help"]);
    }
    const mcpList = parseCliArgs(["mcp", "list"]);
    expect(mcpList.command).toBe("mcp");
    expect(mcpList.subArgs).toEqual(["list"]);

    const convList = parseCliArgs(["conversations", "list"]);
    expect(convList.command).toBe("passthrough");
    expect(convList.passthroughArgs).toEqual(["conversations", "list"]);

    const usage = parseCliArgs(["usage"]);
    expect(usage.command).toBe("passthrough");
    expect(usage.passthroughArgs).toEqual(["usage"]);
  });

  test("routes `help <agy-subcmd>` to passthrough and bare `help` to Aeolus help", () => {
    expect(parseCliArgs(["help"]).command).toBe("help");

    const helpConv = parseCliArgs(["help", "conversations"]);
    expect(helpConv.command).toBe("passthrough");
    expect(helpConv.passthroughArgs).toEqual(["help", "conversations"]);

    const helpPlugin = parseCliArgs(["help", "plugin"]);
    expect(helpPlugin.command).toBe("passthrough");
    expect(helpPlugin.passthroughArgs).toEqual(["help", "plugin"]);
  });

  test("keeps Aeolus native plugin commands while passing through stock agy plugin commands", () => {
    expect(parseCliArgs(["plugin"]).command).toBe("plugin");
    expect(parseCliArgs(["plugin", "install"]).command).toBe("plugin");
    expect(parseCliArgs(["plugin", "install", "aeolus-guard"]).command).toBe("plugin");
    expect(parseCliArgs(["plugin", "validate"]).command).toBe("plugin");
    expect(parseCliArgs(["plugin", "validate", "aeolus-guard"]).command).toBe("plugin");
    expect(parseCliArgs(["plugin", "path"]).command).toBe("plugin");

    const pluginList = parseCliArgs(["plugin", "list"]);
    expect(pluginList.command).toBe("passthrough");
    expect(pluginList.passthroughArgs).toEqual(["plugin", "list"]);

    const pluginOther = parseCliArgs(["plugin", "install", "./custom-plugin"]);
    expect(pluginOther.command).toBe("passthrough");
    expect(pluginOther.passthroughArgs).toEqual(["plugin", "install", "./custom-plugin"]);

    const pluginEnable = parseCliArgs(["plugin", "enable", "some-plugin"]);
    expect(pluginEnable.command).toBe("passthrough");
    expect(pluginEnable.passthroughArgs).toEqual(["plugin", "enable", "some-plugin"]);

    const pluginHelp = parseCliArgs(["plugin", "--help"]);
    expect(pluginHelp.command).toBe("passthrough");
    expect(pluginHelp.passthroughArgs).toEqual(["plugin", "--help"]);
  });

  test("routes stock print/headless/session flags and bare prompts to passthrough", () => {
    const printShort = parseCliArgs(["-p", "summarize this repo"]);
    expect(printShort.command).toBe("passthrough");
    expect(printShort.passthroughArgs).toEqual(["-p", "summarize this repo"]);

    const printJson = parseCliArgs([
      "--print",
      "--output-format=json",
      "--json-schema",
      '{"type":"object"}',
      "--disable-slash-commands",
      "extract fields",
    ]);
    expect(printJson.command).toBe("passthrough");
    expect(printJson.passthroughArgs).toEqual([
      "--print",
      "--output-format=json",
      "--json-schema",
      '{"type":"object"}',
      "--disable-slash-commands",
      "extract fields",
    ]);

    const cont = parseCliArgs(["-c"]);
    expect(cont.command).toBe("passthrough");
    expect(cont.passthroughArgs).toEqual(["-c"]);

    const interactive = parseCliArgs(["-i", "inspect failing test"]);
    expect(interactive.command).toBe("passthrough");
    expect(interactive.passthroughArgs).toEqual(["-i", "inspect failing test"]);

    const remoteAgent = parseCliArgs(["--remote-agent", "--project", "proj-1", "--new-project"]);
    expect(remoteAgent.command).toBe("passthrough");
    expect(remoteAgent.passthroughArgs).toEqual(["--remote-agent", "--project", "proj-1", "--new-project"]);

    const barePrompt = parseCliArgs(["--model", "gemini-3-flash", "explain src/index.tsx"]);
    expect(barePrompt.command).toBe("passthrough");
    expect(barePrompt.passthroughArgs).toEqual(["--model", "gemini-3-flash", "explain src/index.tsx"]);
  });

  test("detects piped stdin (!stdinIsTTY) in run mode and injects -p when omitted", () => {
    const pipedBare = parseCliArgs([], "/tmp", { stdinIsTTY: false });
    expect(pipedBare.command).toBe("passthrough");
    expect(pipedBare.passthroughArgs).toEqual(["-p"]);

    const pipedWithModel = parseCliArgs(["--model", "gemini-3-flash"], "/tmp", { stdinIsTTY: false });
    expect(pipedWithModel.command).toBe("passthrough");
    expect(pipedWithModel.passthroughArgs).toEqual(["-p", "--model", "gemini-3-flash"]);

    const pipedAlreadyPrint = parseCliArgs(["-p", "--output-format", "json"], "/tmp", {
      stdinIsTTY: false,
    });
    expect(pipedAlreadyPrint.command).toBe("passthrough");
    expect(pipedAlreadyPrint.passthroughArgs).toEqual(["-p", "--output-format", "json"]);

    // --help / --version and native Aeolus subcommands still work when stdin is non-TTY
    expect(parseCliArgs(["--help"], "/tmp", { stdinIsTTY: false }).command).toBe("help");
    expect(parseCliArgs(["--version"], "/tmp", { stdinIsTTY: false }).command).toBe("version");
    expect(parseCliArgs(["setup"], "/tmp", { stdinIsTTY: false }).command).toBe("setup");
    expect(parseCliArgs(["daemon", "status"], "/tmp", { stdinIsTTY: false }).command).toBe("daemon");
    expect(parseCliArgs(["search", "quota"], "/tmp", { stdinIsTTY: false }).command).toBe("search");
    expect(parseCliArgs(["remote", "-p", "9090"], "/tmp", { stdinIsTTY: false }).remote.port).toBe(9090);
  });

  test("strips Aeolus-only flags and normalizes --yolo when forwarding to stock agy", () => {
    const parsed = parseCliArgs(
      [
        "--profile",
        "work",
        "--cwd",
        "/tmp/myproj",
        "--theme",
        "solar-flare",
        "--yolo",
        "--no-default-customizations",
        "-p",
        "run checks",
      ],
      "/tmp",
    );
    expect(parsed.command).toBe("passthrough");
    expect(parsed.profile).toBe("work");
    expect(parsed.cwd).toBe(resolve("/tmp/myproj"));
    expect(parsed.passthroughArgs).toEqual([
      "--dangerously-skip-permissions",
      "--include-default-customizations=false",
      "-p",
      "run checks",
    ]);

    // Leading --profile works before stock subcommands too
    const leadProfile = parseCliArgs(["--profile=ops", "usage"]);
    expect(leadProfile.command).toBe("passthrough");
    expect(leadProfile.profile).toBe("ops");
    expect(leadProfile.passthroughArgs).toEqual(["usage"]);
  });

  test("keeps interactive TUI run mode intact for standard Aeolus flags & --conversation alias", () => {
    const parsed = parseCliArgs([
      "--profile",
      "default",
      "--theme",
      "deep-oxygen",
      "--model",
      "gemini-3-flash",
      "--conversation",
      "conv-123",
      "--sandbox",
    ]);
    expect(parsed.command).toBe("run");
    expect(parsed.profile).toBe("default");
    expect(parsed.theme).toBe("deep-oxygen");
    expect(parsed.model).toBe("gemini-3-flash");
    expect(parsed.resumeSessionId).toBe("conv-123");
    expect(parsed.extraAcpArgs).toEqual(["--sandbox"]);
  });
});
