export class NeuroWeaveError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = "NeuroWeaveError";
    this.code = code;
    this.details = details;
  }
}
