# R7 complete recorder

R7 keeps recording, workflow compilation and execution separate. The recorder captures semantic actions and page/frame context; the compiler produces the versioned workflow language; workers replay that immutable definition.

## Capabilities

- Dataset drafts accept CSV or JSON and expose an editable grid before publication.
- Run configurations persist workflow, dataset, environment, browser and optional encrypted authentication state in PostgreSQL.
- Chromium, Firefox and WebKit are selected per run and recorded in the immutable run manifest.
- Upload and download steps are first-class workflow operations. Downloads are retained as run artifacts.
- Page IDs and frame metadata route recorded actions across tabs, popups and iframes.
- Hover, keyboard shortcuts, drag-and-drop and scrolling compile to typed workflow steps.
- Generated CSS paths cross open shadow roots; semantic role and label locators remain preferred.
- Explicit time, page-load, URL and element-state waits are available in Recorder Studio and Workflow Studio.
- Password fields compile to `{{secret.password}}`; workers resolve secret references at execution time without persisting values.

## Authentication state

`Capture login` serializes Playwright storage state and encrypts it with AES-256-GCM. Only the encrypted token is stored in a run configuration and immutable run snapshot. API and worker processes must share `AUTH_STATE_ENCRYPTION_KEY`. Use a managed secret and rotate it deliberately in production; changing it invalidates previously captured states.

## Operational notes

Run `pnpm db:migrate` after upgrading and `pnpm browser:install` to provision all three browser engines. Closed shadow roots cannot be inspected by browser automation and remain outside the supported boundary.
