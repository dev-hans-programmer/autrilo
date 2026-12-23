import type { RecorderLiveInput, RecorderSession, RecorderViewport } from "@autrilo/contracts";

export interface BrowserElementSnapshot {
  tag: string;
  role: string | null;
  accessibleName: string | null;
  text: string | null;
  label: string | null;
  placeholder: string | null;
  testId: string | null;
  id: string | null;
  cssPath: string;
  inputType: string | null;
  attributes: Record<string, string>;
  uniqueness: {
    testId: boolean;
    role: boolean;
    label: boolean;
    placeholder: boolean;
    text: boolean;
    id: boolean;
    css: boolean;
    attributes: Record<string, boolean>;
  };
}

export interface BrowserFrameContext {
  pageId: string;
  url: string;
  name: string;
  isMainFrame: boolean;
}

export interface BrowserActionSnapshot {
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
    | "download";
  value: string | null;
  sensitive: boolean;
  target: BrowserElementSnapshot;
  secondaryTarget?: BrowserElementSnapshot | undefined;
  frame: BrowserFrameContext;
  timestamp: string;
}

export interface BrowserElementHoverSnapshot {
  target: BrowserElementSnapshot;
  frame: BrowserFrameContext;
}

export type BrowserNavigationSnapshot = BrowserFrameContext;

export interface BrowserLiveFrame {
  sequence: number;
  mimeType: "image/jpeg";
  data: string;
  width: number;
  height: number;
  timestamp: number;
}

export interface RecorderBrowser {
  currentUrl(): string;
  navigate(url: string): Promise<void>;
  startAssertionPicker(): Promise<void>;
  cancelAssertionPicker(): Promise<void>;
  subscribeLiveView(
    frameListener: (frame: BrowserLiveFrame) => void,
    elementListener: (element: BrowserElementHoverSnapshot) => void,
  ): Promise<() => Promise<void>>;
  dispatchInput(input: RecorderLiveInput): Promise<void>;
  storageState(): Promise<string>;
  close(): Promise<void>;
  onNavigated(listener: (navigation: BrowserNavigationSnapshot) => void): void;
  onAction(listener: (action: BrowserActionSnapshot) => void): void;
  onClosed(listener: () => void): void;
}

export interface RecorderBrowserFactory {
  readonly mode: RecorderSession["browserMode"];
  open(options: { viewport: RecorderViewport; defaultTimeoutMs: number }): Promise<RecorderBrowser>;
  close(): Promise<void>;
}
