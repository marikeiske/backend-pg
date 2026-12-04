import { Injectable } from '@nestjs/common';
import * as Tesseract from 'tesseract.js';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { mkdtemp, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join, resolve } from 'path';

const execFilePromise = promisify(execFile);

@Injectable()
export class OcrService {
  async extractText(filePath: string, progressCallback?: (progress: number) => void): Promise<string> {
    let temp: string | undefined;
    try {
      if (filePath.endsWith('.pdf')) {
        temp = await mkdtemp(join(tmpdir(), 'ocr-'));
        const output = join(temp, 'page.png');
        // Process only the first page; bounded conversion resources.
        await execFilePromise('magick', [
          '-limit', 'memory', '128MiB', '-limit', 'map', '256MiB',
          '-limit', 'disk', '512MiB', '-limit', 'thread', '2',
          '-density', '150', resolve(filePath) + '[0]', '-resize', '2400x2400>', output
        ], { timeout: 30000, maxBuffer: 1024 * 1024 });
        filePath = output;
      }
      const { data } = await Tesseract.recognize(filePath, 'eng', {
        logger: info => {
          if (info.status === 'recognizing text' && progressCallback) progressCallback(info.progress);
        },
      });
      return data.text;
    } catch {
      throw new Error('Erro ao extrair texto do documento');
    } finally {
      if (temp) await rm(temp, { recursive: true, force: true });
    }
  }
}
