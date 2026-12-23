# Changelog

Updates and improvements in Prevue AEC 3D Review Suite.

## [Unreleased]

### Added
- Show saved Prevue projects automatically in a table with clickable browser-open links on the first prompt of an AI assistant session.
- Add direct database handlers so AI assistants can list, update, resolve, reopen, and delete issues and manage project sharing without an open browser model.
- Store compressed viewport capture snapshots in private cloud storage with 1-hour signed links and automatic daily cleanup so chat-based AI clients can display screenshots inline.

### Fixed
- Show the Disconnect button when connected, toggle the primary button label between Connect and Re-Connect, and force a fresh real-time channel re-subscription on Re-Connect in the AI connection modal.
- Return raw image blocks directly for viewport capture requests so AI clients such as Gemini display screenshots instead of status text, and compress captures adaptively to stay within real-time relay limits.
- Accept top-level filter arguments when isolating, hiding, or ghosting model layers, and return matched element counts.
- Wire previously unconnected camera view, projection, ambient occlusion intensity, sun angle, Revit sheet selection, section box reset/flip, share modal, and viewport layout actions for AI assistants.
- Preserve the host model and aggregate geometry, bounds, storeys, sheets, rooms, and metadata across linked federated models during AI inspection, with separate per-model breakdowns and unloaded link reporting.
- Use world-space model scale and shared unit conversion utilities for accurate quantity takeoffs and formatted distance measurements across millimeter, meter, and imperial models.
- Resolve layer names against each mesh's owning federated model across visibility filtering, geometry auditing, and camera focus actions.
- Prevent false disconnected-browser errors during long operations, block destructive actions inside browser batch execution, validate WebMCP arguments through the WASM runtime, and guard undo/redo actions against double-triggering.
- Fail closed on tokens missing a valid expiration timestamp, stop caching zero-valued metrics after worker errors, dispose temporary ghost-mode materials, and surface real issue-creation error messages.
- Sync the advertised AI assistant tool count with the 41 registered tools and add an automated hygiene check to keep it consistent.
- Escape dynamic text and error messages before rendering them in cloud pickers, access sharing lists, the guided tutorial, and storey hierarchy rows.
- Update outdated landing cloud-picker and WebMCP image-block unit tests to match current behavior.

### Improved
- Replace the slow embedded Google Sign-In script on the OAuth consent page with an instant direct Google redirect using SHA-256 nonce matching, and remove unused font references.
- Simplify the AI connection modal subtitle, remove the hardcoded tool count from the header banner, and hide the unreachable shared-URL input section while non-Google drives are disabled.
- Speed up OAuth consent page rendering by initializing Google Sign-In immediately on script load with preconnection and a loading indicator, and update consent copy for any MCP client.
- Reduce OAuth storage writes by deduplicating client registration requests and skipping redundant revocations for expired or already-revoked tokens.
- Reuse per-model bounding boxes during scene inspection, compute mesh metrics through one shared helper, reuse the comment service for AI-created issues, remove the legacy room-code channel, and increase MCP modal compact button heights to meet mobile touch-target minimums.
- Restrict the cloud download proxy cross-origin policy to trusted Prevue and local development origins.
- Add global keyboard focus indicators and reduced-motion accessibility support across the interface.
- Log diagnostic warnings instead of silently ignoring browser cache read, write, metadata parsing, and cleanup errors.

## [1.10.0] - 2026-12-21

### Added
- Support OAuth 2.1 rotating refresh tokens, token revocation, Client ID Metadata Documents (CIMD), RFC 8707 Resource Indicators, and persistent KV storage for authorization-code replay protection and client metadata.
- Add redirect URL trust confirmation warning and clickjacking protection on the OAuth consent page, allowing third-party AI assistants such as Gemini to connect securely.
- Add direct account model listing (owned and shared projects) with clickable open links and account-mismatch hints when no active browser tab is open.
- Add 11 new AI assistant tools (40 total): issue management, issue listing, undo/redo, theme switching, panel toggling, project sharing, federated model alignment, point-to-point measurement, room listing, viewport layouts, and material/category color mode switching.

