import { Menu, type MenuItemConstructorOptions } from "electron";

export interface AppMenuHandlers {
  isDev: boolean;
  onNavigateRoute: (routePath: string) => void;
  onReload: () => void;
  onOpenLogsFolder: () => void;
  onRestartBackend: () => void;
  onShowAbout: () => void;
  onQuit: () => void;
}

export function buildApplicationMenu(handlers: AppMenuHandlers): Menu {
  const template: MenuItemConstructorOptions[] = [
    {
      label: "File",
      submenu: [
        {
          label: "Dashboard Overview",
          accelerator: "CmdOrCtrl+1",
          click: () => handlers.onNavigateRoute("/"),
        },
        {
          label: "Case Management",
          accelerator: "CmdOrCtrl+2",
          click: () => handlers.onNavigateRoute("/cases"),
        },
        {
          label: "Evidence Integrity",
          accelerator: "CmdOrCtrl+3",
          click: () => handlers.onNavigateRoute("/evidence"),
        },
        {
          label: "AI Assistant",
          accelerator: "CmdOrCtrl+4",
          click: () => handlers.onNavigateRoute("/assistant"),
        },
        { type: "separator" },
        {
          label: "Exit CyberTrace",
          accelerator: process.platform === "darwin" ? "Cmd+Q" : "Alt+F4",
          click: () => handlers.onQuit(),
        },
      ],
    },
    {
      label: "Edit",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" },
      ],
    },
    {
      label: "View",
      submenu: [
        {
          label: "Reload Workspace",
          accelerator: "CmdOrCtrl+R",
          click: () => handlers.onReload(),
        },
        ...(handlers.isDev ? [{ role: "toggleDevTools" as const }] : []),
        { type: "separator" },
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { type: "separator" },
        { role: "togglefullscreen" },
      ],
    },
    {
      label: "Window",
      submenu: [
        { role: "minimize" },
        { role: "close" },
      ],
    },
    {
      label: "Help",
      submenu: [
        {
          label: "Desktop Diagnostics & Settings",
          click: () => handlers.onNavigateRoute("/settings"),
        },
        {
          label: "Restart Local Backend Service",
          click: () => handlers.onRestartBackend(),
        },
        {
          label: "Open Application Logs Folder",
          click: () => handlers.onOpenLogsFolder(),
        },
        { type: "separator" },
        {
          label: "About CyberTrace Desktop",
          click: () => handlers.onShowAbout(),
        },
      ],
    },
  ];

  return Menu.buildFromTemplate(template);
}
