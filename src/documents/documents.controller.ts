import { requireEnv } from '../config/environment';
import {
  Controller,
  Post,
  Get,
  UploadedFile,
  UseInterceptors,
  BadRequestException,
  Req,
  UnauthorizedException,
  Query,
  Param,
  Res,
  Sse,
  MessageEvent,
  UseGuards,
} from '@nestjs/common';
import { Request } from 'express';
import { randomUUID } from 'crypto';
import { mkdir, writeFile } from 'fs/promises';
import { join } from 'path';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { DocumentsService } from './documents.service';
import { OcrService } from '../ocr/ocr.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import OpenAI from 'openai';
import { Subject, Observable } from 'rxjs';

@Controller('documents')
export class DocumentsController {
  private progressSubject = new Subject<MessageEvent>();
  private openai: OpenAI;

  constructor(
    private readonly documentsService: DocumentsService,
    private readonly ocrService: OcrService,
  ) {
    // Configuração do cliente OpenAI
    this.openai = new OpenAI({
      apiKey: requireEnv('OPENAI_API_KEY'),
    });
  }

  @UseGuards(JwtAuthGuard)
  @Post('upload')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: 10 * 1024 * 1024, files: 1, fields: 8, parts: 9 },
    }),
  )
  async uploadDocument(
    @UploadedFile() file: Express.Multer.File,
    @Req() req: Request & { user: { userId: number } },
  ) {
    if (!file) {
      throw new BadRequestException('No file uploaded');
    }

    const userIdNumber = req.user?.userId;
    if (!Number.isSafeInteger(userIdNumber) || userIdNumber <= 0) throw new UnauthorizedException();

    const user = await this.documentsService.findUserById(userIdNumber);
    if (!user) {
      throw new BadRequestException(
        `User with ID ${userIdNumber} does not exist.`,
      );
    }

    const b = file.buffer;
    const formats = [
      { mime: 'application/pdf', ext: '.pdf', magic: Buffer.from('%PDF-') },
      { mime: 'image/png', ext: '.png', magic: Buffer.from([137,80,78,71,13,10,26,10]) },
      { mime: 'image/jpeg', ext: '.jpg', magic: Buffer.from([255,216,255]) },
    ];
    const format = formats.find(f => f.mime === file.mimetype && b.subarray(0, f.magic.length).equals(f.magic));
    if (!format) throw new BadRequestException('Unsupported file format');
    await mkdir('./uploads', { recursive: true, mode: 0o700 });
    file.filename = randomUUID() + format.ext;
    file.path = join('./uploads', file.filename);
    await writeFile(file.path, b, { flag: 'wx', mode: 0o600 });

    const document = await this.documentsService.saveDocumentMetadata({
      filename: file.filename,
      filepath: file.path,
      userId: userIdNumber,
      extractedText: '',
    });

    this.progressSubject.next({ data: 'Starting OCR process...' });

    const extractedText = await this.ocrService.extractText(file.path, (progress) => {
      this.progressSubject.next({
        data: `OCR Progress: ${Math.round(progress * 100)}%`,
      });
    });

    this.progressSubject.next({ data: 'OCR completed' });

    await this.documentsService.updateDocumentText(document.id, extractedText);

    // Chamar o LLM para processar o texto extraído
    const gptResponse = await this.openai.completions.create({
      model: 'gpt-4',
      prompt: `Analyze the following extracted text and provide insights: "${extractedText}"`,
      max_tokens: 200,
    });

    const insights = gptResponse.choices[0]?.text?.trim() || '';

    return { ...document, extractedText, insights };
  }
}
