import e, { NextFunction } from "express";
import { validationResult } from "express-validator";
import { Request, Response } from "express";
import NotAuthorizedError from "../../utils/NotAuthorizedError";
import NotFoundError from "../../utils/NotFoundError";
import InternalServerError from "../../utils/InternalServerError";
import ForbiddenError from "../../utils/ForbiddenError";
import NotValidDataError from "../../utils/NotValidDataError";
import ConflictError from "../../utils/ConflictError";
import BadRequestError from "../../utils/BadRequestError";

export const middlewareValidationFunction = (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ errors: errors.array() });
  }
  next();
};

type HttpError = Error & {
  status?: number;
  statusCode?: number;
  expose?: boolean;
  type?: string;
};

export const middlewareErrorHandler = (
  error: HttpError,
  _req: Request,
  res: Response,
  _next: NextFunction
) => {
  console.log("Express route error: ", error);

  // The response is already streaming (a download that failed midway):
  // abort it so the client does not mistake it for a complete one.
  if (res.headersSent) {
    res.destroy(error);
    return;
  }

  // Request body errors from body-parser.
  if (error.type === "entity.too.large") {
    return res.status(413).send("Request body too large");
  }
  if (error.type === "entity.parse.failed") {
    return res.status(400).send("Malformed request body");
  }
  const status = error.status ?? error.statusCode;
  if (
    error.expose &&
    typeof status === "number" &&
    status >= 400 &&
    status < 500
  ) {
    return res.status(status).send(error.message);
  }

  // A malformed id (new ObjectId(...) or a Mongoose cast of the query).
  if (error.name === "BSONError") {
    return res.status(400).send("Invalid ID");
  }
  if (error.name === "CastError") {
    const kind = (error as HttpError & { kind?: string }).kind;
    return res
      .status(400)
      .send(kind === "ObjectId" ? "Invalid ID" : "Invalid request data");
  }

  if (
    error instanceof BadRequestError ||
    error instanceof NotAuthorizedError ||
    error instanceof ForbiddenError ||
    error instanceof NotFoundError ||
    error instanceof InternalServerError ||
    error instanceof NotValidDataError ||
    error instanceof ConflictError
  ) {
    return res.status(error.code).send(error.message);
  }

  res.status(500).send("Server error");
};
