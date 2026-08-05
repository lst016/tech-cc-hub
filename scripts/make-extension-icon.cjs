// 用 Electron nativeImage 从 build/icon.png 生成扩展图标（16/48/128）
const { app, nativeImage } = require("electron");
const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..");
const src = path.join(root, "build", "icon.png");
const outDir = path.join(root, "extensions", "login-state-assistant", "icons");

app.whenReady().then(() => {
  fs.mkdirSync(outDir, { recursive: true });
  const img = nativeImage.createFromPath(src);
  for (const size of [16, 48, 128]) {
    const resized = img.resize({ width: size, height: size });
    const out = path.join(outDir, `icon-${size}.png`);
    fs.writeFileSync(out, resized.toPNG());
    console.log("wrote", out, resized.getSize());
  }
  app.quit();
});
