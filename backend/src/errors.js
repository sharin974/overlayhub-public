// Erreur avec code HTTP (module sans import : utilisable partout sans cycle)
export class HttpError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.statusCode = statusCode;
  }
}
