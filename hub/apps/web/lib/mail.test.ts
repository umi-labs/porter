import { describe, expect, test } from "vitest";
import { smtpConfig } from "./mail";

describe("smtpConfig", () => {
  test("the documented names", () => {
    expect(
      smtpConfig({
        SMTP_HOST: "h",
        SMTP_PORT: "465",
        SMTP_USER: "u",
        SMTP_PASSWORD: "p",
        SMTP_FROM: "a@x.test",
      }),
    ).toEqual({ host: "h", port: 465, auth: { user: "u", pass: "p" }, from: "a@x.test" });
  });
  test("also SMTP_USERNAME, SMTP_FROM_ADDRESS and SMTP_FROM_NAME (as in a Resend-style .env)", () => {
    expect(
      smtpConfig({
        SMTP_HOST: "smtp.resend.com",
        SMTP_USERNAME: "resend",
        SMTP_PASSWORD: "re_x",
        SMTP_FROM_ADDRESS: "porter@mail.example.com",
        SMTP_FROM_NAME: "Porter",
      }),
    ).toEqual({
      host: "smtp.resend.com",
      port: 587,
      auth: { user: "resend", pass: "re_x" },
      from: '"Porter" <porter@mail.example.com>',
    });
  });
  test("no user: no auth", () => {
    expect(smtpConfig({ SMTP_HOST: "h" }).auth).toBeUndefined();
  });
});
