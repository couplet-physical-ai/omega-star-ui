/** The window API answers JSON text (made for WKWebView's evaluateJavaScript): parse it when it is. */
export const fromJson = (v: unknown) => {
  if (typeof v !== "string") return v;
  try {
    return JSON.parse(v);
  } catch {
    return v;
  }
};
