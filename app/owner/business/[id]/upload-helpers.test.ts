#!/usr/bin/env node
/**
 * Pins the shared `/photos/upload` client transport (PR #85 T4/T5): guard
 * errors before any fetch, encoded businessId query, bearer POST shape, and
 * response parsing fallbacks (non-OK, non-JSON, missing storage id).
 *
 * Run: node --test "app/owner/business/[id]/upload-helpers.test.ts"
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Id } from '@/convex/_generated/dataModel';

import { uploadPhotoFile } from './upload-helpers.ts';

const SITE_URL = 'https://example.convex.site';
const BUSINESS_ID = 'business-1' as Id<'businesses'>;
const FILE = { name: 'photo.jpg', type: 'image/jpeg', size: 3 } as unknown as File;

function withSiteUrl<T>(value: string | undefined, run: () => Promise<T>): Promise<T> {
  const previous = process.env.NEXT_PUBLIC_CONVEX_SITE_URL;
  if (value === undefined) {
    delete process.env.NEXT_PUBLIC_CONVEX_SITE_URL;
  } else {
    process.env.NEXT_PUBLIC_CONVEX_SITE_URL = value;
  }
  return run().finally(() => {
    if (previous === undefined) {
      delete process.env.NEXT_PUBLIC_CONVEX_SITE_URL;
    } else {
      process.env.NEXT_PUBLIC_CONVEX_SITE_URL = previous;
    }
  });
}

function withFetch<T>(handler: typeof fetch, run: () => Promise<T>): Promise<T> {
  const previous = globalThis.fetch;
  globalThis.fetch = handler;
  return run().finally(() => {
    globalThis.fetch = previous;
  });
}

function failingFetch(calls: string[]): typeof fetch {
  return (async (input: string | URL | Request) => {
    calls.push(String(input));
    throw new Error('fetch should not have been called');
  }) as typeof fetch;
}

test('uploadPhotoFile throws the config error before any fetch when the site URL is missing', async () => {
  const calls: string[] = [];
  for (const value of [undefined, '']) {
    await withSiteUrl(value, () =>
      withFetch(failingFetch(calls), async () => {
        await assert.rejects(
          uploadPhotoFile({ businessId: BUSINESS_ID, file: FILE, token: 'token-1' }),
          /photo uploads are not configured for this environment\./
        );
      })
    );
  }
  assert.deepEqual(calls, []);
});

test('uploadPhotoFile rejects a null token with the session-expired error before any fetch', async () => {
  const calls: string[] = [];
  await withSiteUrl(SITE_URL, () =>
    withFetch(failingFetch(calls), async () => {
      await assert.rejects(
        uploadPhotoFile({ businessId: BUSINESS_ID, file: FILE, token: null }),
        /your session expired\. Reload the page and try again\./
      );
    })
  );
  assert.deepEqual(calls, []);
});

test('uploadPhotoFile POSTs the raw file with a bearer token and returns the storage id', async () => {
  const requests: Array<{ url: string; init: RequestInit | undefined }> = [];
  const storageId = 'storage-1' as Id<'_storage'>;
  await withSiteUrl(SITE_URL, () =>
    withFetch(
      (async (input: string | URL | Request, init?: RequestInit) => {
        requests.push({ url: String(input), init });
        return new Response(JSON.stringify({ storageId }), { status: 200 });
      }) as typeof fetch,
      async () => {
        const result = await uploadPhotoFile({
          businessId: BUSINESS_ID,
          file: FILE,
          token: 'token-1',
        });
        assert.equal(result, storageId);
      }
    )
  );

  assert.equal(requests.length, 1);
  assert.equal(requests[0]?.url, `${SITE_URL}/photos/upload?businessId=${BUSINESS_ID}`);
  assert.equal(requests[0]?.init?.method, 'POST');
  assert.equal(requests[0]?.init?.body, FILE);
  assert.deepEqual(requests[0]?.init?.headers, {
    Authorization: 'Bearer token-1',
    'Content-Type': 'image/jpeg',
  });
});

test('uploadPhotoFile encodes businessId in the query string (T5 defense in depth)', async () => {
  const requests: string[] = [];
  const oddId = 'biz/with space&x=1' as Id<'businesses'>;
  await withSiteUrl(SITE_URL, () =>
    withFetch(
      (async (input: string | URL | Request) => {
        requests.push(String(input));
        return new Response(JSON.stringify({ storageId: 's1' }), { status: 200 });
      }) as typeof fetch,
      async () => {
        await uploadPhotoFile({ businessId: oddId, file: FILE, token: 'token-1' });
      }
    )
  );

  assert.equal(requests[0], `${SITE_URL}/photos/upload?businessId=${encodeURIComponent(oddId)}`);
});

test('uploadPhotoFile surfaces the server error text on a non-OK response', async () => {
  await withSiteUrl(SITE_URL, () =>
    withFetch(
      (async () =>
        new Response(JSON.stringify({ error: 'not allowed' }), { status: 403 })) as typeof fetch,
      async () => {
        await assert.rejects(
          uploadPhotoFile({ businessId: BUSINESS_ID, file: FILE, token: 'token-1' }),
          /^Error: not allowed$/
        );
      }
    )
  );
});

test('uploadPhotoFile turns a non-JSON OK response into the unreadable-response error', async () => {
  await withSiteUrl(SITE_URL, () =>
    withFetch(
      (async () => new Response('<html>ok</html>', { status: 200 })) as typeof fetch,
      async () => {
        await assert.rejects(
          uploadPhotoFile({ businessId: BUSINESS_ID, file: FILE, token: 'token-1' }),
          /the upload returned an unreadable response\. Try again\./
        );
      }
    )
  );
});

test('uploadPhotoFile rejects a JSON response without a storageId', async () => {
  await withSiteUrl(SITE_URL, () =>
    withFetch(
      (async () => new Response(JSON.stringify({}), { status: 200 })) as typeof fetch,
      async () => {
        await assert.rejects(
          uploadPhotoFile({ businessId: BUSINESS_ID, file: FILE, token: 'token-1' }),
          /the upload did not return a photo id\. Try again\./
        );
      }
    )
  );
});
