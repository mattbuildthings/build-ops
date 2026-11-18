import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * `diary-assets` is a private bucket, so what the database holds is a storage
 * path and a signed URL is minted at render time. getPublicUrl() does not
 * fail on a private bucket -- it returns a well-formed URL that 403s on load
 * -- so the whole point of this module is that it never produces a link that
 * only looks right. These tests cover the three reference shapes that exist
 * in the data and the contract render sites depend on.
 */

const createSignedUrls = vi.fn();

vi.mock('./supabase', () => ({
  supabase: { storage: { from: () => ({ createSignedUrls }) } }
}));

const { isInlineMedia, resolveDiaryMedia, signDiaryMedia, storagePathFor } = await import('./diaryMedia');

const signOk = (paths: string[]) => ({
  data: paths.map((path) => ({
    path,
    signedUrl: `https://abc.supabase.co/storage/v1/object/sign/diary-assets/${path}?token=T`
  })),
  error: null
});

beforeEach(() => {
  createSignedUrls.mockReset();
  createSignedUrls.mockImplementation(async (paths: string[]) => signOk(paths));
});

const PUBLIC = 'https://abc.supabase.co/storage/v1/object/public/diary-assets/photos/a.jpg';
const SIGNED = 'https://abc.supabase.co/storage/v1/object/sign/diary-assets/photos/a.jpg?token=eyJ';

describe('storagePathFor', () => {
  it('passes a bare path through — what is written now', () => {
    expect(storagePathFor('photos/1699_a.jpg')).toBe('photos/1699_a.jpg');
  });

  it('recovers the path from a legacy public URL, so old rows start working again', () => {
    expect(storagePathFor(PUBLIC)).toBe('photos/a.jpg');
  });

  it('strips the token from an expired signed URL', () => {
    expect(storagePathFor(SIGNED)).toBe('photos/a.jpg');
  });

  it('decodes a percent-encoded path', () => {
    expect(
      storagePathFor(
        'https://abc.supabase.co/storage/v1/object/public/diary-assets/photos/h%C3%B3a%20%C4%91%C6%A1n.jpg'
      )
    ).toBe('photos/hóa đơn.jpg');
  });

  it('returns null for a data URL, which has no file to sign or delete', () => {
    expect(storagePathFor('data:image/jpeg;base64,AAAA')).toBeNull();
  });

  it('returns null for a URL that is not ours', () => {
    expect(storagePathFor('https://example.com/x.jpg')).toBeNull();
  });

  it('returns null for nothing at all', () => {
    expect([storagePathFor(null), storagePathFor(undefined), storagePathFor('')]).toEqual([
      null,
      null,
      null
    ]);
  });

  it('trims a leading slash', () => {
    expect(storagePathFor('/photos/a.jpg')).toBe('photos/a.jpg');
  });

  it('preserves nested folders', () => {
    expect(storagePathFor('voice-memos/2026/11/a.m4a')).toBe('voice-memos/2026/11/a.m4a');
  });
});

describe('isInlineMedia', () => {
  it.each([
    ['data:image/jpeg;base64,AA', true],
    ['photos/a.jpg', false],
    [PUBLIC, false],
    [null, false]
  ])('%s -> %s', (ref, expected) => {
    expect(isInlineMedia(ref as string | null)).toBe(expected);
  });
});

describe('signDiaryMedia', () => {
  it('keys the map by the reference AS STORED, not by the path', async () => {
    // Render sites hold whatever the database gave them and look it up
    // directly, so a legacy URL has to come back under that same URL.
    const m = await signDiaryMedia([PUBLIC]);
    expect(m[PUBLIC]).toContain('/diary-assets/photos/a.jpg?token=');
  });

  it('signs a bare path', async () => {
    const m = await signDiaryMedia(['photos/b.jpg']);
    expect(m['photos/b.jpg']).toContain('photos/b.jpg?token=');
  });

  it('maps inline data to itself without a round trip', async () => {
    const data = 'data:image/jpeg;base64,BB';
    const m = await signDiaryMedia([data]);
    expect(m[data]).toBe(data);
    expect(createSignedUrls).not.toHaveBeenCalled();
  });

  it('OMITS a reference it cannot sign, rather than returning something broken', async () => {
    // Render sites treat a missing key as "no media" and show nothing. A
    // broken URL would instead render as a broken image on a foreman's phone.
    const m = await signDiaryMedia(['https://example.com/off.jpg', null, undefined, '']);
    expect(m).toEqual({});
  });

  it('deduplicates: one request for a reference repeated', async () => {
    const m = await signDiaryMedia(['photos/a.jpg', 'photos/a.jpg']);
    expect(Object.keys(m)).toHaveLength(1);
    expect(createSignedUrls).toHaveBeenCalledTimes(1);
    expect(createSignedUrls.mock.calls[0][0]).toEqual(['photos/a.jpg']);
  });

  it('returns both keys when two different references share one path', async () => {
    const m = await signDiaryMedia(['photos/a.jpg', PUBLIC]);
    expect(Object.keys(m).sort()).toEqual(['photos/a.jpg', PUBLIC].sort());
    // Still a single path on the wire.
    expect(createSignedUrls.mock.calls[0][0]).toEqual(['photos/a.jpg']);
  });

  it('batches a whole screen into one request', async () => {
    await signDiaryMedia(['photos/a.jpg', 'photos/b.jpg', 'voice-memos/c.m4a']);
    expect(createSignedUrls).toHaveBeenCalledTimes(1);
    expect(createSignedUrls.mock.calls[0][0]).toHaveLength(3);
  });

  it('asks for an hour-long signature', async () => {
    await signDiaryMedia(['photos/a.jpg']);
    expect(createSignedUrls.mock.calls[0][1]).toBe(3600);
  });

  it('makes no request for an empty or wholly unsignable list', async () => {
    expect(await signDiaryMedia([])).toEqual({});
    expect(await signDiaryMedia([null, 'https://e.com/a'])).toEqual({});
    expect(createSignedUrls).not.toHaveBeenCalled();
  });

  it('returns an empty map, not a rejection, when storage errors — and says so', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    createSignedUrls.mockResolvedValue({ data: null, error: { message: 'nope' } });

    await expect(signDiaryMedia(['photos/a.jpg'])).resolves.toEqual({});
    // A silent failure here looks identical to "this entry has no photo".
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('keeps the inline passthrough even if signing the rest fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    createSignedUrls.mockResolvedValue({ data: null, error: { message: 'nope' } });

    const data = 'data:image/jpeg;base64,CC';
    expect(await signDiaryMedia([data, 'photos/a.jpg'])).toEqual({ [data]: data });
    warn.mockRestore();
  });

  it('skips a row the server returned without a signed URL', async () => {
    createSignedUrls.mockResolvedValue({
      data: [{ path: 'photos/a.jpg', signedUrl: null, error: 'not found' }],
      error: null
    });
    expect(await signDiaryMedia(['photos/a.jpg'])).toEqual({});
  });
});

describe('resolveDiaryMedia', () => {
  it('signs one reference', async () => {
    expect(await resolveDiaryMedia('photos/a.jpg')).toContain('photos/a.jpg?token=');
  });

  it('returns null rather than a broken URL when it cannot sign', async () => {
    expect(await resolveDiaryMedia('https://example.com/x.jpg')).toBeNull();
    expect(await resolveDiaryMedia(null)).toBeNull();
  });
});
