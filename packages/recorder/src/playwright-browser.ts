import type { RecorderLiveInput, RecorderViewport } from "@autrilo/contracts";
import {
  chromium,
  type Browser,
  type BrowserContext,
  type CDPSession,
  type Keyboard,
  type Page,
} from "playwright";

import type {
  BrowserActionSnapshot,
  BrowserElementSnapshot,
  BrowserElementHoverSnapshot,
  BrowserFrameContext,
  BrowserLiveFrame,
  RecorderBrowser,
  RecorderBrowserFactory,
} from "./browser.js";

const recorderBinding = "__autriloRecordAction";
const recorderHoverBinding = "__autriloInspectElement";

export class PlaywrightRecorderBrowserFactory implements RecorderBrowserFactory {
  readonly mode = "embedded-stream" as const;
  private browserPromise: Promise<Browser> | undefined;

  constructor(private readonly headless: boolean) {}

  async open(options: Parameters<RecorderBrowserFactory["open"]>[0]): Promise<RecorderBrowser> {
    const browser = await this.browser();
    const context = await browser.newContext({ viewport: options.viewport });
    return PlaywrightRecorderBrowser.create(context, options.defaultTimeoutMs, options.viewport);
  }

  async close(): Promise<void> {
    if (this.browserPromise) await (await this.browserPromise).close();
  }

  private browser(): Promise<Browser> {
    this.browserPromise ??= chromium.launch({ headless: this.headless });
    return this.browserPromise;
  }
}

class PlaywrightRecorderBrowser implements RecorderBrowser {
  private activePage: Page | undefined;
  private pageSequence = 0;
  private readonly pageIds = new WeakMap<Page, string>();
  private readonly navigationListeners = new Set<(frame: BrowserFrameContext) => void>();
  private readonly actionListeners = new Set<(action: BrowserActionSnapshot) => void>();
  private readonly closeListeners = new Set<() => void>();
  private readonly liveListeners = new Set<(frame: BrowserLiveFrame) => void>();
  private readonly elementListeners = new Set<(element: BrowserElementHoverSnapshot) => void>();
  private readonly lastActionByPage = new WeakMap<Page, BrowserActionSnapshot>();
  private cdpSession: CDPSession | undefined;
  private cdpPage: Page | undefined;
  private frameSequence = 0;
  private liveInspectorActive = false;

  private constructor(
    private readonly context: BrowserContext,
    private readonly viewport: RecorderViewport,
  ) {}

  static async create(
    context: BrowserContext,
    defaultTimeoutMs: number,
    viewport: RecorderViewport,
  ) {
    const recorder = new PlaywrightRecorderBrowser(context, viewport);
    await context.exposeBinding(recorderBinding, (source, payload: unknown) => {
      if (!isActionPayload(payload)) return;
      recorder.activePage = source.page;
      const action: BrowserActionSnapshot = {
        ...payload,
        frame: recorder.frameContext(
          source.page,
          source.frame.url(),
          source.frame.name(),
          source.frame === source.page.mainFrame(),
        ),
      };
      recorder.lastActionByPage.set(source.page, action);
      for (const listener of recorder.actionListeners) listener(action);
      if (action.type === "assertText") void recorder.cancelAssertionPicker();
    });
    await context.exposeBinding(recorderHoverBinding, (source, payload: unknown) => {
      if (!isElementPayload(payload)) return;
      recorder.activePage = source.page;
      const element: BrowserElementHoverSnapshot = {
        target: payload,
        frame: recorder.frameContext(
          source.page,
          source.frame.url(),
          source.frame.name(),
          source.frame === source.page.mainFrame(),
        ),
      };
      for (const listener of recorder.elementListeners) listener(element);
    });
    await context.addInitScript({
      content: `(() => { const __name = (target) => target; (${installRecorderBridge.toString()})(${JSON.stringify(recorderBinding)}, ${JSON.stringify(recorderHoverBinding)}); })();`,
    });
    context.on("page", (page) => recorder.attachPage(page, defaultTimeoutMs));
    const page = await context.newPage();
    recorder.activePage = page;
    return recorder;
  }

  currentUrl(): string {
    return this.activePage?.url() ?? "about:blank";
  }

  async navigate(url: string): Promise<void> {
    const page = this.activePage;
    if (!page) throw new Error("Recorder browser has no active page");
    await page.goto(url, { waitUntil: "domcontentloaded" });
  }

