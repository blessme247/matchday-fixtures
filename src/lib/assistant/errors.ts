// import { HttpErrorName } from "../http-request-helper";



// export type _ToolError = {
//   name: HttpErrorName;
//   message: string;
//   retryable: boolean;
//   retryAfterMs?: number;
// };

// function describe(e: _ToolError): string {
//   return `(${ e.name}): ${e.message}${e.retryable ? " | retryable" : ""}${e.retryAfterMs ? ` | retry after ${e.retryAfterMs}ms` : ""}`;
// }

// /** A tool failure whose message is written for the model and the user. Other errors stay in the server log. */
// export class ToolError extends Error {
//      constructor(readonly error: _ToolError) {
//         super(describe(error));
//         this.name = "ToolError";
//       }
// }

export type ToolErrorCode =
  | "invalid_parameter"
  | "invalid_request"
  | "missing_config"
  | "payment_required"
  | "rate_limited"
  | "timeout"
  | "unavailable";

export type ToolErrorDetails =
  | { code: ToolErrorCode; message: string; retryable: false }
  | { code: ToolErrorCode; message: string; retryable: true; retryAfterMs?: number };

/** A tool failure whose message is written for the model and the user. Other errors stay in the server log. */
export class ToolError extends Error {
  constructor(readonly details: ToolErrorDetails) {
    super(details.message);
    this.name = "ToolError";
  }
}

