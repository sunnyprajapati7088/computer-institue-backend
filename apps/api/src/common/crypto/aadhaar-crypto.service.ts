import { Injectable } from '@nestjs/common';
import { AppConfig } from '../../config/app-config.js';
import { hmacHex } from './ip-hash.js';
import {
  aadhaarLast4,
  decryptAadhaar,
  encryptAadhaar,
  maskAadhaar,
} from './aadhaar.js';

/** Aadhaar encryption at rest with AADHAAR_ENC_KEY. Only the masked form ever leaves the API. */
@Injectable()
export class AadhaarCryptoService {
  private readonly key: Buffer;
  private readonly lookupKey: Buffer;

  constructor(config: AppConfig) {
    this.key = config.aadhaarKey;
    this.lookupKey = config.aadhaarLookupKey;
  }

  /** Values for the students table: { aadhaarEnc, aadhaarLast4, aadhaarHash }. */
  protect(aadhaar: string): {
    aadhaarEnc: string;
    aadhaarLast4: string;
    aadhaarHash: string;
  } {
    return {
      aadhaarEnc: encryptAadhaar(aadhaar, this.key),
      aadhaarLast4: aadhaarLast4(aadhaar),
      aadhaarHash: this.lookupHash(aadhaar),
    };
  }

  /** Deterministic HMAC of the 12 digits, to find an Aadhaar already used without decrypting anything. */
  lookupHash(aadhaar: string): string {
    return hmacHex(this.lookupKey, aadhaar.replace(/\s/g, ''));
  }

  reveal(aadhaarEnc: string): string {
    return decryptAadhaar(aadhaarEnc, this.key);
  }

  mask(last4: string): string {
    return maskAadhaar(last4);
  }
}
