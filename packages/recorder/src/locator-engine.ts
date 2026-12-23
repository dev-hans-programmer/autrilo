import type { Locator, LocatorCandidate, RecordedTarget } from "@autrilo/contracts";

import type { BrowserElementSnapshot } from "./browser.js";

export function createRecordedTarget(
  snapshot: BrowserElementSnapshot,
  sensitive: boolean,
): RecordedTarget {
  const candidates = candidateLocators(snapshot)
    .sort((left, right) => right.score - left.score)
    .filter(
      (candidate, index, values) =>
        locatorKey(candidate.locator) !== locatorKey(values[index - 1]?.locator),
    )
    .slice(0, 10);
  const primary = candidates[0] ?? fallbackCandidate(snapshot);
  if (candidates.length === 0) candidates.push(primary);

  return {
    primary: primary.locator,
    candidates,
    confidence:
      primary.unique && primary.score >= 85 ? "high" : primary.score >= 70 ? "medium" : "low",
    fingerprint: {
      tag: snapshot.tag,
      role: snapshot.role,
      accessibleName: snapshot.accessibleName,
      text: snapshot.text,
      attributes: snapshot.attributes,
      cssPath: snapshot.cssPath,
      sensitive,
    },
  };
}

export function recordedStepDescription(
  type:
    | "click"
    | "fill"
    | "selectOption"
    | "assertText"
    | "hover"
    | "press"
    | "dragAndDrop"
    | "scroll"
    | "uploadFile"
    | "download",
  snapshot: BrowserElementSnapshot,
): string {
  const name =
    snapshot.accessibleName ??
    snapshot.label ??
    snapshot.placeholder ??
    snapshot.text ??
    snapshot.attributes.name ??
    snapshot.tag;
  const concise = truncate(name.trim(), 80);
  if (type === "fill") return `Fill “${concise}”`;
  if (type === "selectOption") return `Select an option in “${concise}”`;
  if (type === "assertText") return `Assert text on “${concise}”`;
  if (type === "hover") return `Hover “${concise}”`;
  if (type === "press") return `Press a key on “${concise}”`;
  if (type === "dragAndDrop") return `Drag “${concise}”`;
  if (type === "scroll") return `Scroll “${concise}”`;
  if (type === "uploadFile") return `Upload file to “${concise}”`;
  if (type === "download") return `Download from “${concise}”`;
  return `Click “${concise}”`;
}

function candidateLocators(snapshot: BrowserElementSnapshot): LocatorCandidate[] {
  const values: LocatorCandidate[] = [];
  if (snapshot.testId) {
    values.push(
      candidate(
        { by: "testId", value: snapshot.testId },
        snapshot.uniqueness.testId ? 100 : 82,
        snapshot.uniqueness.testId,
        "testId",
        "Explicit test ID contract",
      ),
    );
  }
  if (snapshot.role) {
    values.push(
      candidate(
        {
          by: "role",
          role: snapshot.role,
          ...(snapshot.accessibleName ? { name: snapshot.accessibleName, exact: true } : {}),
        },
        snapshot.uniqueness.role ? 96 : snapshot.accessibleName ? 76 : 64,
        snapshot.uniqueness.role,
        "role",
        "User-facing role and accessible name",
      ),
    );
  }
  if (snapshot.label) {
    values.push(
      candidate(
        { by: "label", value: snapshot.label },
        snapshot.uniqueness.label ? 94 : 72,
        snapshot.uniqueness.label,
        "label",
        "Associated form label",
      ),
    );
  }
  if (snapshot.placeholder) {
    values.push(
      candidate(
        { by: "placeholder", value: snapshot.placeholder },
        snapshot.uniqueness.placeholder ? 88 : 68,
        snapshot.uniqueness.placeholder,
        "placeholder",
        "Visible input placeholder",
      ),
    );
  }
  if (snapshot.text && snapshot.text.length <= 1_000) {
    values.push(
      candidate(
        { by: "text", value: snapshot.text },
        snapshot.uniqueness.text ? 80 : 55,
        snapshot.uniqueness.text,
        "text",
        "Visible element text",
      ),
    );
  }
  if (snapshot.id) {
    values.push(
      candidate(
        { by: "css", value: `[id="${escapeAttribute(snapshot.id)}"]` },
        snapshot.uniqueness.id ? 90 : 60,
        snapshot.uniqueness.id,
        "id",
        "Stable element ID",
      ),
    );
  }
  for (const attribute of ["data-qa", "data-cy", "data-test"] as const) {
    const value = snapshot.attributes[attribute];
    if (!value) continue;
    values.push(
      candidate(
        { by: "css", value: `[${attribute}="${escapeAttribute(value)}"]` },
        snapshot.uniqueness.attributes[attribute] ? 86 : 66,
        snapshot.uniqueness.attributes[attribute] ?? false,
        "css",
        `Stable ${attribute} attribute`,
      ),
    );
  }
  values.push(fallbackCandidate(snapshot));
  return values;
}

function fallbackCandidate(snapshot: BrowserElementSnapshot): LocatorCandidate {
  return candidate(
    { by: "css", value: snapshot.cssPath },
    snapshot.uniqueness.css ? 45 : 25,
    snapshot.uniqueness.css,
    "css",
    "Generated structural CSS fallback",
  );
}

function candidate(
  locator: Locator,
  score: number,
  unique: boolean,
  source: LocatorCandidate["source"],
  reason: string,
): LocatorCandidate {
  return { locator, score, unique, source, reason };
}

function locatorKey(locator: Locator | undefined): string {
  return locator ? JSON.stringify(locator) : "";
}

function escapeAttribute(value: string): string {
  return value.replaceAll("\\", "\\\\").replaceAll('"', '\\"');
}

function truncate(value: string, length: number): string {
  return value.length <= length ? value : `${value.slice(0, length - 1)}…`;
}
