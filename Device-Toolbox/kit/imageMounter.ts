import { debugLog, debugMessage, describeError } from "../core/debug";
import type { PlistClient } from "./lockdown";
import { isPlistDict } from "./plist";
import type { DeviceSession } from "./session";

const IMAGE_MOUNTER_SERVICE = "com.apple.mobile.mobile_image_mounter.shim.remote";

interface MountedImage {
  imageType: string;
  mountPath: string | null;
  signatureBytes: number | null;
}

export interface ImageStatus {
  // Only a successful, empty CopyDevices list means no images are mounted.
  mountedImages: MountedImage[] | null;
  developerMode: boolean | null;
}

function signatureSize(value: unknown): number | null {
  const bytes = Array.isArray(value) ? value[0] : value;
  return bytes instanceof Uint8Array && bytes.length ? bytes.length : null;
}

async function listImages(client: PlistClient): Promise<MountedImage[] | null> {
  try {
    const reply = await client.request({ Command: "CopyDevices" });
    if (!reply.Error && Array.isArray(reply.EntryList)) {
      const images: MountedImage[] = [];
      for (const entry of reply.EntryList) {
        if (!isPlistDict(entry)) continue;
        const mountPath = typeof entry.MountPath === "string" ? entry.MountPath : null;
        const type = [entry.PersonalizedImageType, entry.DiskImageType, entry.ImageType]
          .find((value): value is string => typeof value === "string" && !!value);
        const imageType = type ?? mountPath;
        if (imageType) images.push({
          imageType,
          mountPath,
          signatureBytes: signatureSize(entry.ImageSignature),
        });
      }
      if (images.length || reply.EntryList.length === 0) return images;
    }
  } catch (error) {
    debugLog("ddi", "CopyDevices", describeError(error));
  }

  // Older mounters can confirm a specific image without returning the device list.
  for (const imageType of ["DeveloperDiskImage", "Personalized", "Developer"]) {
    try {
      const reply = await client.request({ Command: "LookupImage", ImageType: imageType });
      const signatureBytes = signatureSize(reply.ImageSignature);
      if (!reply.Error && (reply.ImagePresent === true || (reply.ImagePresent !== false && signatureBytes))) {
        return [{ imageType, mountPath: null, signatureBytes }];
      }
    } catch (error) {
      debugLog("ddi", `LookupImage ${imageType}`, describeError(error));
    }
  }
  return null;
}

async function queryDeveloperMode(client: PlistClient): Promise<boolean | null> {
  try {
    const { DeveloperModeStatus } = await client.request({ Command: "QueryDeveloperModeStatus" });
    return typeof DeveloperModeStatus === "boolean" ? DeveloperModeStatus : null;
  } catch (error) {
    debugLog("ddi", "QueryDeveloperModeStatus", describeError(error));
    return null;
  }
}

export function readDeveloperMode(session: DeviceSession): Promise<boolean | null> {
  return session.withRawPlistService(IMAGE_MOUNTER_SERVICE, queryDeveloperMode);
}

export function readImageStatus(session: DeviceSession): Promise<ImageStatus> {
  return session.withRawPlistService(IMAGE_MOUNTER_SERVICE, async client => {
    const developerMode = await queryDeveloperMode(client);
    const mountedImages = await listImages(client);
    debugMessage("ddi", "镜像数 {0}，开发者模式 {1}", mountedImages?.length ?? "—", developerMode ?? "—");
    return { mountedImages, developerMode };
  });
}