  async startAssertionPicker(): Promise<void> {
    await this.setAssertionPicker(true);
  }

  async cancelAssertionPicker(): Promise<void> {
    await this.setAssertionPicker(false);
  }

  async subscribeLiveView(
    frameListener: (frame: BrowserLiveFrame) => void,
    elementListener: (element: BrowserElementHoverSnapshot) => void,
  ): Promise<() => Promise<void>> {
    this.liveListeners.add(frameListener);
    this.elementListeners.add(elementListener);
    try {
      await this.ensureScreencast();
    } catch (error) {
      this.liveListeners.delete(frameListener);
      this.elementListeners.delete(elementListener);
      throw error;
    }
    return async () => {
      this.liveListeners.delete(frameListener);
      this.elementListeners.delete(elementListener);
      if (this.liveListeners.size === 0) {
        await this.setLiveInspector(false);
        await this.stopScreencast();
      }
    };
  }

  async dispatchInput(input: RecorderLiveInput): Promise<void> {
    const page = this.activePage;
    if (!page || page.isClosed()) throw new Error("Recorder browser has no active page");
    if (input.type === "browser") {
      if (input.action === "back") await page.goBack({ waitUntil: "domcontentloaded" });
      else if (input.action === "forward") await page.goForward({ waitUntil: "domcontentloaded" });
      else await page.reload({ waitUntil: "domcontentloaded" });
      return;
    }
    if (input.type === "inspector") {
      await this.setLiveInspector(input.active);
      return;
    }
    const session = await this.ensureScreencast();
    if (input.type === "text") {
      await session.send("Input.insertText", { text: input.text });
      return;
    }
    if (input.type === "key") {
      await dispatchRecorderKey(page.keyboard, input);
      return;
    }
    const type =
      input.action === "move"
        ? "mouseMoved"
        : input.action === "down"
          ? "mousePressed"
          : input.action === "up"
            ? "mouseReleased"
            : "mouseWheel";
    await session.send("Input.dispatchMouseEvent", {
      type,
      x: input.x,
      y: input.y,
      button: input.button,
      buttons: input.buttons,
      clickCount: input.clickCount,
      deltaX: input.deltaX,
      deltaY: input.deltaY,
      modifiers: input.modifiers,
      pointerType: "mouse",
    });
  }

  async storageState(): Promise<string> {
    return JSON.stringify(await this.context.storageState());
  }

  async close(): Promise<void> {
    await this.stopScreencast();
    await this.context.close();
  }

  onNavigated(listener: (frame: BrowserFrameContext) => void): void {
    this.navigationListeners.add(listener);
  }

  onAction(listener: (action: BrowserActionSnapshot) => void): void {
    this.actionListeners.add(listener);
  }

  onClosed(listener: () => void): void {
    this.closeListeners.add(listener);
  }

  private async setAssertionPicker(active: boolean): Promise<void> {
    await Promise.all(
      this.context.pages().flatMap((page) =>
        page.frames().map((frame) =>
          frame
            .evaluate((enabled) => {
              const setter = (window as unknown as Record<string, unknown>)[
                "__autriloSetAssertionPicker"
              ] as ((value: boolean) => void) | undefined;
              setter?.(enabled);
            }, active)
            .catch(() => undefined),
        ),
      ),
    );
  }

  private async setLiveInspector(active: boolean): Promise<void> {
    this.liveInspectorActive = active;
    await Promise.all(
      this.context.pages().flatMap((page) =>
        page.frames().map((frame) =>
          frame
            .evaluate((enabled) => {
              const setter = (window as unknown as Record<string, unknown>)[
                "__autriloSetLiveInspector"
              ] as ((value: boolean) => void) | undefined;
              setter?.(enabled);
            }, active)
            .catch(() => undefined),
        ),
      ),
    );
  }

