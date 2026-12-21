/** Public OAuth web client id from GOOGLE_CLIENT_ID. Sign-in does not use the client secret. */
export function googleClientId(): string {
  return process.env.GOOGLE_CLIENT_ID || "";
}
