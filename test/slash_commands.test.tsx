import { testRender } from "@opentui/react/test-utils";
import { describe, expect, test } from "bun:test";
import { App } from "../src/App.js";
import type { AppState } from "../src/store/appStore.js";
import {
  buildSlashCommandCatalog,
  filterSlashCommands,
  getVisibleSlashWindow,
} from "../src/store/slashCommands.js";

const BASE_STATE: Partial<AppState> = {
  activity: "idle",
  statusNote: "Ready",
  pinnedEikonId: null,
  agentInfo: "Antigravity ACP Server 1.5.30",
  sessionId: "sess-slash-test",
  currentModelId: "gemini-4-neon-xhigh",
  availableCommands: [
    { name: "compact", description: "Compact active conversation context" },
    { name: "custom-acp", description: "Custom ACP command from server" },
  ],
  customizations: {
    skills: [
      {
        name: "risomorphism-1911",
        description: "Compile sprites into Braille/D30 .eikon v1 files",
        scope: "global",
        path: "/tmp/risomorphism-1911/SKILL.md",
      },
    ],
    agents: [],
    rules: [],
    hooks: [],
    mcpServers: [],
  },
};

describe("Slash command catalog & narrowing", () => {
  test("merges cockpit, ACP, default agy, and skill commands without duplicates", () => {
    const catalog = buildSlashCommandCatalog(
      [
        { name: "/model", description: "Duplicate of cockpit command" },
        { name: "compact", description: "Live ACP compact description" },
        { name: "review", description: "Review local diff" },
      ],
      [
        {
          name: "skin",
          description: "Switch stock CLI visual skin",
          scope: "global",
          path: "/tmp/skin/SKILL.md",
        },
        {
          name: "compact",
          description: "Should not duplicate existing /compact",
          scope: "global",
          path: "/tmp/compact/SKILL.md",
        },
      ],
    );

    const cmds = catalog.map((c) => c.cmd);
    expect(new Set(cmds).size).toBe(cmds.length);
    expect(cmds).toContain("/model");
    expect(cmds).toContain("/compact");
    expect(cmds).toContain("/review");
    expect(cmds).toContain("/skin");

    // Cockpit wins for /model; live ACP description wins for /compact
    expect(catalog.find((c) => c.cmd === "/model")?.source).toBe("cockpit");
    expect(catalog.find((c) => c.cmd === "/compact")?.desc).toBe("Live ACP compact description");
    expect(catalog.find((c) => c.cmd === "/skin")?.source).toBe("skill");
  });

  test("shows all commands on '/' and progressively narrows by exact, prefix, name, and description", () => {
    const catalog = buildSlashCommandCatalog(
      BASE_STATE.availableCommands ?? [],
      BASE_STATE.customizations?.skills ?? [],
    );

    expect(filterSlashCommands("", catalog)).toEqual([]);
    expect(filterSlashCommands("hello", catalog)).toEqual([]);
    expect(filterSlashCommands("/model ", catalog)).toEqual([]);

    const all = filterSlashCommands("/", catalog);
    expect(all.length).toBe(catalog.length);
    expect(all.length).toBeGreaterThan(20);

    const mo = filterSlashCommands("/mo", catalog);
    expect(mo.slice(0, 3).map((c) => c.cmd)).toEqual(["/model", "/mode", "/morph"]);

    const modeExact = filterSlashCommands("/mode", catalog);
    expect(modeExact[0]?.cmd).toBe("/mode");

    // Description search helps beginners who type what they want (e.g. /braille -> /preset)
    const braille = filterSlashCommands("/braille", catalog);
    expect(braille.some((c) => c.cmd === "/preset")).toBe(true);
    expect(braille.some((c) => c.cmd === "/risomorphism-1911")).toBe(true);
  });

  test("computes a scrolling window centered around selectedIndex", () => {
    const catalog = buildSlashCommandCatalog([], []);
    const winStart = getVisibleSlashWindow(catalog, 0, 8);
    expect(winStart.items.length).toBe(8);
    expect(winStart.hasAbove).toBe(false);
    expect(winStart.hasBelow).toBe(true);

    const winMid = getVisibleSlashWindow(catalog, 10, 8);
    expect(winMid.hasAbove).toBe(true);
    expect(winMid.hasBelow).toBe(true);
    expect(winMid.start <= 10 && 10 < winMid.end).toBe(true);
  });
});