### Fixed
- Return standard JSON-RPC parse errors (`-32700`) for malformed request bodies on MCP transport endpoints.
- Block cross-user private channel targeting and fail fast on unknown tool names.
- Increase compact button height in the MCP modal to meet mobile touch-target minimums.
- Fix ghost material cloning, world-space elevation checks, safe pattern matching, scaled area calculations, and multi-material quantity takeoffs during AI-driven model inspection and filtering.

### Improved
- Promote Streamable HTTP (`/mcp`) as the primary remote MCP endpoint with session management, dynamic protocol version negotiation, and cache headers on discovery metadata.
- Align the OAuth consent page layout and styling with Prevue's interface and updated MCP endpoint URL.
- Reuse the Supabase client lazily, fail fast on unavailable real-time connections, cap OAuth storage entries, harden Client ID Metadata Document (CIMD) validation, and clean up legacy SSE relay handling.
- Validate tool enum values in the browser WASM runtime, allow retries after transient load failures, guard cross-tab message parsing, and bound rate-limit and model cache memory.
- Tighten cross-origin access on the authentication proxy and fix route trigger placement for both Workers.
- Remove the custom HTML inspector UI, `resources` capability, and manual session room-code prompts across the MCP server, browser UI, and documentation.
- Remind users to check the Prevue 3D viewport after mutating 3D or geometry tasks run.
- Modularize the OAuth implementation into smaller focused modules and update deployment standards so building the browser WASM bundle runs automatically before deploying.

### Changed
- Serve the remote MCP Streamable HTTP endpoint, SSE transport, and OAuth discovery routes from `/mcp` via proxy redirects, and update frontend MCP endpoint references.

## [1.9.0] - 2026-12-20

### Added
- Remote AI connector packaging for Google Antigravity, Anthropic Claude, and OpenAI Codex / ChatGPT with interactive inspector UI, tool safety annotations, public docs, and privacy pages.
- OAuth 2.1 + PKCE sign-in using Google Identity Services with automatic account-based pairing so connected AI assistants no longer require manual room codes.

### Improved
- Restrict batch execution to safe operations so destructive actions always require direct confirmation.

## [1.8.2] - 2026-12-14

### Added
- Control project browsing, model opening, federated model linking, camera views, sun lighting, section boxes, 2D sheets, and batch actions from connected AI assistants.
- Match 2D Revit sheet paper bounds to title block linework, render title block vector geometry and sheet text, and render placed Revit schedule tables directly on sheets.
- Render Revit 3D model lines in the 3D viewport from extracted model curve annotations.
- Enable real-time multi-user presence and camera collaboration across production builds.
- Support saving 2D Revit sheet markups with sheet pan and zoom state, plus bidirectional navigation between 3D view and 2D sheets.
- Check for upstream `openskp` and `revit-dll` updates when starting the development server.
- Add automated 3D clash geometry, visualizer, inspector UI, and end-to-end Revit clash tests.
- Capture composite 3D/2D view and markup thumbnails on save, render markup previews in the comments list, and support editing saved markup strokes and discussion replies.
- Capture 2D Revit sheet snapshots in PDF and BCF exports.

### Changed
- Run AI assistant model tools directly in the browser with support for browser-native AI agents alongside remote AI connections.
- Require online cloud-saved projects for markups and comments, disabling offline comment queuing and commenting on local models.
- Require placing a 3D reference pin on the model before enabling markup drawing tools, and exit markup mode automatically after saving.

### Improved
- Make the AI assistant connection button and dialog available on the Home screen after sign-in, and return model summaries automatically when opening or linking models.
- Speed up large-model quantity takeoffs in the background without slowing down 3D navigation.
- Isolate colliding elements without ghosting by default, frame each clash with a centered 3D section box, emit one marker per separated collision cluster, and scale clash spheres to 0.1% of model size.
- Add sheet number/name search filtering and per-sheet linework caching in the 2D Revit Sheets browser, and hide 3D navigation actions for 2D-only views.
- Split the mobile markup top bar into two centered rows with larger buttons and icons for touch ergonomics.
- Balance the mobile bottom toolbar into two even rows on narrow phone viewports.
- Declutter the Clash Inspector sidebar with a left close button, collapsible filter and tolerance drawer, active row highlighting, and `0.05%` model-scaled clash spheres.
- Improve the fullscreen Comments modal layout with wrapping filter controls, proper search input sizing, wrapped note and description text, and `Chat` moved to the Actions column.
- Apply Prevue fonts, origami logo, and on-screen lighting and postproduction to PDF issue report exports.

