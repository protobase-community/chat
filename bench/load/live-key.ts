import { hkdfSync } from 'node:crypto'

// Prints the key the app seals its live tokens with, which the changes service opens them and seals cursors with:
// HKDF-SHA-256 of the relay's ticket key, without salt, with the info Protobase and the relay use, in base64url
// without padding, as protobase-changes reads a key file.

const ticketKey = process.env.PROTOBASE_REALTIME_RELAY_TICKET_KEY
if (!ticketKey) throw new Error('PROTOBASE_REALTIME_RELAY_TICKET_KEY is not set')
process.stdout.write(`${Buffer.from(hkdfSync('sha256', ticketKey, new Uint8Array(), 'protobase live token', 32)).toString('base64url')}\n`)
