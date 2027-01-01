import request from "supertest";
import app from "../../app.js";

export interface RegisterBody {
  email: string;
  password: string;
  acceptTerms?: boolean;
  [extra: string]: unknown;
}

/**
 * Creates an account the way a student does and returns the supertest Response of the call that created it
 * (status 201, `body.user`, session cookie in `set-cookie`). Today that is one POST. IPD1.7 changes the body of this
 * function (register, then confirm with the emailed code); callers do not change.
 */
export async function registerAccount(body: RegisterBody) {
  return request(app).post("/api/auth/register").send(body);
}
