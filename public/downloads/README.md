# PrevueSync — Packaged Plugins & Extensions

This directory contains pre-packaged, ready-to-install distributions of the **Prevue AEC 3D Review** extensions for desktop CAD applications and web browsers.

---

## Available Packages

| Package File | Size | SHA-256 (Prefix) |
| :--- | :--- | :--- |
| `PrevueSync.rhp` | 246.5 KB | `9d53e9e29ed7e1d6...` |
| `PrevueSync.yak` | 200.4 KB | `4da7f55fb097c6da...` |
| `PrevueSync_Chrome.zip` | 15.5 KB | `28665bf4c5561191...` |
| `PrevueSync_Revit.zip` | 21.9 KB | `bc0d2f2abf82c322...` |
| `PrevueSync_Rhino.rhi` | 200.1 KB | `ecb1499501fa0974...` |
| `PrevueSync_Rhino_PythonPlugins.zip` | 16.6 KB | `b372b3edb97d9ab0...` |
| `PrevueSync_SketchUp.rbz` | 21.0 KB | `08093b6759ae010b...` |
| `install_rhino.bat` | 1.6 KB | `a3c5057085cb5401...` |
| `prevuesync-1.0.0-rh7_0-any.yak` | 200.4 KB | `4da7f55fb097c6da...` |

---

## Installation Guides

### 1. McNeel Rhino (`.rhp` / `.rhi` / `.zip`)
- **Method 1 (Rhino Installer - Recommended)**:
  - Double-click `PrevueSync_Rhino.rhi`.
  - Follow the McNeel Rhino Package Installer wizard.
- **Method 2 (Compiled Plugin `.rhp`)**:
  - Open Rhino 7 or Rhino 8.
  - Drag and drop `PrevueSync.rhp` into any active Rhino viewport, or go to **Tools > Options > Plug-ins > Install...** and select `PrevueSync.rhp`.
  - Type `prevueLogin` to log in, and `prevueSync` to load review comments.
- **Method 3 (1-Click Batch Installer)**:
  - Double-click `install_rhino.bat`. It copies the plugin to your active Rhino `%APPDATA%` directory.

### 2. Trimble SketchUp (`.rbz`)
- Open SketchUp (2021, 2022, 2023, 2024, or newer).
- In the top menu, navigate to:
  ```text
  Extensions > Extension Manager
  ```
- Click **Install Extension** at the bottom left.
- Select `PrevueSync_SketchUp.rbz`.
- The **PrevueSync** toolbar and menu items will appear immediately.

### 3. Autodesk Revit (`.zip`)
- Extract `PrevueSync_Revit.zip`.
- Double-click `install_revit.bat` inside the extracted folder.
- Or copy `PrevueSync.extension` directly into:
  ```text
  %APPDATA%\pyRevit\Extensions\PrevueSync.extension
  ```
- In Revit, click **pyRevit > Reload** (or restart Revit) to see the **PrevueSync** ribbon tab.

### 4. Google Chrome Extension (`.zip`)
- Extract `PrevueSync_Chrome.zip` to a local folder.
- In Google Chrome, navigate to `chrome://extensions`.
- Enable **Developer mode** (toggle at top right).
- Click **Load unpacked** and choose the extracted folder.

---

© 2026 **SPACIO TECHTONICS**. All Rights Reserved.
