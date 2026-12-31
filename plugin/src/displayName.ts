// Treat separators as whitespace in the UI. Keep the actual names in scans,
// history fingerprints and AI inputs so those contracts are unchanged.
export function displayName(text:string) {
  return text.replace(/[ \t\u00a0\u202f]*[·•∙⋅]+[ \t\u00a0\u202f]*/g,' ').trim();
}
