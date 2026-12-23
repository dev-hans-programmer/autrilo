import type { BrowserSession } from "@flits/execution";
import type { Locator as WorkflowLocator } from "@flits/workflow";
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from "playwright";

export interface BrowserSessionFactory {
  create(): Promise<BrowserSession>;
  isReady(): Promise<boolean>;
  close(): Promise<void>;
}

export class PlaywrightSessionFactory implements BrowserSessionFactory {
  private browserPromise: Promise<Browser> | undefined;

  constructor(private readonly options: { headless: boolean; defaultTimeoutMs: number }) {}

  async create(): Promise<BrowserSession> {
    const browser = await this.browser();
    const context = await browser.newContext();
    const page = await context.newPage();
    page.setDefaultTimeout(this.options.defaultTimeoutMs);
    page.setDefaultNavigationTimeout(this.options.defaultTimeoutMs);
    return new PlaywrightSession(context, page);
  }

  async isReady(): Promise<boolean> {
    try {
      return (await this.browser()).isConnected();
    } catch {
      return false;
    }
  }

  async close(): Promise<void> {
    if (this.browserPromise) await (await this.browserPromise).close();
  }

  private browser(): Promise<Browser> {
    this.browserPromise ??= chromium.launch({ headless: this.options.headless });
    return this.browserPromise;
  }
}

class PlaywrightSession implements BrowserSession {
  constructor(
    private readonly context: BrowserContext,
    private readonly page: Page,
  ) {}

  async goto(
    url: string,
    options: {
      waitUntil?: "commit" | "domcontentloaded" | "load" | "networkidle";
      timeoutMs?: number;
    },
  ): Promise<void> {
    await this.page.goto(url, {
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

  async screenshot(options: { fullPage: boolean }): Promise<Uint8Array> {
    return this.page.screenshot({ type: "png", fullPage: options.fullPage });
  }

  async close(): Promise<void> {
    await this.context.close();
  }

  private locator(locator: WorkflowLocator): Locator {
    switch (locator.by) {
      case "role":
        return this.page.getByRole(locator.role as Parameters<Page["getByRole"]>[0], {
          ...(locator.name ? { name: locator.name } : {}),
          ...(locator.exact === undefined ? {} : { exact: locator.exact }),
        });
      case "label":
        return this.page.getByLabel(locator.value);
      case "placeholder":
        return this.page.getByPlaceholder(locator.value);
      case "text":
        return this.page.getByText(locator.value);
      case "testId":
        return this.page.getByTestId(locator.value);
      case "css":
        return this.page.locator(locator.value);
    }
  }
}
