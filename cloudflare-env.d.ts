declare namespace Cloudflare {
  interface Env {
    AGENT_WHATSAPP_TOKEN?: string;
    AGENT_CALL_TOKEN?: string;
    META_APP_SECRET?: string;
    META_VERIFY_TOKEN?: string;
    META_ACCESS_TOKEN?: string;
    META_PHONE_NUMBER_ID?: string;
    AGENT_RELAY_URL?: string;
    AGENT_RELAY_TOKEN?: string;
    AI?: Ai;
    DB?: D1Database;
    BUCKET?: R2Bucket;
    CF_ACCESS_TEAM_DOMAIN?: string;
    CF_ACCESS_AUD?: string;
    AUTH_MODE?: string;
    DIRECT_ORIGIN?: string;
    ACCESS_ORIGIN?: string;
    PASSWORD_PEPPER?: string;
    LOGIN_LIMIT?: RateLimit;
    GOOGLE_CLIENT_ID?: string;
  }
}
