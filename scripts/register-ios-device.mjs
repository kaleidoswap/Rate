#!/usr/bin/env node
/**
 * Register an iPhone UDID with the Apple Developer account via App Store Connect.
 *
 *   ASC_KEY_P8=... ASC_KEY_ID=... ASC_ISSUER_ID=... \
 *   node scripts/register-ios-device.mjs --name "Ada iPhone" --udid 00008030-...
 */
import { pathToFileURL } from 'node:url';
import { ascListAll, ascRequest } from './asc-client.mjs';
import { assertUdid } from './ios-udid.mjs';

export function parseArgs(argv) {
  const out = { name: process.env.DEVICE_NAME || '', udid: process.env.DEVICE_UDID || '' };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--name') out.name = argv[++i];
    else if (argv[i] === '--udid') out.udid = argv[++i];
  }
  return out;
}

export async function registerIosDevice({ name, udid, request = ascRequest, list = ascListAll }) {
  if (!name || !String(name).trim()) throw new Error('Device name is required');
  const normalized = assertUdid(udid);
  const existing = await list('/v1/devices?limit=200&filter[platform]=IOS');
  const found = existing.find((device) => String(device.attributes?.udid || '').toUpperCase() === normalized);
  if (found) {
    return { created: false, id: found.id, udid: normalized, name: found.attributes?.name || name };
  }
  try {
    const created = await request('POST', '/v1/devices', {
      body: {
        data: {
          type: 'devices',
          attributes: { name: String(name).trim(), platform: 'IOS', udid: normalized },
        },
      },
    });
    return { created: true, id: created.data.id, udid: normalized, name: String(name).trim() };
  } catch (error) {
    if (error.status === 409) {
      return { created: false, id: null, udid: normalized, name: String(name).trim() };
    }
    throw error;
  }
}

const isDirect = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isDirect) {
  try {
    const result = await registerIosDevice(parseArgs(process.argv.slice(2)));
    console.log(result.created
      ? `Registered ${result.name} (${result.udid})`
      : `Already registered ${result.name} (${result.udid})`);
    console.log('The next Quick build will refresh the ad hoc profile to include this device.');
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}