### Fixed
- Fix clash detection sphere placement by clustering intersection regions, computing world-space clearance midpoints, and safely reading interleaved vertex buffers.
- Fix markup saving and open the right-side saved markups list when entering Markup mode, hiding 3D comment pins when inspecting an issue, keeping markups visible on arrival, and hiding them when zooming or moving the camera.
- Fix blank 3D viewport and ViewCube issues during clash inspection, exclude 2D lines from clash detection and Ghost mode, and zoom directly into selected clashes.

## [1.8.1] - 2026-12-07

### Fixed
- Avoid a Revit WebAssembly object-borrow panic during large-model GLB conversion.
- Keep Revit model categories visible on initial load when mesh names include level or grid labels.
- Fix Revit per-level clipping and plan view generation when level metadata uses map entries or mesh-level elevations.
- Ensure the loading overlay video remains muted, loops reliably, and resumes playback during large model downloads.

### Improved
- Improve layer hierarchy state cleanup on unload, compound visibility sync, category group filtering, and local blob URL cleanup.
- Skip caching for local Revit model opens so updates reload fresh, and throttle network download progress callbacks.

### Changed
- Keep all cloud drive pickers and URL guides disabled except Google Drive on the landing screen.

## [1.8.0] - 2026-12-02

### Added
- Enable Egnyte in-app cloud file picker on the landing screen.
- Add pre-export IFC4 layer-to-category mapping and local building level setup for non-Revit and non-IFC models, storing exported elements inside their assigned building storeys.
- Extract and surface Revit phases, navigable 3D/plan/section/elevation views, spaces, areas, annotations, and family symbol metadata in Properties, Search, Hierarchy, and the camera menu.

### Fixed
- Unify 3D level datum frames across building geometry and grids, and remove raw Revit level extent lines.
- Automatically parse and display markdown updates in the changelog dialog.
- Prevent unnecessary Google sign-in dialog for public Google Drive models.

### Improved
- Improve Revit 3D loader (sheets WIP) and add support for extended Revit categories, spatial zones, and view-aligned 3D viewport framing.
- Restore cloud provider button typography on the landing screen to standard size.
- Decrease button text typography sizes by 20% across toolbars, header controls, and action pills.

### Changed
- Update Revit parser engine.

## [1.7.0] - 2026-11-22

### Added
- Add in-app model access requests with notification bell, owner review panel, and automated Resend emails.
- Add access request modal for linked models when collaborators lack cloud storage permissions.
- Add automatic remote file modification detection for Google Drive and Egnyte with selective cache refresh.
- Add cross-device cloud token persistence in Supabase with automatic session synchronization for Egnyte.
- Add model health audit tool to detect mesh defects and unassigned materials.
- Add quantity takeoff tool to calculate room floor areas and volumes.
- Add reliable tool execution across all AI assistant integrations.
- Add AI assistant tools for IFC export, section DXF export, view styles, datums, and camera views.
- Add AI assistant tools for minimum clearance checks, BCF export, section planes, and building storeys.
- Add clearance and minimum distance measurement tool in the measurement toolbar.
- Add fast background clash detection to keep 3D viewport navigation smooth.
- Add Color by Material or Category toggle in Hierarchy panel to switch between authentic materials and BIM colors.
- Add cloud provider detection for Egnyte, Google Drive, Zoho WorkDrive, SharePoint, OneDrive, and Dropbox.
- Add official CAD format logos and filters for DWG, DXF, Blender, and IngeTrazo in Saved Projects.
- Add dedicated Egnyte badge styling in Saved Projects dashboard.

