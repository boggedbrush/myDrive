class BadRequestError extends Error {
  code: number;

  constructor(args: string) {
    super(args);

    this.code = 400;
  }
}

export default BadRequestError;
