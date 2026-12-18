import { describe, expect, test } from "bun:test";
import { buildStructuredBriefTemplate } from "../src/store/briefing.js";

describe("C03 · Quiet-day brief templates (Today & Follow a topic)", () => {
  test("clean day produces silence unless heartbeat is explicitly requested", () => {
    const quiet = buildStructuredBriefTemplate({
      template: "today",
      routineId: "morning-today",
      changes: [],
      timeSensitive: [],
      deferred: [],
      unavailableSources: [],
    });
    expect(quiet.silent).toBe(true);
    expect(quiet.text).toBe("");

    const heartbeat = buildStructuredBriefTemplate({
      template: "today",
      routineId: "morning-today",
      heartbeat: true,
      changes: [],
      timeSensitive: [],
      deferred: [],
      unavailableSources: [],
    });
    expect(heartbeat.silent).toBe(false);
    expect(heartbeat.text).toContain("quiet heartbeat");
    expect(heartbeat.text).toContain("morning-today");
  });

  test("unreadable feed/mail is labelled honestly as unavailable, never as empty inbox", () => {
    const out = buildStructuredBriefTemplate({
      template: "today",
      routineId: "morning-today",
      changes: [],
      timeSensitive: [],
      deferred: [],
      unavailableSources: [{ sourceId: "mail", reason: "IMAP auth expired" }],
    });
    expect(out.silent).toBe(false);
    expect(out.text).toContain("mail unavailable (IMAP auth expired)");
    expect(out.text.toLowerCase()).not.toContain("empty inbox");
  });

  test("time-specific reminder stays delivered and visible beside a huge change log", () => {
    const bigLog = Array.from({ length: 40 }, (_, i) => ({
      id: `chg-${i}`,
      title: `Commit ${i}`,
      summary: "x".repeat(120),
      link: `https://example.com/c/${i}`,
    }));

    const out = buildStructuredBriefTemplate({
      template: "follow_topic",
      routineId: "follow-webgpu",
      topic: "WebGPU",
      maxChangeSectionChars: 350,
      changes: bigLog,
      timeSensitive: [{ id: "rem-1", when: "15:00", text: "Call dentist" }],
      deferred: [{ id: "def-1", title: "Deep audit", reason: "hold:5h", nextCheckAt: "21:00Z" }],
      unavailableSources: [],
    });

    expect(out.silent).toBe(false);
    expect(out.includedReminderIds).toEqual(["rem-1"]);
    expect(out.text).toContain("Call dentist");
    expect(out.text).toContain("Deep audit");
    expect(out.text).toContain("truncated to keep brief compact");
    expect(out.text).toContain("/work pause follow-webgpu");
  });
});
