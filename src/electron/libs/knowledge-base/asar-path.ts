import path from "node:path";
import { app } from "electron";

/** 直接移植上游 ASAR 路径解析，用于定位解包后的原生 sqlite 扩展。 */
export function toAsarUnpackedPath(filePath: string): string {
  // Node 侧单测没有 Electron app 实例；此时路径本来就不是 ASAR 路径。
  if (!app?.isPackaged) return filePath;

  const appPath = app.getAppPath();
  if (!appPath.endsWith(".asar")) return filePath;

  const unpackedAppPath = appPath.replace(/\.asar$/, ".asar.unpacked");
  if (filePath === appPath) return unpackedAppPath;

  const appPathPrefix = `${appPath}${path.sep}`;
  if (!filePath.startsWith(appPathPrefix)) return filePath;

  return path.join(unpackedAppPath, path.relative(appPath, filePath));
}
