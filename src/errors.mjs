export class OoxmlError extends Error {
  constructor(code, message, part, offset) {
    super(message);
    this.name = 'OoxmlError';
    this.code = code;
    this.part = part;
    this.offset = offset;
  }
}
