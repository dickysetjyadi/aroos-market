/**
 * Input sanitization helpers to strip control/invisible spoofing characters
 * and enforce predictable length caps across user inputs.
 */

const CONTROL_CHARS_SINGLE_LINE = /[\u0000-\u001F\u007F\u200B-\u200D\uFEFF]/g;
const CONTROL_CHARS_MULTI_LINE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B-\u200D\uFEFF]/g;

export function sanitizeSingleLineInput(raw: string, maxLength: number): string {
  return String(raw || '')
    .replace(CONTROL_CHARS_SINGLE_LINE, '')
    .slice(0, maxLength);
}

export function sanitizeMultiLineInput(raw: string, maxLength: number): string {
  return String(raw || '')
    .replace(CONTROL_CHARS_MULTI_LINE, '')
    .slice(0, maxLength);
}
