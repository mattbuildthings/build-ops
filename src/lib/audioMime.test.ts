import { describe, expect, it } from 'vitest';
import { audioFilenameForMime, normalizeAudioMime, resolveAudioMime, sniffAudioMime } from './audioMime';

describe('audioMime', () => {
  it('normalizes codec parameters and browser MIME quirks', () => {
    expect(normalizeAudioMime('audio/webm;codecs=opus')).toBe('audio/webm');
    expect(normalizeAudioMime('video/mp4')).toBe('audio/mp4');
    expect(normalizeAudioMime('audio/x-m4a')).toBe('audio/mp4');
    expect(normalizeAudioMime('audio/mpeg')).toBe('audio/mp3');
    expect(normalizeAudioMime('application/octet-stream')).toBe('');
  });

  it('picks matching storage filenames for each MIME type', () => {
    expect(audioFilenameForMime('audio/webm;codecs=opus')).toBe('voice.webm');
    expect(audioFilenameForMime('audio/mp4')).toBe('voice.mp4');
    expect(audioFilenameForMime('audio/ogg;codecs=opus')).toBe('voice.ogg');
    expect(audioFilenameForMime('audio/aac')).toBe('voice.aac');
    expect(audioFilenameForMime('')).toBe('voice.mp4');
  });

  it('sniffs container magic bytes accurately', () => {
    expect(sniffAudioMime(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x00]))).toBe('audio/webm');
    expect(sniffAudioMime(new Uint8Array([0x4f, 0x67, 0x67, 0x53, 0x00]))).toBe('audio/ogg');
    expect(sniffAudioMime(new Uint8Array([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70]))).toBe('audio/mp4');
    expect(sniffAudioMime(new Uint8Array([0xff, 0xf1, 0x50, 0x80]))).toBe('audio/aac');
    expect(sniffAudioMime(new Uint8Array([0x49, 0x44, 0x33, 0x04]))).toBe('audio/mp3');
    expect(
      sniffAudioMime(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x57, 0x41, 0x56, 0x45]))
    ).toBe('audio/wav');
  });

  it('prefers sniffed bytes over mislabelled headers', () => {
    const webmBytes = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x9f]);
    expect(resolveAudioMime(webmBytes, 'audio/mp4', 'application/octet-stream')).toBe('audio/webm');

    const unknownBytes = new Uint8Array([0x00, 0x01, 0x02, 0x03]);
    expect(resolveAudioMime(unknownBytes, 'application/octet-stream', 'audio/ogg;codecs=opus')).toBe('audio/ogg');
    expect(resolveAudioMime(unknownBytes, null, undefined)).toBe('audio/mp4');
  });
});
