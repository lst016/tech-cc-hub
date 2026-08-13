import type { WebContentsView } from "electron";

export const BROWSER_WORKBENCH_PARTITION = "persist:tech-cc-hub-browser";

export type BrowserWorkbenchWebPreferences = {
  contextIsolation: true;
  nodeIntegration: false;
  sandbox: true;
  partition: string;
  preload?: string;
};

export function buildBrowserWorkbenchWebPreferences(preload?: string): BrowserWorkbenchWebPreferences {
  return {
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
    partition: BROWSER_WORKBENCH_PARTITION,
    ...(preload ? { preload } : {}),
  };
}

export type BrowserWorkbenchViewContainer = {
  addChildView: (view: WebContentsView) => void;
  removeChildView: (view: WebContentsView) => void;
};

export class BrowserWorkbenchViewHost {
  private activeView: WebContentsView | null = null;

  constructor(
    private readonly resolveContainer: () => BrowserWorkbenchViewContainer | null,
  ) {}

  attach(view: WebContentsView): void {
    if (this.activeView === view) return;

    const container = this.resolveContainer();
    if (!container) return;

    if (this.activeView) {
      container.removeChildView(this.activeView);
    }
    container.addChildView(view);
    this.activeView = view;
  }

  detach(view: WebContentsView): void {
    const container = this.resolveContainer();
    if (container) {
      container.removeChildView(view);
    }
    if (this.activeView === view) {
      this.activeView = null;
    }
  }

  clear(): void {
    if (!this.activeView) return;
    this.detach(this.activeView);
  }

  getActiveView(): WebContentsView | null {
    return this.activeView;
  }
}
