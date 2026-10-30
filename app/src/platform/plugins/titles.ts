// owned by T-09
// Tabs whose plugin page set its own title (the SDK's setTitle): the shell shows that one; every other
// `cfg:`/`plugin:` tab reads as its layout page is called now (shell/tabTitle.ts).
const titled = new Set<string>();

export const markTitledByPage = (tabId: string) => void titled.add(tabId);
export const titledByPage = (tabId: string | undefined): boolean => !!tabId && titled.has(tabId);
