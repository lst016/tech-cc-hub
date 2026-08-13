import { contextBridge, ipcRenderer } from "electron";

const BACKEND_DEMO_BOOTSTRAP_CHANNEL = "backend-demo:bootstrap";
const BACKEND_DEMO_REPORT_EVENT_CHANNEL = "backend-demo:report-event";
const BACKEND_DEMO_QUERY_CHANNEL = "backend-demo:query";

contextBridge.exposeInMainWorld("techCcBackendDemo", Object.freeze({
  bootstrap: (input: unknown) => (
    ipcRenderer.invoke(BACKEND_DEMO_BOOTSTRAP_CHANNEL, input)
  ),
  reportEvent: (input: unknown) => (
    ipcRenderer.invoke(BACKEND_DEMO_REPORT_EVENT_CHANNEL, input)
  ),
  query: (input: unknown) => (
    ipcRenderer.invoke(BACKEND_DEMO_QUERY_CHANNEL, input)
  ),
}));
