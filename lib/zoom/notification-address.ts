import { z } from "zod";

const address = z.email();

export function meetingNotificationAddress(value?: string | null) {
  const email = value?.trim();
  if (!email || !address.safeParse(email).success ||
      /(?:^sin-correo\+|\.(?:invalid|local|test|example)$|@example\.(?:com|net|org)$)/i.test(email)) {
    return null;
  }
  return email;
}
