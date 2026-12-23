import type { BrowserSession } from "@autrilo/execution";
import { createDecipheriv, createHash } from "node:crypto";
import type { ExecutionContext, Locator as WorkflowLocator } from "@autrilo/workflow";
import {
  chromium,
  firefox,
  webkit,
  type Browser,
  type BrowserContext,
  type Frame,
  type Locator,
  type Page,
} from "playwright";

export interface BrowserSessionFactory {
  create(browser?: "chromium" | "firefox" | "webkit", authState?: string): Promise<BrowserSession>;
  isReady(): Promise<boolean>;
  close(): Promise<void>;
}

function openAuthState(token: string, secret: string): string {
  const [version, iv, tag, encrypted] = token.split(".");
  if (version !== "v1" || !iv || !tag || !encrypted)
    throw new Error("Authentication state token is invalid");
  const key = createHash("sha256").update(secret).digest();
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([
    decipher.update(Buffer.from(encrypted, "base64url")),
    decipher.final(),
  ]).toString("utf8");
}

export class PlaywrightSessionFactory implements BrowserSessionFactory {
  private readonly browserPromises = new Map<"chromium" | "firefox" | "webkit", Promise<Browser>>();

  constructor(
    private readonly options: {
      headless: boolean;
      defaultTimeoutMs: number;
      authStateEncryptionKey: string;
    },
  ) {}

  async create(
    engine: "chromium" | "firefox" | "webkit" = "chromium",
    authState?: string,
  ): Promise<BrowserSession> {
    const browser = await this.browser(engine);
    const storageState = authState
      ? JSON.parse(openAuthState(authState, this.options.authStateEncryptionKey))
      : undefined;
    const context = await browser.newContext(storageState ? { storageState } : {});
    const page = await context.newPage();
    page.setDefaultTimeout(this.options.defaultTimeoutMs);
    page.setDefaultNavigationTimeout(this.options.defaultTimeoutMs);
    return new PlaywrightSession(context, page);
  }

  async isReady(): Promise<boolean> {
    try {
      return (await this.browser("chromium")).isConnected();
    } catch {
      return false;
    }
  }

  async close(): Promise<void> {
    await Promise.all(
      [...this.browserPromises.values()].map(async (browser) => (await browser).close()),
    );
  }

  private browser(engine: "chromium" | "firefox" | "webkit"): Promise<Browser> {
    const existing = this.browserPromises.get(engine);
    if (existing) return existing;
    const launcher = engine === "firefox" ? firefox : engine === "webkit" ? webkit : chromium;
    const launched = launcher.launch({ headless: this.options.headless });
    this.browserPromises.set(engine, launched);
    return launched;
  }
}

class PlaywrightSession implements BrowserSession {
  private activeRoot: Page | Frame;

  constructor(
    private readonly context: BrowserContext,
    private readonly page: Page,
  ) {
    this.activeRoot = page;
  }

  async useContext(executionContext?: ExecutionContext): Promise<void> {
    if (!executionContext) {
      this.activeRoot = this.page;
      return;
    }
    const pageIndex = /^page-(\d+)$/.exec(executionContext.pageId)?.[1];
    const targetPage = pageIndex
      ? this.context.pages()[Number(pageIndex) - 1]
      : this.context.pages().find((candidate) => candidate.url() === executionContext.pageId);
    if (!targetPage) throw new Error(`Recorded page '${executionContext.pageId}' is not open`);
    if (!executionContext.frame) {
      this.activeRoot = targetPage;
      return;
    }
    const targetFrame = targetPage.frames().find((frame) => {
      if (executionContext.frame?.name) return frame.name() === executionContext.frame.name;
      return frame.url() === executionContext.frame?.url;
    });
    if (!targetFrame) throw new Error("Recorded frame is not available on the target page");
    this.activeRoot = targetFrame;
  }

  async goto(
    url: string,
    options: {
      waitUntil?: "commit" | "domcontentloaded" | "load" | "networkidle";
      timeoutMs?: number;
    },
  ): Promise<void> {
    await this.activeRoot.goto(url, {
      ...(options.waitUntil ? { waitUntil: options.waitUntil } : {}),
      ...(options.timeoutMs ? { timeout: options.timeoutMs } : {}),
    });
  }

  async click(locator: WorkflowLocator, timeoutMs?: number): Promise<void> {
    await this.locator(locator).click(timeoutMs ? { timeout: timeoutMs } : {});
  }

  async fill(locator: WorkflowLocator, value: string, timeoutMs?: number): Promise<void> {
    await this.locator(locator).fill(value, timeoutMs ? { timeout: timeoutMs } : {});
  }