  private attachPage(page: Page, defaultTimeoutMs: number) {
    this.pageId(page);
    this.activePage = page;
    page.setDefaultTimeout(defaultTimeoutMs);
    page.setDefaultNavigationTimeout(defaultTimeoutMs);
    page.on("download", () => {
      const previous = this.lastActionByPage.get(page);
      if (!previous) return;
      const action: BrowserActionSnapshot = {
        ...previous,
        type: "download",
        value: null,
        sensitive: false,
        timestamp: new Date().toISOString(),
      };
      for (const listener of this.actionListeners) listener(action);
    });
    if (this.liveListeners.size > 0) void this.restartScreencast();
    page.on("framenavigated", (frame) => {
      if (this.liveInspectorActive) {
        void frame
          .evaluate(() => {
            const setter = (window as unknown as Record<string, unknown>)[
              "__autriloSetLiveInspector"
            ] as ((value: boolean) => void) | undefined;
            setter?.(true);
          })
          .catch(() => undefined);
      }
      if (frame !== page.mainFrame() || frame.url() === "about:blank") return;
      this.activePage = page;
      const context = this.frameContext(page, frame.url(), frame.name(), true);
      for (const listener of this.navigationListeners) listener(context);
    });
    page.on("close", () => {
      if (this.context.pages().some((candidate) => !candidate.isClosed())) return;
      for (const listener of this.closeListeners) listener();
    });
  }

  private pageId(page: Page): string {
    const current = this.pageIds.get(page);
    if (current) return current;
    const id = `page-${++this.pageSequence}`;
    this.pageIds.set(page, id);
    return id;
  }

  private frameContext(page: Page, url: string, name: string, isMainFrame: boolean) {
    return { pageId: this.pageId(page), url, name, isMainFrame };
  }

  private async ensureScreencast(): Promise<CDPSession> {
    const page = this.activePage;
    if (!page || page.isClosed()) throw new Error("Recorder browser has no active page");
    if (this.cdpSession && this.cdpPage === page) return this.cdpSession;
    await this.stopScreencast();
    const session = await this.context.newCDPSession(page);
    this.cdpSession = session;
    this.cdpPage = page;
    session.on("Page.screencastFrame", (event: unknown) => {
      void this.handleScreencastFrame(session, event);
    });
    await session.send("Page.enable");
    await session.send("Page.startScreencast", {
      format: "jpeg",
      quality: 78,
      maxWidth: this.viewport.width,
      maxHeight: this.viewport.height,
      everyNthFrame: 1,
    });
    return session;
  }

  private async restartScreencast(): Promise<void> {
    await this.stopScreencast();
    if (this.liveListeners.size > 0) await this.ensureScreencast();
  }

  private async stopScreencast(): Promise<void> {
    const session = this.cdpSession;
    this.cdpSession = undefined;
    this.cdpPage = undefined;
    if (!session) return;
    await session.send("Page.stopScreencast").catch(() => undefined);
    await session.detach().catch(() => undefined);
  }

  private async handleScreencastFrame(session: CDPSession, value: unknown): Promise<void> {
    if (!isScreencastFrame(value)) return;
    try {
      const frame: BrowserLiveFrame = {
        sequence: ++this.frameSequence,
        mimeType: "image/jpeg",
        data: value.data,
        width: this.viewport.width,
        height: this.viewport.height,
        timestamp: value.metadata.timestamp ?? Date.now() / 1_000,
      };
      for (const listener of this.liveListeners) listener(frame);
    } finally {
      await session
        .send("Page.screencastFrameAck", { sessionId: value.sessionId })
        .catch(() => undefined);
    }
  }
}

export async function dispatchRecorderKey(
  keyboard: Pick<Keyboard, "down" | "up">,
  input: Extract<RecorderLiveInput, { type: "key" }>,
): Promise<void> {
  if (input.action === "down") await keyboard.down(input.key);
  else await keyboard.up(input.key);
}

function isScreencastFrame(
  value: unknown,
): value is { data: string; sessionId: number; metadata: { timestamp?: number } } {
  if (!value || typeof value !== "object") return false;
  const frame = value as {
    data?: unknown;
    sessionId?: unknown;
    metadata?: { timestamp?: unknown };
  };
  return (
    typeof frame.data === "string" &&
    typeof frame.sessionId === "number" &&
    Boolean(frame.metadata && typeof frame.metadata === "object")
  );
}

interface BrowserActionPayload {
  type: BrowserActionSnapshot["type"];
  value: string | null;
  sensitive: boolean;
  target: BrowserElementSnapshot;
  secondaryTarget?: BrowserElementSnapshot | undefined;
  timestamp: string;
}

