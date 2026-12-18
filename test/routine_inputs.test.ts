import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decideAdmissionVector } from "../src/store/admission.js";
import {
  RoutineInputStore,
  getRoutineInputsDbPath,
} from "../src/store/routineInputs.js";

function withTmpDir<T>(fn: (dir: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), "aeolus-c01-"));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("C01 · Skip unchanged work", () => {
  test("unchanged feed uses zero inference; edit, removal, and recovery each surface ONCE", () => {
    withTmpDir((dir) => {
      const store = new RoutineInputStore(getRoutineInputsDbPath(dir));
      try {
        const nowMs = Date.parse("2026-12-18T18:00:00Z");
        const approved = ["rss:hn"];
        let inferenceCalls = 0;

        // Initial snapshot -> changes detected -> infer once & commit cursor
        const ev1 = store.evaluateSources({
          owner: "anduril",
          scope: "default",
          routineId: "topic-watch",
          approvedSources: approved,
          nowMs,
          fetches: [
            {
              sourceId: "rss:hn",
              ok: true,
              items: [
                { id: "a1", title: "Post 1", content: "Alpha" },
                { id: "a2", title: "Post 2", content: "Beta" },
              ],
            },
          ],
        });
        expect(ev1.shouldInfer).toBe(true);
        inferenceCalls += 1;
        ev1.commitCursors();

        // Identical feed -> ZERO inference (V18 / V24)
        const ev2 = store.evaluateSources({
          owner: "anduril",
          scope: "default",
          routineId: "topic-watch",
          approvedSources: approved,
          nowMs: nowMs + 60_000,
          fetches: [
            {
              sourceId: "rss:hn",
              ok: true,
              items: [
                { id: "a1", title: "Post 1", content: "Alpha" },
                { id: "a2", title: "Post 2", content: "Beta" },
              ],
            },
          ],
        });
        expect(ev2.shouldInfer).toBe(false);
        expect(inferenceCalls).toBe(1);

        // Verify admission vector V18/V24 skips unchanged with zero model call
        expect(
          decideAdmissionVector({
            remaining: [500, 300],
            floor: [1500, 1500],
            reserve: [6000, 0],
            committed: [0, 0],
            upper: [600, 200],
            margin: [100, 100],
            weeklyBudget: 2000,
            weeklySpent: 1200,
            weeklyPromised: 0,
            stale: false,
            resetPending: false,
            estop: false,
            mode: "background",
            dataOK: true,
            unknownOutcome: false,
            duplicate: false,
            changed: false,
            changeOnly: true,
            cacheExpired: false,
            enabled: true,
          }),
        ).toBe("skip:unchanged");

        // Edit surfaces ONCE
        const evEdit = store.evaluateSources({
          owner: "anduril",
          scope: "default",
          routineId: "topic-watch",
          approvedSources: approved,
          nowMs: nowMs + 120_000,
          fetches: [
            {
              sourceId: "rss:hn",
              ok: true,
              items: [
                { id: "a1", title: "Post 1", content: "Alpha UPDATED" },
                { id: "a2", title: "Post 2", content: "Beta" },
              ],
            },
          ],
        });
        expect(evEdit.shouldInfer).toBe(true);
        expect(evEdit.diffs[0]?.editedIds).toEqual(["a1"]);
        evEdit.commitCursors();

        // Repeat of edited content -> unchanged
        const evEditRepeat = store.evaluateSources({
          owner: "anduril",
          scope: "default",
          routineId: "topic-watch",
          approvedSources: approved,
          nowMs: nowMs + 180_000,
          fetches: [
            {
              sourceId: "rss:hn",
              ok: true,
              items: [
                { id: "a1", title: "Post 1", content: "Alpha UPDATED" },
                { id: "a2", title: "Post 2", content: "Beta" },
              ],
            },
          ],
        });
        expect(evEditRepeat.shouldInfer).toBe(false);

        // Removal surfaces ONCE
        const evRemove = store.evaluateSources({
          owner: "anduril",
          scope: "default",
          routineId: "topic-watch",
          approvedSources: approved,
          nowMs: nowMs + 240_000,
          fetches: [
            {
              sourceId: "rss:hn",
              ok: true,
              items: [{ id: "a1", title: "Post 1", content: "Alpha UPDATED" }],
            },
          ],
        });
        expect(evRemove.shouldInfer).toBe(true);
        expect(evRemove.diffs[0]?.removedIds).toEqual(["a2"]);
        evRemove.commitCursors();

        // Failure -> honest failure label, does NOT erase item cursor
        const evFail = store.evaluateSources({
          owner: "anduril",
          scope: "default",
          routineId: "topic-watch",
          approvedSources: approved,
          nowMs: nowMs + 300_000,
          fetches: [{ sourceId: "rss:hn", ok: false, error: "HTTP 503" }],
        });
        expect(evFail.hasPartialFailure).toBe(true);
        expect(evFail.failedSources[0]?.label).toContain("HTTP 503");
        expect(evFail.shouldInfer).toBe(false);

        // Recovery surfaces ONCE even with same items, then subsequent poll is unchanged
        const evRecover = store.evaluateSources({
          owner: "anduril",
          scope: "default",
          routineId: "topic-watch",
          approvedSources: approved,
          nowMs: nowMs + 360_000,
          fetches: [
            {
              sourceId: "rss:hn",
              ok: true,
              items: [{ id: "a1", title: "Post 1", content: "Alpha UPDATED" }],
            },
          ],
        });
        expect(evRecover.shouldInfer).toBe(true);
        expect(evRecover.diffs[0]?.status).toBe("recovered");
        evRecover.commitCursors();

        const evPostRecover = store.evaluateSources({
          owner: "anduril",
          scope: "default",
          routineId: "topic-watch",
          approvedSources: approved,
          nowMs: nowMs + 420_000,
          fetches: [
            {
              sourceId: "rss:hn",
              ok: true,
              items: [{ id: "a1", title: "Post 1", content: "Alpha UPDATED" }],
            },
          ],
        });
        expect(evPostRecover.shouldInfer).toBe(false);
      } finally {
        store.close();
      }
    });
  });

  test("unordered feeds ignore reorders; ordered feeds detect reorders; unapproved sources are rejected; lost delivery does not advance cursor", () => {
    withTmpDir((dir) => {
      const store = new RoutineInputStore(getRoutineInputsDbPath(dir));
      try {
        const nowMs = Date.parse("2026-12-18T18:00:00Z");
        const itemsAB = [
          { id: "1", content: "One" },
          { id: "2", content: "Two" },
        ];
        const itemsBA = [
          { id: "2", content: "Two" },
          { id: "1", content: "One" },
        ];

        // Seed unordered + ordered sources
        const init = store.evaluateSources({
          owner: "anduril",
          scope: "default",
          routineId: "feeds",
          approvedSources: ["unordered-rss", "ordered-board"],
          nowMs,
          fetches: [
            { sourceId: "unordered-rss", ordered: false, ok: true, items: itemsAB },
            { sourceId: "ordered-board", ordered: true, ok: true, items: itemsAB },
          ],
        });
        init.commitCursors();

        // Reorder both + inject unapproved source
        const reordered = store.evaluateSources({
          owner: "anduril",
          scope: "default",
          routineId: "feeds",
          approvedSources: ["unordered-rss", "ordered-board"],
          nowMs: nowMs + 60_000,
          fetches: [
            { sourceId: "unordered-rss", ordered: false, ok: true, items: itemsBA },
            { sourceId: "ordered-board", ordered: true, ok: true, items: itemsBA },
            { sourceId: "evil-unapproved", ok: true, items: [{ id: "x", content: "injected" }] },
          ],
        });
        expect(reordered.diffs.find((d) => d.sourceId === "unordered-rss")?.status).toBe("unchanged");
        expect(reordered.diffs.find((d) => d.sourceId === "ordered-board")?.status).toBe("changed");
        expect(reordered.diffs.find((d) => d.sourceId === "ordered-board")?.reordered).toBe(true);
        expect(reordered.unapprovedSources).toEqual(["evil-unapproved"]);

        // Simulate lost delivery: DO NOT call commitCursors() -> next check still sees ordered-board change!
        const retryAfterLostDelivery = store.evaluateSources({
          owner: "anduril",
          scope: "default",
          routineId: "feeds",
          approvedSources: ["unordered-rss", "ordered-board"],
          nowMs: nowMs + 120_000,
          fetches: [
            { sourceId: "ordered-board", ordered: true, ok: true, items: itemsBA },
          ],
        });
        expect(retryAfterLostDelivery.shouldInfer).toBe(true);
      } finally {
        store.close();
      }
    });
  });

  test("V20 expired cache triggers needsRefresh, and summary reuse is strictly isolated by owner and scope", () => {
    withTmpDir((dir) => {
      const store = new RoutineInputStore(getRoutineInputsDbPath(dir));
      try {
        const nowMs = Date.parse("2026-12-18T18:00:00Z");

        // Cache expired -> needsRefresh: true (V20)
        const expired = store.evaluateSources({
          owner: "anduril",
          scope: "work",
          routineId: "brief",
          approvedSources: ["mail"],
          nowMs,
          fetches: [
            {
              sourceId: "mail",
              ok: true,
              cacheExpiresAtMs: nowMs - 1_000,
              items: [{ id: "m1", content: "Hello" }],
            },
          ],
        });
        expect(expired.needsRefresh).toBe(true);
        expect(expired.shouldInfer).toBe(false);

        // Owner/scope isolated summary cache
        store.putCachedSummary({
          owner: "anduril",
          scope: "work",
          routineId: "brief",
          fingerprint: "fp_123",
          summaryText: "Private work summary",
          createdAtMs: nowMs,
          expiresAtMs: nowMs + 3_600_000,
        });

        expect(
          store.getCachedSummary({
            owner: "anduril",
            scope: "work",
            routineId: "brief",
            fingerprint: "fp_123",
            nowMs: nowMs + 1000,
          })?.summaryText,
        ).toBe("Private work summary");

        // Different owner or different scope MUST NOT reuse cached summary
        expect(
          store.getCachedSummary({
            owner: "other-user",
            scope: "work",
            routineId: "brief",
            fingerprint: "fp_123",
            nowMs: nowMs + 1000,
          }),
        ).toBeNull();
        expect(
          store.getCachedSummary({
            owner: "anduril",
            scope: "personal",
            routineId: "brief",
            fingerprint: "fp_123",
            nowMs: nowMs + 1000,
          }),
        ).toBeNull();
      } finally {
        store.close();
      }
    });
  });
});
