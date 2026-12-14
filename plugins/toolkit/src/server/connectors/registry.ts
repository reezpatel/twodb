import type { ConnectorTemplate } from "./types.js";
import { planeTemplate } from "./plane.js";
import { aiRunnerTemplate } from "./ai-runner.js";
import { redditTemplate } from "./reddit.js";
import { browserlessTemplate } from "./browserless.js";
import { docConverterTemplate } from "./doc-converter.js";
import { chromeHostTemplate } from "./chrome-host.js";

/** All code-owned connector templates. UI gallery + validation both read this. */
const TEMPLATES: ConnectorTemplate[] = [planeTemplate, aiRunnerTemplate, browserlessTemplate, docConverterTemplate, redditTemplate, chromeHostTemplate];

export function listTemplates(): ConnectorTemplate[] {
  return TEMPLATES;
}

export function getTemplate(id: string): ConnectorTemplate | undefined {
  return TEMPLATES.find((t) => t.id === id);
}

