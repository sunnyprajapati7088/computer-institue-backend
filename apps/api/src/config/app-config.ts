import { deriveKey, ipHashSalt } from '../common/crypto/ip-hash.js';
import type { Env } from './env.schema.js';

/** Validated configuration, injectable anywhere (the ConfigModule is global). */
export class AppConfig {
  constructor(readonly env: Env) {}

  get isProduction(): boolean {
    return this.env.NODE_ENV === 'production';
  }

  get aadhaarKey(): Buffer {
    return Buffer.from(this.env.AADHAAR_ENC_KEY, 'base64');
  }

  /** Salt for client-IP hashes (derived from AADHAAR_ENC_KEY, never stored). */
  get ipHashSalt(): Buffer {
    return (this.cachedIpSalt ??= ipHashSalt(this.aadhaarKey));
  }

  /** HMAC key for one-time email codes (derived from AADHAAR_ENC_KEY, never stored). */
  get otpHashKey(): Buffer {
    return (this.cachedOtpKey ??= deriveKey(this.aadhaarKey, 'vc:otp:v1'));
  }

  /** HMAC key for the Aadhaar duplicate-lookup hash (derived from AADHAAR_ENC_KEY). */
  get aadhaarLookupKey(): Buffer {
    return (this.cachedAadhaarLookupKey ??= deriveKey(
      this.aadhaarKey,
      'vc:aadhaar-lookup:v1',
    ));
  }

  private cachedIpSalt?: Buffer;
  private cachedOtpKey?: Buffer;
  private cachedAadhaarLookupKey?: Buffer;
}
