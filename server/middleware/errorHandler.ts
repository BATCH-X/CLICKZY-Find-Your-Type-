import type { NextFunction, Request, Response } from 'express';
import multer from 'multer';

interface HttpError extends Error {
  statusCode?: number;
  code?: string | number;
}

export function errorHandler(err: HttpError, _req: Request, res: Response, _next: NextFunction): void {
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      res.status(400).json({ error: 'File is too large. Please upload a smaller image or video.' });
      return;
    }
    res.status(400).json({ error: 'Unable to process uploaded file.' });
    return;
  }

  if (err && err.code === 11000) {
    res.status(409).json({ error: 'That record already exists.' });
    return;
  }

  if (err && err.name === 'ValidationError') {
    res.status(400).json({ error: err.message || 'Invalid input provided.' });
    return;
  }

  const statusCode = err.statusCode && err.statusCode >= 400 && err.statusCode < 600 ? err.statusCode : 500;
  if (statusCode >= 500) {
    console.error('[CLICKSY] Server error:', err.message);
  }

  res.status(statusCode).json({
    error: statusCode >= 500 ? 'Something went wrong on the server. Please try again.' : err.message,
    code: typeof err.code === 'string' ? err.code : undefined,
  });
}
