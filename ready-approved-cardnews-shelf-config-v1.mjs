// STATIC publisher trust anchor for the Ready & Set approved cardnews shelf.
//
// This is the ONLY place Ed25519 publisher public keys may come from. The
// shelf never reads keys from the fetched catalog/manifest, localStorage,
// sessionStorage, IndexedDB, window globals or TAKY_FAMILY_RUNTIME.
//
// PRODUCTION MANUAL PROVISIONING (not done in this isolated workspace):
//   1. The publisher (SIEZEALL approved-package signer) exports its Ed25519
//      raw 32-byte public key, base64-encoded, together with its key id (kid).
//   2. A human operator verifies the fingerprint out-of-band, then adds it
//      below, e.g.  'siezeall-ready-2026a': 'BASE64_32_BYTE_RAW_PUBLIC_KEY=',
//   3. The change ships as a reviewed code deploy of this file.
// While this object is empty the shelf shows only locally cached, previously
// verified content and NEVER attempts remote activation.
export const READY_SHELF_PUBLISHER_KEYS = Object.freeze({
  // intentionally empty: no publisher key provisioned yet
});
export const READY_SHELF_CONFIG_STATUS =
  Object.keys(READY_SHELF_PUBLISHER_KEYS).length ? 'PROVISIONED' : 'UNPROVISIONED';
