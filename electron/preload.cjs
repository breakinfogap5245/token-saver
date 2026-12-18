const { contextBridge, webUtils } = require("electron");

contextBridge.exposeInMainWorld("electronAPI", {
  platform: process.platform,
  getPathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return file?.path || "";
    }
  },
});
