/** Apple device UDID: 40 hex chars, or 8-16 hex with a hyphen (A12+). */
export function normalizeUdid(raw) {
  return String(raw || '').trim().toUpperCase();
}

export function isValidUdid(raw) {
  const udid = normalizeUdid(raw);
  return /^[0-9A-F]{40}$/.test(udid) || /^[0-9A-F]{8}-[0-9A-F]{16}$/.test(udid);
}

export function assertUdid(raw) {
  const udid = normalizeUdid(raw);
  if (!isValidUdid(udid)) {
    throw new Error(`Invalid iOS UDID '${raw}'. Expected 40 hex characters or the 8-16 form used by modern iPhones.`);
  }
  return udid;
}
