export const youtubeWorkflow = JSON.stringify(
  {
    schemaVersion: 1,
    steps: [
      {
        id: "open-youtube",
        type: "goto",
        url: "/",
        waitUntil: "domcontentloaded",
        timeoutMs: 30000,
      },
      {
        id: "enter-search",
        type: "fill",
        locator: { by: "css", value: 'input[name="search_query"]' },
        value: "{{data.query}}",
        timeoutMs: 30000,
      },
      {
        id: "click-search",
        type: "click",
        locator: { by: "css", value: "button#search-icon-legacy" },
        timeoutMs: 30000,
      },
      {
        id: "wait-for-results",
        type: "waitFor",
        locator: { by: "css", value: "ytd-search ytd-video-renderer:first-of-type" },
        state: "visible",
        timeoutMs: 30000,
      },
      {
        id: "verify-results",
        type: "assertText",
        locator: { by: "css", value: "ytd-search" },
        expected: "{{data.expected}}",
        match: "contains",
        timeoutMs: 30000,
      },
      {
        id: "capture-title",
        type: "extractText",
        locator: { by: "css", value: "ytd-video-renderer:first-of-type #video-title" },
        saveAs: "firstVideoTitle",
        timeoutMs: 30000,
      },
      { id: "capture-evidence", type: "screenshot", name: "youtube-results", fullPage: true },
    ],
  },
  null,
  2,
);

export const youtubeDataset = JSON.stringify(
  {
    schemaVersion: 1,
    rows: [{ query: "Playwright tutorial", expected: "Playwright" }],
  },
  null,
  2,
);