describe("Interactive Slash-Command Menu rendering", () => {
  test("typing '/' opens the full menu and narrows live as the user types", async () => {
    const setup = await testRender(
      <App
        cwd="/Users/johannross/Projects/agy-tui"
        initialTheme="neon-10"
        offlineTestState={BASE_STATE}
      />,
      { width: 138, height: 38 },
    );
    await setup.renderOnce();

    // Initially closed
    expect(setup.captureCharFrame()).not.toContain("SLASH COMMANDS");

    // Type "/" -> menu pops open with all commands
    await setup.mockInput.typeText("/");
    await setup.renderOnce();
    const slashFrame = setup.captureCharFrame();
    expect(slashFrame).toContain("SLASH COMMANDS");
    expect(slashFrame).toContain("available");
    expect(slashFrame).toContain("▸ /model");
    expect(slashFrame).toContain("more below");

    // Type "co" -> narrows to /context and /compact
    await setup.mockInput.typeText("co");
    await setup.renderOnce();
    const narrowedFrame = setup.captureCharFrame();
    expect(narrowedFrame).toContain('matching "/co"');
    expect(narrowedFrame).toContain("/context");
    expect(narrowedFrame).toContain("/compact");
    expect(narrowedFrame).not.toContain("/quit");

    // Press Down to highlight second match (/copy), then Escape to hide menu
    setup.mockInput.pressArrow("down");
    await setup.renderOnce();
    const downFrame = setup.captureCharFrame();
    expect(downFrame).toContain("▸ /copy");

    setup.mockInput.pressEscape();
    await new Promise((r) => setTimeout(r, 60));
    await setup.renderOnce();
    expect(setup.captureCharFrame()).not.toContain("SLASH COMMANDS");

    // Typing again re-opens the menu; unknown query shows friendly empty state
    await setup.mockInput.typeText("zzzz");
    await setup.renderOnce();
    const emptyFrame = setup.captureCharFrame();
    expect(emptyFrame).toContain('No commands match "/cozzzz"');

    setup.renderer.destroy();
  });

  test("Tab autocompletes the selected command and Enter executes highlighted cockpit command", async () => {
    const setup = await testRender(
      <App
        cwd="/Users/johannross/Projects/agy-tui"
        initialTheme="neon-10"
        offlineTestState={BASE_STATE}
      />,
      { width: 138, height: 38 },
    );
    await setup.renderOnce();

    // Type "/mo", arrow down to "/mode", press Tab -> fills "/mode " and closes menu
    await setup.mockInput.typeText("/mo");
    await setup.renderOnce();
    setup.mockInput.pressArrow("down");
    await setup.renderOnce();
    expect(setup.captureCharFrame()).toContain("▸ /mode");

    setup.mockInput.pressTab();
    await setup.renderOnce();
    const afterTab = setup.captureCharFrame();
    expect(afterTab).toContain("/mode ");
    expect(afterTab).not.toContain("SLASH COMMANDS");

    setup.renderer.destroy();

    // Separate check: typing "/con" and pressing Enter runs highlighted "/context" and switches tab!
    const execSetup = await testRender(
      <App
        cwd="/Users/johannross/Projects/agy-tui"
        initialTheme="neon-10"
        offlineTestState={BASE_STATE}
      />,
      { width: 138, height: 38 },
    );
    await execSetup.renderOnce();
    await execSetup.mockInput.typeText("/con");
    await execSetup.renderOnce();
    expect(execSetup.captureCharFrame()).toContain("▸ /context");

    execSetup.mockInput.pressEnter();
    await execSetup.renderOnce();
    expect(execSetup.captureCharFrame()).toContain("Context & Token Visualizer");
    execSetup.renderer.destroy();
  });
});
