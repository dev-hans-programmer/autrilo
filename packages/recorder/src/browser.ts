import type { RecorderViewport } from "@flits/contracts";

export interface RecorderBrowser {
  currentUrl(): string;
  navigate(url: string): Promise<void>;
  close(): Promise<void>;
  onNavigated(listener: (url: string) => void): void;
  onClosed(listener: () => void): void;
}

export interface RecorderBrowserFactory {
  open(options: { viewport: RecorderViewport; defaultTimeoutMs: number }): Promise<RecorderBrowser>;
  close(): Promise<void>;
}
