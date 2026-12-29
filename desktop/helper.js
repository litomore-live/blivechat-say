// Used only in the packaged copy of voices. On Macs without the developer
// tools, invoking xcrun would trigger a system installation prompt.
import {fileURLToPath} from 'node:url';

export const source = fileURLToPath(new URL('../native/voices.swift', import.meta.url));
export async function ensureHelper() {
  return process.env.LIVE_SWIFT_INTERPRETER === '1'
    ? {command: '/usr/bin/xcrun', args: ['swift', '-suppress-warnings', source]}
    : {command: fileURLToPath(new URL('../native/voices', import.meta.url)), args: []};
}
