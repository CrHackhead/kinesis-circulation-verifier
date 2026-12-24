/** An error caused by client input; the API turns it into a 4xx JSON response. */
export class SignalInputError extends Error {
  constructor(
    message: string,
    public readonly status = 400,
  ) {
    super(message);
    this.name = 'SignalInputError';
  }
}