function isActionPayload(value: unknown): value is BrowserActionPayload {
  if (!value || typeof value !== "object") return false;
  const action = value as Partial<BrowserActionPayload>;
  return (
    (action.type === "click" ||
      action.type === "fill" ||
      action.type === "selectOption" ||
      action.type === "assertText" ||
      action.type === "hover" ||
      action.type === "press" ||
      action.type === "dragAndDrop" ||
      action.type === "scroll" ||
      action.type === "uploadFile" ||
      action.type === "download") &&
    (action.value === null ||
      (typeof action.value === "string" && action.value.length <= 10_000)) &&
    typeof action.sensitive === "boolean" &&
    typeof action.timestamp === "string" &&
    isElementPayload(action.target) &&
    (action.secondaryTarget === undefined || isElementPayload(action.secondaryTarget))
  );
}

function isElementPayload(value: unknown): value is BrowserElementSnapshot {
  if (!value || typeof value !== "object") return false;
  const target = value as Partial<BrowserElementSnapshot>;
  return (
    typeof target.tag === "string" &&
    target.tag.length <= 80 &&
    typeof target.cssPath === "string" &&
    target.cssPath.length <= 2_000 &&
    Boolean(target.uniqueness && typeof target.uniqueness === "object")
  );
}

function installRecorderBridge(bindingName: string, hoverBindingName: string) {
  const recorderWindow = window as unknown as Record<string, unknown>;
  if (recorderWindow.__autriloRecorderInstalled) return;
  recorderWindow.__autriloRecorderInstalled = true;
  const pendingInputs = new WeakMap<Element, number>();
  let assertionPickerActive = false;
  let liveInspectorActive = false;
  let pickerOverlay: HTMLDivElement | null = null;
  let lastInspectedElement: Element | null = null;
  let inspectionTimer = 0;
  let hoverTimer = 0;
  let scrollTimer = 0;
  let dragStart: { element: Element; x: number; y: number } | null = null;

  const updateInspectionMode = () => {
    document.documentElement.style.cursor = assertionPickerActive
      ? "crosshair"
      : liveInspectorActive
        ? "help"
        : "";
    if (!assertionPickerActive && !liveInspectorActive) {
      pickerOverlay?.remove();
      pickerOverlay = null;
      lastInspectedElement = null;
      if (inspectionTimer) window.clearTimeout(inspectionTimer);
    }
  };

  const setAssertionPicker = (active: boolean) => {
    assertionPickerActive = active;
    updateInspectionMode();
  };
  recorderWindow.__autriloSetAssertionPicker = setAssertionPicker;

  const setLiveInspector = (active: boolean) => {
    liveInspectorActive = active;
    updateInspectionMode();
  };
  recorderWindow.__autriloSetLiveInspector = setLiveInspector;

  const emit = (payload: BrowserActionPayload) => {
    const binding = recorderWindow[bindingName] as
      ((value: BrowserActionPayload) => Promise<unknown>) | undefined;
    if (!binding) return;
    void binding(payload).catch(() => undefined);
  };

  const emitInspectedElement = (element: Element) => {
    const binding = recorderWindow[hoverBindingName] as
      ((value: BrowserElementSnapshot) => Promise<unknown>) | undefined;
    if (!binding) return;
    void binding(snapshot(element)).catch(() => undefined);
  };

  const elementFrom = (event: Event): Element | null => {
    const path = event.composedPath();
    return path.find((item): item is Element => item instanceof Element) ?? null;
  };

  const normalize = (value: string | null | undefined, limit = 1_000): string | null => {
    const normalized = value?.replace(/\s+/g, " ").trim();
    if (!normalized) return null;
    return normalized.slice(0, limit);
  };

  const roleFor = (element: Element): string | null => {
    const explicit = normalize(element.getAttribute("role"), 80);
    if (explicit) return explicit.split(" ")[0] ?? null;
    const tag = element.tagName.toLowerCase();
    if (tag === "button") return "button";
    if (tag === "a" && element.hasAttribute("href")) return "link";
    if (tag === "textarea") return "textbox";
    if (tag === "select") return element.hasAttribute("multiple") ? "listbox" : "combobox";
    if (tag === "img") return "img";
    if (tag === "input") {
      const type = (element.getAttribute("type") ?? "text").toLowerCase();
      if (["button", "submit", "reset"].includes(type)) return "button";
      if (type === "checkbox") return "checkbox";
      if (type === "radio") return "radio";
      if (type === "range") return "slider";
      if (type === "number") return "spinbutton";
      if (!["hidden", "file", "image"].includes(type)) return "textbox";
    }
    return null;
  };

  const labelFor = (element: Element): string | null => {
    if (
      element instanceof HTMLInputElement ||
      element instanceof HTMLTextAreaElement ||
      element instanceof HTMLSelectElement
    ) {
      const labels = Array.from(element.labels ?? []);
      const text = normalize(labels.map((label) => label.innerText).join(" "), 500);
      if (text) return text;
    }
    const id = element.getAttribute("id");
    if (!id) return null;
    const label = Array.from(document.querySelectorAll("label")).find(
      (candidate) => candidate.htmlFor === id,
    );
    return normalize(label?.innerText, 500);
  };

  const accessibleNameFor = (element: Element): string | null => {
    const ariaLabel = normalize(element.getAttribute("aria-label"), 500);
    if (ariaLabel) return ariaLabel;
    const labelledBy = element.getAttribute("aria-labelledby")?.split(/\s+/).filter(Boolean) ?? [];
    const labelledText = normalize(
      labelledBy.map((id) => document.getElementById(id)?.textContent ?? "").join(" "),
      500,
    );
    if (labelledText) return labelledText;
    const label = labelFor(element);
    if (label) return label;
    const alternative = normalize(
      element.getAttribute("alt") ?? element.getAttribute("title") ?? element.getAttribute("value"),
      500,
    );
    if (alternative) return alternative;
    return normalize((element as HTMLElement).innerText ?? element.textContent, 500);
  };

  const escapeAttribute = (value: string) => value.replaceAll("\\", "\\\\").replaceAll('"', '\\"');
  const cssPathFor = (element: Element): string => {
    const id = element.getAttribute("id");
    if (id) return `[id="${escapeAttribute(id)}"]`;
    const testId = element.getAttribute("data-testid");
    if (testId) return `[data-testid="${escapeAttribute(testId)}"]`;
    const parts: string[] = [];
    let current: Element | null = element;
    while (current && parts.length < 6) {
      const tag = current.tagName.toLowerCase();
      const siblings = current.parentElement
        ? Array.from(current.parentElement.children).filter(
            (candidate) => candidate.tagName === current?.tagName,
          )
        : [];
      const index = siblings.indexOf(current) + 1;
      parts.unshift(`${tag}${siblings.length > 1 ? `:nth-of-type(${index})` : ""}`);
      if (current.parentElement) {
        current = current.parentElement;
      } else {
        const root = current.getRootNode();
        if (root instanceof ShadowRoot) {
          const inner = parts.join(" > ");
          return `${cssPathFor(root.host)} ${inner}`;
        }
        current = null;
      }
    }
    return parts.join(" > ");
  };

  const roleSelector = (role: string): string => {
    const selectors: Record<string, string> = {
      button:
        'button,[role="button"],input[type="button"],input[type="submit"],input[type="reset"]',
      link: 'a[href],[role="link"]',
      textbox:
        'input:not([type]),input[type="text"],input[type="search"],input[type="email"],input[type="password"],textarea,[role="textbox"]',
      checkbox: 'input[type="checkbox"],[role="checkbox"]',
      radio: 'input[type="radio"],[role="radio"]',
      combobox: 'select:not([multiple]),[role="combobox"]',
      listbox: 'select[multiple],[role="listbox"]',
      img: 'img,[role="img"]',
    };
    return selectors[role] ?? `[role="${escapeAttribute(role)}"]`;
  };

  const count = (selector: string): number => {
    try {
      return document.querySelectorAll(selector).length;
    } catch {
      return 0;
    }
  };

  const snapshot = (element: Element): BrowserElementSnapshot => {
    const tag = element.tagName.toLowerCase();
    const role = roleFor(element);
    const accessibleName = accessibleNameFor(element);
    const label = labelFor(element);
    const placeholder = normalize(element.getAttribute("placeholder"), 500);
    const testId = normalize(element.getAttribute("data-testid"), 500);
    const id = normalize(element.getAttribute("id"), 500);
    const text = normalize((element as HTMLElement).innerText ?? element.textContent);
    const cssPath = cssPathFor(element);
    const attributes: Record<string, string> = {};
    const attributeUniqueness: Record<string, boolean> = {};
    for (const name of [
      "name",
      "type",
      "role",
      "aria-label",
      "data-testid",
      "data-qa",
      "data-cy",
      "data-test",
    ]) {
      const value = normalize(element.getAttribute(name), 500);
      if (value) {
        attributes[name] = value;
        attributeUniqueness[name] = count(`[${name}="${escapeAttribute(value)}"]`) === 1;
      }
    }
    const roleMatches = role
      ? Array.from(document.querySelectorAll(roleSelector(role))).filter(
          (candidate) => accessibleNameFor(candidate) === accessibleName,
        ).length
      : 0;
    const textMatches = text
      ? Array.from(document.querySelectorAll(tag)).filter(
          (candidate) =>
            normalize((candidate as HTMLElement).innerText ?? candidate.textContent) === text,
        ).length
      : 0;
    const labelMatches = label
      ? Array.from(document.querySelectorAll("label")).filter(
          (candidate) => normalize(candidate.innerText, 500) === label,
        ).length
      : 0;
    return {
      tag,
      role,
      accessibleName,
      text,
      label,
      placeholder,
      testId,
      id,
      cssPath,
      inputType: normalize(element.getAttribute("type"), 80),
      attributes,
      uniqueness: {
        testId: Boolean(testId && count(`[data-testid="${escapeAttribute(testId)}"]`) === 1),
        role: Boolean(role && roleMatches === 1),
        label: Boolean(label && labelMatches === 1),
        placeholder: Boolean(
          placeholder && count(`[placeholder="${escapeAttribute(placeholder)}"]`) === 1,
        ),
        text: Boolean(text && textMatches === 1),
        id: Boolean(id && count(`[id="${escapeAttribute(id)}"]`) === 1),
        css: count(cssPath) === 1,
        attributes: attributeUniqueness,
      },
    };
  };

  const isFillable = (element: Element): boolean => {
    if (element instanceof HTMLTextAreaElement) return true;
    if ((element as HTMLElement).isContentEditable) return true;
    if (!(element instanceof HTMLInputElement)) return false;
    return !["button", "checkbox", "file", "hidden", "image", "radio", "reset", "submit"].includes(
      element.type,
    );
  };

  const fieldValue = (element: Element): string => {
    if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
      return element.value.slice(0, 10_000);
    }
    return ((element as HTMLElement).innerText ?? element.textContent ?? "").slice(0, 10_000);
  };

  const emitFill = (element: Element) => {
    const sensitive =
      element instanceof HTMLInputElement &&
      (element.type === "password" ||
        ["current-password", "new-password"].includes(element.autocomplete));
    emit({
      type: "fill",
      value: sensitive ? null : fieldValue(element),
      sensitive,
      target: snapshot(element),
      timestamp: new Date().toISOString(),
    });
  };

  document.addEventListener(
    "pointermove",
    (event) => {
      if (!assertionPickerActive && !liveInspectorActive) return;
      const element = elementFrom(event);
      if (!element || element === pickerOverlay) return;
      pickerOverlay ??= document.createElement("div");
      if (!pickerOverlay.isConnected) {
        Object.assign(pickerOverlay.style, {
          position: "fixed",
          pointerEvents: "none",
          zIndex: "2147483647",
          borderRadius: "4px",
        });
        document.documentElement.append(pickerOverlay);
      }
      const box = element.getBoundingClientRect();
      Object.assign(pickerOverlay.style, {
        border: assertionPickerActive ? "2px solid #7c5cff" : "2px solid #4f8cff",
        background: assertionPickerActive ? "rgba(124, 92, 255, 0.12)" : "rgba(79, 140, 255, 0.12)",
        left: `${box.left}px`,
        top: `${box.top}px`,
        width: `${box.width}px`,
        height: `${box.height}px`,
      });
      if (liveInspectorActive && element !== lastInspectedElement) {
        lastInspectedElement = element;
        if (inspectionTimer) window.clearTimeout(inspectionTimer);
        inspectionTimer = window.setTimeout(() => emitInspectedElement(element), 80);
      }
    },
    true,
  );

  document.addEventListener(
    "pointerover",
    (event) => {
      if (!event.isTrusted || assertionPickerActive || liveInspectorActive) return;
      const element = elementFrom(event);
      if (!element) return;
      if (hoverTimer) window.clearTimeout(hoverTimer);
      hoverTimer = window.setTimeout(
        () =>
          emit({
            type: "hover",
            value: null,
            sensitive: false,
            target: snapshot(element),
            timestamp: new Date().toISOString(),
          }),
        700,
      );
    },
    true,
  );

  document.addEventListener(
    "pointerdown",
    (event) => {
      if (hoverTimer) window.clearTimeout(hoverTimer);
      const element = elementFrom(event);
      if (event.isTrusted && element) dragStart = { element, x: event.clientX, y: event.clientY };
    },
    true,
  );

  document.addEventListener(
    "pointerup",
    (event) => {
      const start = dragStart;
      dragStart = null;
      const target = elementFrom(event);
      if (!event.isTrusted || !start || !target) return;
      if (Math.hypot(event.clientX - start.x, event.clientY - start.y) < 8) return;
      emit({
        type: "dragAndDrop",
        value: null,
        sensitive: false,
        target: snapshot(start.element),
        secondaryTarget: snapshot(target),
        timestamp: new Date().toISOString(),
      });
    },
    true,
  );

  document.addEventListener(
    "keydown",
    (event) => {
      if (
        !event.isTrusted ||
        (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey)
      )
        return;
      const element = elementFrom(event) ?? document.body;
      const key = [
        event.ctrlKey ? "Control" : "",
        event.metaKey ? "Meta" : "",
        event.altKey ? "Alt" : "",
        event.shiftKey ? "Shift" : "",
        event.key,
      ]
        .filter(Boolean)
        .join("+");
      emit({
        type: "press",
        value: key,
        sensitive: false,
        target: snapshot(element),
        timestamp: new Date().toISOString(),
      });
    },
    true,
  );

  document.addEventListener(
    "scroll",
    (event) => {
      if (!event.isTrusted) return;
      const element = elementFrom(event) ?? document.scrollingElement ?? document.documentElement;
      if (scrollTimer) window.clearTimeout(scrollTimer);
      scrollTimer = window.setTimeout(() => {
        const target = element as HTMLElement;
        emit({
          type: "scroll",
          value: JSON.stringify({ deltaX: target.scrollLeft, deltaY: target.scrollTop }),
          sensitive: false,
          target: snapshot(element),
          timestamp: new Date().toISOString(),
        });
      }, 300);
    },
    true,
  );

  document.addEventListener(
    "click",
    (event) => {
      if (!event.isTrusted) return;
      const element = elementFrom(event);
      if (assertionPickerActive && element && element !== pickerOverlay) {
        event.preventDefault();
        event.stopImmediatePropagation();
        const target = snapshot(element);
        setAssertionPicker(false);
        emit({
          type: "assertText",
          value: target.text ?? target.accessibleName ?? "Expected text",
          sensitive: false,
          target,
          timestamp: new Date().toISOString(),
        });
        return;
      }
      if (!element || isFillable(element) || element instanceof HTMLSelectElement) return;
      emit({
        type: "click",
        value: null,
        sensitive: false,
        target: snapshot(element),
        timestamp: new Date().toISOString(),
      });
    },
    true,
  );

  document.addEventListener(
    "input",
    (event) => {
      if (!event.isTrusted) return;
      const element = elementFrom(event);
      if (!element || !isFillable(element)) return;
      const pending = pendingInputs.get(element);
      if (pending) clearTimeout(pending);
      pendingInputs.set(
        element,
        window.setTimeout(() => {
          pendingInputs.delete(element);
          emitFill(element);
        }, 350),
      );
    },
    true,
  );

  document.addEventListener(
    "change",
    (event) => {
      if (!event.isTrusted) return;
      const element = elementFrom(event);
      if (!element) return;
      const pending = pendingInputs.get(element);
      if (pending) {
        clearTimeout(pending);
        pendingInputs.delete(element);
      }
      if (element instanceof HTMLSelectElement) {
        emit({
          type: "selectOption",
          value: element.value.slice(0, 10_000),
          sensitive: false,
          target: snapshot(element),
          timestamp: new Date().toISOString(),
        });
      } else if (element instanceof HTMLInputElement && element.type === "file") {
        emit({
          type: "uploadFile",
          value: JSON.stringify(Array.from(element.files ?? []).map((file) => file.name)),
          sensitive: false,
          target: snapshot(element),
          timestamp: new Date().toISOString(),
        });
      } else if (isFillable(element)) {
        emitFill(element);
      }
    },
    true,
  );
}
