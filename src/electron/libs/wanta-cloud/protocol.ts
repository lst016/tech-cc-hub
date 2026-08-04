// Copied from Wanta's electron/protocol.ts. tech-cc-hub already owns the
// single-instance listeners, so this module only performs protocol registration.
import { app } from "electron"

export function registerProtocolClient(scheme: string): void {
  if (app.isPackaged || process.platform === "darwin") {
    app.setAsDefaultProtocolClient(scheme)
    return
  }

  // Wanta passes its compiled main entry here. This app is launched from its
  // package root in dev, so app.getAppPath() is the equivalent adapter. Keep
  // the current user-data directory as a launch argument as well: isolated dev
  // sessions set it through an environment variable that Windows does not
  // preserve when it later opens a custom-protocol URL. Without this argument,
  // the callback starts a second Electron session instead of reaching the
  // already-running app through Electron's single-instance event.
  app.setAsDefaultProtocolClient(scheme, process.execPath, [
    app.getAppPath(),
    `--user-data-dir=${app.getPath("userData")}`,
  ])
}
