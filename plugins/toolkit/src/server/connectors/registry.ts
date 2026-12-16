import type { ConnectorTemplate } from "./types.js";
import { planeTemplate } from "./plane.js";
import { aiRunnerTemplate } from "./ai-runner.js";
import { docConverterTemplate } from "./doc-converter.js";
import { chromeHostTemplate } from "./chrome-host.js";
import { attendeeTemplate } from "./attendee.js";

/** All code-owned connector templates. UI gallery + validation both read this. */
const TEMPLATES: ConnectorTemplate[] = [planeTemplate, aiRunnerTemplate, docConverterTemplate, chromeHostTemplate, attendeeTemplate];

export function listTemplates(): ConnectorTemplate[] {
  return TEMPLATES;
}

export function getTemplate(id: string): ConnectorTemplate | undefined {
  return TEMPLATES.find((t) => t.id === id);
}
