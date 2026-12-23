export type DomainErrorCode =
  "AUTHENTICATION_ERROR" | "VALIDATION_ERROR" | "RESOURCE_NOT_FOUND" | "CONFLICT";

export class DomainError extends Error {
  readonly code: DomainErrorCode;
  readonly details: Record<string, unknown> | undefined;

  constructor(
    code: DomainErrorCode,
    message: string,
    details?: Record<string, unknown> | undefined,
  ) {
    super(message);
    this.name = "DomainError";
    this.code = code;
    this.details = details;
  }
}
