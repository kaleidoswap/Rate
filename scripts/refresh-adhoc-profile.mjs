#!/usr/bin/env node
/**
 * Create or refresh the KaleidoSwap ad hoc provisioning profile so it includes
 * every ENABLED iOS device, then write the .mobileprovision to PROFILE_OUT.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ascListAll, ascRequest } from './asc-client.mjs';

export const PROFILE_NAME = 'KaleidoSwap AdHoc';
export const BUNDLE_ID = 'com.kaleidoswap.wallet';

export function pickDistributionCertificates(certificates) {
  return certificates.filter((cert) => {
    const type = cert.attributes?.certificateType;
    return type === 'IOS_DISTRIBUTION' || type === 'DISTRIBUTION';
  });
}

export function enabledIosDevices(devices) {
  return devices.filter((device) => device.attributes?.status === 'ENABLED' && device.attributes?.platform === 'IOS');
}

export async function refreshAdhocProfile({
  list = ascListAll,
  request = ascRequest,
  profileOut = process.env.PROFILE_OUT,
} = {}) {
  if (!profileOut) throw new Error('Set PROFILE_OUT to the .mobileprovision destination');

  const bundleIds = await list(`/v1/bundleIds?filter[identifier]=${BUNDLE_ID}&limit=200`);
  const bundle = bundleIds.find((item) => item.attributes?.identifier === BUNDLE_ID);
  if (!bundle) throw new Error(`No App Store Connect bundle ID for ${BUNDLE_ID}`);

  const certificates = pickDistributionCertificates(await list('/v1/certificates?limit=200'));
  if (certificates.length === 0) {
    throw new Error('No iOS Distribution certificate on the team. Import IOS_SIGNING_P12 or create one in Apple Developer.');
  }

  const devices = enabledIosDevices(await list('/v1/devices?limit=200&filter[platform]=IOS'));
  if (devices.length === 0) {
    throw new Error('No enabled iOS devices are registered. Run the Register iOS device workflow first.');
  }

  const profiles = await list('/v1/profiles?limit=200&include=bundleId,devices,certificates');
  const stale = profiles.filter((profile) =>
    profile.attributes?.profileType === 'IOS_APP_ADHOC' && profile.attributes?.name === PROFILE_NAME,
  );
  for (const profile of stale) {
    await request('DELETE', `/v1/profiles/${profile.id}`);
  }

  const created = await request('POST', '/v1/profiles', {
    body: {
      data: {
        type: 'profiles',
        attributes: { name: PROFILE_NAME, profileType: 'IOS_APP_ADHOC' },
        relationships: {
          bundleId: { data: { type: 'bundleIds', id: bundle.id } },
          certificates: { data: certificates.map((cert) => ({ type: 'certificates', id: cert.id })) },
          devices: { data: devices.map((device) => ({ type: 'devices', id: device.id })) },
        },
      },
    },
  });

  const content = created.data?.attributes?.profileContent;
  const uuid = created.data?.attributes?.uuid;
  if (!content || !uuid) throw new Error('ASC created a profile without profileContent/uuid');

  mkdirSync(dirname(profileOut), { recursive: true });
  writeFileSync(profileOut, Buffer.from(content, 'base64'));

  const installDir = `${process.env.HOME}/Library/MobileDevice/Provisioning Profiles`;
  mkdirSync(installDir, { recursive: true });
  writeFileSync(`${installDir}/${uuid}.mobileprovision`, Buffer.from(content, 'base64'));
  const xcodeDir = `${process.env.HOME}/Library/Developer/Xcode/UserData/Provisioning Profiles`;
  mkdirSync(xcodeDir, { recursive: true });
  writeFileSync(`${xcodeDir}/${uuid}.mobileprovision`, Buffer.from(content, 'base64'));

  return { uuid, name: PROFILE_NAME, devices: devices.length, path: profileOut };
}

const isDirect = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isDirect) {
  try {
    const result = await refreshAdhocProfile();
    console.log(`Ad hoc profile ${result.name} (${result.uuid}) includes ${result.devices} device(s)`);
    if (process.env.GITHUB_OUTPUT) {
      writeFileSync(process.env.GITHUB_OUTPUT, `profile_name=${result.name}\nprofile_uuid=${result.uuid}\n`, { flag: 'a' });
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}