### Fixed
- Fix 2D CAD ViewCube navigation display to show the flat orthogonal TOP view face without 3D isometric tilt.
- Fix 2D DWG viewport rendering by calibrating orthographic camera clipping planes, bypassing 3D post-production passes, and centering 2D drawings.
- Prevent non-owners from unlinking inaccessible linked models during project load.
- Add DWG pipeline stage diagnostics, 2D camera fixes, and block reference explosion (DWG display pending).
- Fix model link persistence to prevent transient errors from disabling cloud saving.
- Fix toast alerts to notify users when linked models are saved locally only.
- Fix DWG files showing a blank canvas when cloud authentication token expires.
- Fix DWG files with hidden layers to show geometry when all layers are marked as hidden.
- Fix duplicate project detection modal showing Google Drive for Egnyte and other cloud providers.
- Replace generic "EXTERNAL LINK" and "AUTOCAD DWG" labels with "EGNYTE" and "DWG".
- Fix DWG and DXF viewport display with 2D navigation controls, high-contrast lines, and block scaling.
- Fix CAD text visibility in Colors Only display mode.
- Remove AutoCAD formatting codes and resolve stacked fractions in CAD text labels.
- Fix crash when opening DWG files.
- Update model cache to refresh old CAD models automatically.

### Changed
- Allow authenticated collaborators to link models and update project records.
- Render DWG lines, arcs, circles, and text directly in the 3D viewport.

## [1.6.0] - 2026-11-21

### Added
- Add parent layer names, heavy line weights, and solid hatches to DXF export.
- Add IFC4 model export and unified download toolbar menu.
- Add storey list compression, header invert button, and ViewCube view synchronization.
- Unify issue discussion, add issue mentions, and simplify model hierarchy panel.
- Add markup description popup and synchronize floor level visibility icons.
- Integrate Revit and IFC building storeys with isolate mode and visibility controls.
- Recognize authentic Revit categories in Hierarchy panel and collapsible properties panel.
- Add install app header button and section cut-edge measurement snapping.
- Synchronize perspective and parallel projection terminology across viewer controls.
- Optimize model loading performance and ViewCube camera framing.

### Fixed
- Fix camera orientation lock in top plan view.
- Route owner email notifications reliably and respect user privacy preferences.
- Improve button contrast, add compressed screenshot storage, and preserve cloud link metadata.
- Increase mobile modal padding and screen gutters for touch displays.
- Enhance mobile responsiveness, full-width toolbars, and 3D ViewCube layout.
- Resolve multi-viewport pointer picking and position headers near dividing line.

### Changed
- Update format documentation for spatial levels and model caching.

## [1.5.0] - 2026-09-07

### Added
- **Display Modes Menu**: Easily switch between display styles and toggles using a popup menu on the bottom toolbar.
- **Lines Toggle**: Turn geometry outlines on or off at any time across all display modes (defaults to clean surfaces without lines).
- **Shadows Toggle**: Turn ambient contact shadows on or off independently.
- **Colors Only Style**: View models with pure materials and colors without image textures.
- **Transparent X-Ray Style**: See inside your buildings with semi-transparent surfaces and wireframe outlines.
- **Auto Layer Colors**: Assign distinct colors to layers automatically when an imported model has only one color.
- **Smooth Ortho View**: Seamlessly switch between perspective and orthographic camera views with full lighting.

### Improved
- **SketchUp Layers**: Full layer visibility controls, isolation, and search now work for SketchUp models.
- **Smoother Navigation**: Fixed camera freezing when orbiting around models in orthographic view.

---

## [1.4.0] - 2026-08-20

### Added
- **Pen & Stylus Markup**: Sketch notes, arrows, boxes, and text directly over your 3D models with pen pressure.
- **PDF Project Reports**: Download clean summary reports complete with screenshots of every marked issue.
- **Cloud Storage Guides**: Step-by-step help for opening files from Zoho Workdrive and Google Drive.
- **Interactive Tour**: Quick tour to help new team members navigate 3D models.

---

## [1.3.0] - 2026-07-15

### Added
- **AI Assistant Bridge**: Connect your favorite AI assistant to ask questions and inspect models in real time.
- **All Major 3D Formats**: Open Rhino, SketchUp, and IFC BIM files directly in your web browser.
- **Magnetic Snap Measuring**: Measure distances with points that snap to geometry corners and edges.
- **Section Cut Tool**: Slice open 3D models to look inside rooms and floor plans.
