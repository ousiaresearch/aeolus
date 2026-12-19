import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkForAeolusUpdate } from "../src/store/updateCheck.js";

test("the default update check requests the canonical Aeolus repository", async () => {
  const dir = mkdtempSync(join(tmpdir(), "aeolus-update-origin-"));
  const requests: string[] = [];
  const fetchImpl = Object.assign(async (url: string | URL | Request) => {
    requests.push(String(url));
    return Response.json({ tag_name: "v1.0.0", html_url: "https://github.com/ousiaresearch/aeolus-agent/releases/tag/v1.0.0" });
  }, { preconnect: () => {} });
  try {
    const result = await checkForAeolusUpdate({ currentVersion: "0.3.0", cachePath: join(dir, "update.json"), fetchImpl });
    expect(requests).toEqual(["https://api.github.com/repos/ousiaresearch/aeolus-agent/releases/latest"]);
    expect(result.updateAvailable).toBe(true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