  async selectOption(locator: WorkflowLocator, value: string, timeoutMs?: number): Promise<void> {
    await this.locator(locator).selectOption(value, timeoutMs ? { timeout: timeoutMs } : {});
  }

  async hover(locator: WorkflowLocator, timeoutMs?: number): Promise<void> {
    await this.locator(locator).hover(timeoutMs ? { timeout: timeoutMs } : {});
  }

  async press(
    locator: WorkflowLocator | undefined,
    key: string,
    timeoutMs?: number,
  ): Promise<void> {
    if (locator) await this.locator(locator).press(key, timeoutMs ? { timeout: timeoutMs } : {});
    else await this.page.keyboard.press(key);
  }

  async dragAndDrop(
    source: WorkflowLocator,
    target: WorkflowLocator,
    timeoutMs?: number,
  ): Promise<void> {
    await this.locator(source).dragTo(
      this.locator(target),
      timeoutMs ? { timeout: timeoutMs } : {},
    );
  }

  async scroll(
    locator: WorkflowLocator | undefined,
    deltaX: number,
    deltaY: number,
  ): Promise<void> {
    if (locator)
      await this.locator(locator).evaluate(
        "(element, value) => element.scrollBy(value.x, value.y)",
        { x: deltaX, y: deltaY },
      );
    else
      await this.activeRoot.evaluate("(value) => globalThis.scrollBy(value.x, value.y)", {
        x: deltaX,
        y: deltaY,
      });
  }

  async uploadFile(locator: WorkflowLocator, files: string[], timeoutMs?: number): Promise<void> {
    await this.locator(locator).setInputFiles(files, timeoutMs ? { timeout: timeoutMs } : {});
  }

  async download(
    locator: WorkflowLocator,
    timeoutMs?: number,
  ): Promise<{ filename: string; contentType: string; bytes: Uint8Array }> {
    const [download] = await Promise.all([
      this.page.waitForEvent("download", timeoutMs ? { timeout: timeoutMs } : {}),
      this.locator(locator).click(timeoutMs ? { timeout: timeoutMs } : {}),
    ]);
    const stream = await download.createReadStream();
    if (!stream) throw new Error("Downloaded file is unavailable");
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(Buffer.from(chunk));
    return {
      filename: download.suggestedFilename(),
      contentType: "application/octet-stream",
      bytes: Buffer.concat(chunks),
    };
  }

  async waitForTimeout(durationMs: number): Promise<void> {
    await this.page.waitForTimeout(durationMs);
  }

  async waitForLoadState(
    state: "domcontentloaded" | "load" | "networkidle",
    timeoutMs?: number,
  ): Promise<void> {
    await this.page.waitForLoadState(state, timeoutMs ? { timeout: timeoutMs } : {});
  }

  async waitForUrl(url: string, timeoutMs?: number): Promise<void> {
    await this.page.waitForURL(url, timeoutMs ? { timeout: timeoutMs } : {});
  }

  async waitFor(
    locator: WorkflowLocator,
    state: "attached" | "detached" | "visible" | "hidden",
    timeoutMs?: number,
  ): Promise<void> {
    await this.locator(locator).waitFor({ state, ...(timeoutMs ? { timeout: timeoutMs } : {}) });
  }

  async textContent(locator: WorkflowLocator, timeoutMs?: number): Promise<string> {
    return this.locator(locator).innerText(timeoutMs ? { timeout: timeoutMs } : {});
  }

  async inputValue(locator: WorkflowLocator, timeoutMs?: number): Promise<string> {
    return this.locator(locator).inputValue(timeoutMs ? { timeout: timeoutMs } : {});
  }

  async screenshot(options: { fullPage: boolean }): Promise<Uint8Array> {
    return this.page.screenshot({ type: "png", fullPage: options.fullPage });
  }

  async close(): Promise<void> {
    await this.context.close();
  }

  private locator(locator: WorkflowLocator): Locator {
    switch (locator.by) {
      case "role":
        return this.activeRoot.getByRole(locator.role as Parameters<Page["getByRole"]>[0], {
          ...(locator.name ? { name: locator.name } : {}),
          ...(locator.exact === undefined ? {} : { exact: locator.exact }),
        });
      case "label":
        return this.activeRoot.getByLabel(locator.value);
      case "placeholder":
        return this.activeRoot.getByPlaceholder(locator.value);
      case "text":
        return this.activeRoot.getByText(locator.value);
      case "testId":
        return this.activeRoot.getByTestId(locator.value);
      case "css":
        return this.activeRoot.locator(locator.value);
    }
  }
}
