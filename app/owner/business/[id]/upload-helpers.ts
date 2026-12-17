import type { Id } from '@/convex/_generated/dataModel';

import { uploadErrorMessage } from './menu-panel-helpers.ts';
import { readStorageId } from './photos-panel-helpers.ts';

// Shared client transport for the authenticated `/photos/upload` HTTP action,
// used by both the Photos & Media panel and the menu item editor. Deliberately
// free of `'use client'` and React imports so `node --test` can load it
// directly (same pattern as `photos-panel-helpers.ts`).

export type UploadPhotoFileArgs = {
  businessId: Id<'businesses'>;
  file: File;
  token: string | null;
};

/**
 * POSTs the raw file to the Convex site URL's `/photos/upload` route with the
 * Clerk bearer token and returns the registered storage id. Fails with the
 * config or session error before any byte leaves the browser.
 */
export async function uploadPhotoFile({
  businessId,
  file,
  token,
}: UploadPhotoFileArgs): Promise<Id<'_storage'>> {
  const siteUrl = process.env.NEXT_PUBLIC_CONVEX_SITE_URL;
  if (siteUrl === undefined || siteUrl.length === 0) {
    throw new Error('photo uploads are not configured for this environment.');
  }
  if (token === null) {
    throw new Error('your session expired. Reload the page and try again.');
  }

  const response = await fetch(
    `${siteUrl}/photos/upload?businessId=${encodeURIComponent(businessId)}`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': file.type },
      body: file,
    }
  );

  if (!response.ok) {
    throw new Error(await uploadErrorMessage(response));
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new Error('the upload returned an unreadable response. Try again.');
  }

  const storageId = readStorageId(payload);
  if (storageId === null) {
    throw new Error('the upload did not return a photo id. Try again.');
  }
  return storageId;
}
