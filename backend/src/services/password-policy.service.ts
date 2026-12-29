const MIN_PASSWORD_LENGTH = 6;

export async function assertPasswordPolicy(password: string): Promise<void> {
  if (!password || password.length < MIN_PASSWORD_LENGTH) {
    throw Object.assign(
      new Error(`Password must be at least ${MIN_PASSWORD_LENGTH} characters long.`),
      { statusCode: 400 }
    );
  }
}
