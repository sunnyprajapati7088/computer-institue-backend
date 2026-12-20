import { Global, Module } from '@nestjs/common';
import { AadhaarCryptoService } from './aadhaar-crypto.service.js';

@Global()
@Module({ providers: [AadhaarCryptoService], exports: [AadhaarCryptoService] })
export class AadhaarCryptoModule {}
