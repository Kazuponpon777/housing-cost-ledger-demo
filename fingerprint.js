import { sha256 } from './vendor/sha2.js';
import { bytesToHex } from './vendor/utils.js';

export const fingerprint = value => bytesToHex(sha256(new TextEncoder().encode(value)));
