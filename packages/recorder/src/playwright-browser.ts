import { chromium, type Browser, type BrowserContext, type Page } from "playwright";

import type { RecorderBrowser, RecorderBrowserFactory } from "./browser.js";

export class PlaywrightRecorderBrowserFactory implements RecorderBrowserFactory {
  private browserPromise: Promise<Browser> | undefined;

  constructor(private readonly headless: boolean) {}

  async open(options: Parameters<RecorderBrowserFactory["open"]>[0]): Promise<RecorderBrowser> {
    const browser = await this.browser();
    const context = await browser.newContext({ viewport: options.viewport });
    const page = await context.newPage();
    page.setDefaultTimeout(options.defaultTimeoutMs);
    page.setDefaultNavigationTimeout(options.defaultTimeoutMs);
    return new PlaywrightRecorderBrowser(context, page);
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
  constructor(
    private readonly context: BrowserContext,
    private readonly page: Page,
  ) {}

  currentUrl(): string {
    return this.page.url();
  }

  async navigate(url: string): Promise<void> {
    await this.page.goto(url, { waitUntil: "domcontentloaded" });
  }

  async close(): Promise<void> {
    await this.context.close();
  }

  onNavigated(listener: (url: string) => void): void {
    this.page.on("framenavigated", (frame) => {
      if (frame === this.page.mainFrame()) listener(frame.url());
    });
  }

  onClosed(listener: () => void): void {
    this.page.on("close", listener);
  }
}
