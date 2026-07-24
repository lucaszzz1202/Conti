export class NotFoundError extends Error {
  override readonly name = "NotFoundError";
}

export class ConflictError extends Error {
  override readonly name = "ConflictError";
}

export class ValidationError extends Error {
  override readonly name = "ValidationError";
}

export class UpstreamError extends Error {
  override readonly name = "UpstreamError";
}

export class ServiceUnavailableError extends Error {
  override readonly name = "ServiceUnavailableError";
}

export class AuthenticationError extends Error {
  override readonly name = "AuthenticationError";
}
