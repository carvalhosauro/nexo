import { z } from 'zod';

function isTimezone(name: string): boolean {
  try {
    return Boolean(new Intl.DateTimeFormat('en', { timeZone: name }));
  } catch {
    return false;
  }
}

const list = z
  .string()
  .default('')
  .transform((v) =>
    v
      .split(',')
      .map((x) => x.trim().toLowerCase())
      .filter(Boolean),
  );

const schema = z.object({
  DATABASE_URL: z.string().min(1),
  PUBLIC_URL: z.url().transform((v) => v.replace(/\/+$/, '')),
  PORT: z.coerce.number().int().default(3000),
  GOOGLE_CLIENT_ID: z.string().default(''),
  GOOGLE_CLIENT_SECRET: z.string().default(''),
  ALLOWED_DOMAINS: list,
  ADMIN_EMAILS: list,
  TIMEZONE: z
    .string()
    .default('America/Sao_Paulo')
    .refine(isTimezone, 'TIMEZONE must be a name such as America/Sao_Paulo'),
  MODEL_CACHE_DIR: z.string().default('.models'),
  SEMANTIC_SEARCH: z.string().default('on'),
  GOOGLE_CHAT_SERVICE_ACCOUNT: z.string().default(''),
  GOOGLE_CHAT_PROJECT_NUMBER: z.string().default(''),
  /** Profile of whoever signs in without an invitation. */
  DEFAULT_ROLE: z
    .enum(['reader', 'member'])
    .or(z.literal('').transform(() => 'member' as const))
    .default('member'),
  DEV_LOGIN: z.string().default(''),
  NODE_ENV: z.string().default(''),
});

const signInWith = (devLogin: boolean, google: boolean) => {
  if (devLogin) return 'dev' as const;
  return google ? ('google' as const) : ('link' as const);
};

export type Env = ReturnType<typeof loadEnv>;

export function loadEnv(source: Record<string, string | undefined>) {
  const v = schema.parse(source);
  const devLogin = v.DEV_LOGIN === '1';
  if (devLogin && v.NODE_ENV === 'production') {
    throw new Error('DEV_LOGIN lets anyone in and cannot be used with NODE_ENV=production');
  }
  const google = [v.GOOGLE_CLIENT_ID, v.GOOGLE_CLIENT_SECRET, v.ALLOWED_DOMAINS.join()];
  // Half of the keys is a mistake. None of them means people get in with links.
  const withGoogle = Boolean(google[0] || google[1]);
  if (!devLogin && withGoogle && google.includes('')) {
    throw new Error('Set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and ALLOWED_DOMAINS');
  }
  return {
    databaseUrl: v.DATABASE_URL,
    publicUrl: v.PUBLIC_URL,
    port: v.PORT,
    google: { clientId: v.GOOGLE_CLIENT_ID, clientSecret: v.GOOGLE_CLIENT_SECRET },
    allowedDomains: v.ALLOWED_DOMAINS,
    adminEmails: v.ADMIN_EMAILS,
    defaultRole: v.DEFAULT_ROLE,
    timezone: v.TIMEZONE,
    modelCacheDir: v.MODEL_CACHE_DIR,
    semanticSearch: v.SEMANTIC_SEARCH !== 'off',
    chat:
      v.GOOGLE_CHAT_SERVICE_ACCOUNT && v.GOOGLE_CHAT_PROJECT_NUMBER
        ? {
            serviceAccount: v.GOOGLE_CHAT_SERVICE_ACCOUNT,
            projectNumber: v.GOOGLE_CHAT_PROJECT_NUMBER,
          }
        : null,
    devLogin,
    signIn: signInWith(devLogin, withGoogle),
  };
}
