# Keeping the Marketplace page current

`README.md` is the page new users see on the VS Code Marketplace and in the Extensions view. `package.json` `description` is the one-line summary under the name in search results. Both go stale quietly: nothing fails when a screenshot shows last month's UI.

## When to refresh

Check this list before you finish any change that users can see:

| Your change | Refresh |
|---|---|
| A feature, command, chat command or setting is added, renamed or removed | README text (feature section, command table, Reference) |
| The pitch changes (what the extension is for, which tools it needs or supports) | README "What it does" and `package.json` `description` / `keywords` |
| A surface in a screenshot looks different (canvas, board, card page, tour, agent picker) | That screenshot |
| How the parts connect changes (AI routing, supported agents, storage, integrations) | `images/architecture.svg` |
| The lanes, artifacts per lane or the board columns change | `images/workflow.svg` |

Internal refactors, test changes and fixes that don't change what users see need nothing.

## Images

| File | What it shows | Source |
|---|---|---|
| `images/canvas-overview.png` | Whole canvas, all four lanes, zoomed out to ~41% | Screenshot |
| `images/canvas-cards.png` | Canvas at 100% with the sidebar (Artifacts, Next Up) | Screenshot, crop `0,30,1640,960` |
| `images/product-tour.png` | Tour step 1 on first open | Screenshot |
| `images/start-from-repo.png` | Empty canvas in a code folder with no board (Start from this repo) | `vscode-cdp-shot.mjs --vsix <vsix> --theme dark --command "View: Close Panel" --command "View: Close Secondary Side Bar" --command "Agile Agent Canvas: Open Visual Canvas" --clip 353,62,1247,690 --name start-from-repo --out images` |
| `images/agentic-kanban.png` | Agents board | Screenshot |
| `images/card-page.png` | A story's card page (S-1.2) after a run: verdict and Conversation | Screenshot, crop `704,296,720,498` |
| `images/agent-picker.png` | Agent chip with "All agents" expanded | Screenshot, crop `362,160,598,462` |
| `images/architecture.svg` → `.png` | How the parts connect | Diagram |
| `images/workflow.svg` → `.png` | Idea → lanes → board | Diagram |

Crops are `x,y,width,height` in pixels of a 1920×1080 window and move when the layout changes, so check each crop by eye.

The Marketplace rejects SVG images in a README, so the README links the PNGs. `vsce package` rewrites relative image links to `github.com/.../raw/HEAD/images/...`, so new images show on the Marketplace only after they are on `main`. `images/**` is excluded from the VSIX.

## Re-render diagrams

Edit the SVG, then:

```bash
node scripts/readme-assets/render-diagrams.mjs              # all diagrams
node scripts/readme-assets/render-diagrams.mjs architecture # one
```

It uses headless Chrome or Edge (`CHROME_PATH` overrides). Open the PNG and check that labels don't collide with lines.

## Retake screenshots

Screenshots come from the real extension, built from the branch you are changing, with the bundled sample project (TaskFlow Pro). Don't stage them from a dev server or edited HTML.

1. Build the VSIX: `npm run vsce:package`.
2. Open a clean VS Code window (Windows) with only that VSIX installed, on a fresh copy of `resources/sample-project`:

   ```powershell
   ./scripts/readme-assets/setup-vscode.ps1 -Vsix <path-to.vsix>
   ```

   It uses its own profile and extensions folder, so it doesn't touch yours, and turns off VS Code's built-in chat, which would otherwise take keyboard focus.
3. Drive the window with `scripts/readme-assets/vscode-shot.ps1` (`size`, `command`, `click`, `keys`, `shot`, `crop`). Start with `-Action size -Arg 1920x1080`, then `-Action command -Arg 'View: Close Panel'` and `-Action command -Arg 'Agile Agent Canvas: Open Visual Canvas'`. Don't touch the keyboard or mouse while it runs: keystrokes go to whatever has focus.
4. Shot list, in order:
   - **Tour:** click the Agile Agent Canvas icon in the Activity Bar so the sidebar shows, then shoot while tour step 1 is open.
   - **Cards:** click **End Tour**, shoot at 100%.
   - **Overview:** click empty canvas, press `M` (minimap off), close the key bar, click the zoom-out button until ~41%, shoot.
   - **Board:** click **Agents** in the header, wait until the agent chip stops saying "Checking agents…", shoot.
   - **Thread:** open S-1.2 in the **Thread** tab (**Agile Agent Canvas: Show Thread**, then `S-1.2`), crop to the editor area (`images/thread.png`).
   - **Agent picker:** click the agent chip, then **All agents**, shoot.
   - **Card page:** close the picker and open S-1.2. It needs a run first: put `"agileagentcanvas.agents.harness": "claude"`, `"agileagentcanvas.agents.isolation": "none"` and `"agileagentcanvas.kanban.autoAdvance": false` in the workspace's `.vscode/settings.json`, send the agent a small task in the card's message box (for example: add `src/board/columns.js` exporting the five columns, with a test), wait for the verdict, close the panel and shoot. Crop above the first step row that shows a file path: paths and the agent's notes can name your user folder or your tools.
5. Look at every image before committing: no tooltips, no notifications, no sign-in prompts or error banners, nothing personal. The test profile turns Codeburn off (`agileagentcanvas.codeburn.enabled: false`): its status bar item shows your real AI spend, so never shoot with it on. It also uses VS Code's simple file dialogs and custom dialogs, so save prompts (Export image) and confirmations (Sign off) appear inside the window and can be answered with keys.

   If clicks or keys don't reach the canvas, or Windows won't bring the window to the front while you work, drive it over DevTools instead: start the test profile's `Code.exe` with `--remote-debugging-port=9333` (the `code` launcher drops the flag), then send keys and clicks and take captures through the DevTools protocol. If the canvas stays blank with `ERR_NAME_NOT_RESOLVED` on its assets, close VS Code, delete `vsc-user\Service Worker` and start it again.

   `scripts/readme-assets/vscode-cdp-shot.mjs` does this in one command and needs no focus, so it runs while you work. It opens a fresh folder in its own profile, runs palette commands and saves one PNG per theme:

   ```bash
   node scripts/readme-assets/vscode-cdp-shot.mjs                        # empty code folder, canvas, light + dark
   node scripts/readme-assets/vscode-cdp-shot.mjs --folder sample --theme dark --command "Agile Agent Canvas: Show Thread"
   node scripts/readme-assets/vscode-cdp-shot.mjs --vsix out.vsix        # the packaged build, for README images
   ```

   Without `--vsix` it runs your checkout as the extension under development: fine for checking a UI change, but take README images with `--vsix`. Options are listed at the top of the file.
6. Close the test window. Its files stay in `%TEMP%\aac-readme\<id>`, which setup-vscode.ps1 prints. Each checkout (each worktree) gets its own folder and window, so two sessions taking screenshots at once neither wipe nor drive each other's window.

## Text

Write for someone who has never heard of BMAD: say what the user gets, in plain words, before how it works. Keep feature claims true for the build you screenshot, and check them against `package.json` (commands, settings, chat commands) rather than older README text. README-only changes need no CHANGELOG entry.
