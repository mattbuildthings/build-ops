import { describe, expect, it } from 'vitest';
import {
  buildExtractionPrompt,
  buildTranscribeAndExtractPrompt,
  checkTriggerWords,
  finalizeExtractedData,
  parseJsonObject
} from './diaryExtraction';

describe('diaryExtraction', () => {
  it('detects Vietnamese trigger words regardless of diacritics', () => {
    expect(checkTriggerWords('Hôm nay đổ bê tông bình thường')).toEqual({
      isFlagged: false,
      matchedReason: null
    });
    expect(checkTriggerWords('Lưu ý thiếu 50 bao xi măng')).toEqual({
      isFlagged: true,
      matchedReason: 'lưu ý'
    });
    expect(checkTriggerWords('Can xu ly gap ong nuoc bi ro')).toEqual({
      isFlagged: true,
      matchedReason: 'gấp'
    });
  });

  it('parses JSON objects even if wrapped in code fences and rejects non-objects', () => {
    expect(parseJsonObject('```json\n{"category":"Xây thô"}\n```')).toEqual({ category: 'Xây thô' });
    expect(() => parseJsonObject('not json')).toThrow();
    expect(() => parseJsonObject('[1,2,3]')).toThrow();
  });

  it('normalizes category, strips transcription from extracted_data, and applies trigger flags', () => {
    const out = finalizeExtractedData(
      {
        transcription: 'Hôm nay cần kiểm tra đường ống nước tầng 2',
        category: 'Cơ điện (MEP)',
        summary_bullet: 'Kiểm tra ống nước tầng 2',
        is_flagged: false
      },
      'Hôm nay cần kiểm tra đường ống nước tầng 2'
    );
    expect(out.extractedData.category).toBe('Điện nước (MEP)');
    expect(out.extractedData.transcription).toBeUndefined();
    expect(out.extractedData.materials).toEqual([]);
    expect(out.extractedData.labor).toEqual([]);
    expect(out.isFlagged).toBe(true);
    expect(out.flagReason).toBe('cần');
  });

  it('includes diary categories in both single-call and text-only prompts and forbids translation', () => {
    expect(buildExtractionPrompt('test')).toContain('Điện nước (MEP)');
    const combined = buildTranscribeAndExtractPrompt();
    expect(combined).toContain('"transcription"');
    expect(combined).toContain('DO NOT TRANSLATE');
    expect(combined).toContain('Điện nước (MEP)');
  });
});
