import { Injectable } from '@nestjs/common';
import { ENQUIRY_SUBJECT_CODES, type Enquiry } from '@vc/shared';
import { hashIp } from '../../common/crypto/ip-hash.js';
import { AppConfig } from '../../config/app-config.js';
import { PrismaService } from '../../prisma/prisma.service.js';

@Injectable()
export class EnquiriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfig,
  ) {}

  /** Stores a contact-form enquiry. The client IP is kept only as a salted hash. */
  async create(input: Enquiry, ip: string | undefined): Promise<void> {
    await this.prisma.enquiry.create({
      data: {
        name: input.name,
        phone: input.phone,
        email: input.email,
        subject: ENQUIRY_SUBJECT_CODES[input.subject],
        message: input.message,
        ipHash: ip ? hashIp(ip, this.config.ipHashSalt) : null,
      },
    });
  }
}
