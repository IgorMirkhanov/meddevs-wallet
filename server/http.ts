import type { Request, Response, NextFunction } from "express";
import { AppError } from "./types.js";

export function routeParam(req: Request, name: string): string {
  const value = req.params[name];
  if (Array.isArray(value)) return value[0] ?? "";
  return value ?? "";
}

export function bearerTokenFrom(req: Request): string {
  const header = req.header("authorization") ?? req.header("Authorization") ?? "";
  const match = header.match(/^Bearer\s+(.+)$/i);
  const token = match?.[1]?.trim() ?? "";
  if (!token) {
    throw new AppError(401, "customer_required", "Нужен заголовок Authorization: Bearer <token>");
  }
  return token;
}

export function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown> | unknown,
) {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

export function errorMiddleware(err: unknown, _req: Request, res: Response, _next: NextFunction): void {
  if (err instanceof AppError) {
    res.status(err.status).json({
      error: {
        code: err.code,
        message: err.message,
        details: err.details ?? null,
      },
    });
    return;
  }

  console.error(err);
  res.status(500).json({
    error: {
      code: "internal_error",
      message: "Внутренняя ошибка сервиса",
    },
  });
}

export function readIdempotencyKey(req: Request): string | null {
  const key = req.header("idempotency-key") ?? req.header("Idempotency-Key");
  return key?.trim() ? key.trim() : null;
}
