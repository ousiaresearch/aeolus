import { redactSecrets } from "../store/redact.js";
import { loadRemoteConfig } from "./remoteConfig.js";

export interface ChannelRelayConfig {
  discordWebhookUrl?: string;
  slackWebhookUrl?: string;
}

export interface ChannelRelayResult {
  discord: boolean;
  slack: boolean;
}

/**
 * Zero-dependency outgoing Discord & Slack webhook notification fan-out for
 * proactive `/schedule`, `/goal`, and `/webhook` operational alerts.
 */
export async function relayProactiveNotification(
  rawText: string,
  override?: ChannelRelayConfig,
  fetchFn: typeof fetch = fetch,
): Promise<ChannelRelayResult> {
  const cfg = loadRemoteConfig();
  const discordUrl = (override?.discordWebhookUrl ?? cfg.discordWebhookUrl ?? "").trim();
  const slackUrl = (override?.slackWebhookUrl ?? cfg.slackWebhookUrl ?? "").trim();
  const clean = redactSecrets(rawText).slice(0, 1900);
  const res: ChannelRelayResult = { discord: false, slack: false };

  if (discordUrl && /^https:\/\/(?:discord\.com|discordapp\.com)\/api\/webhooks\//i.test(discordUrl)) {
    try {
      const r = await fetchFn(discordUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: clean }),
      });
      res.discord = r.ok;
    } catch {
      res.discord = false;
    }
  }

  if (slackUrl && /^https:\/\/hooks\.slack\.com\/services\//i.test(slackUrl)) {
    try {
      const r = await fetchFn(slackUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: clean }),
      });
      res.slack = r.ok;
    } catch {
      res.slack = false;
    }
  }

  return res;
}
