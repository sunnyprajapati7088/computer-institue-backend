import { Injectable } from '@nestjs/common';
import type { StampOrder, StampOrderCreatedDto } from '@vc/shared';
import { IdGeneratorService } from '../../common/ids/id-generator.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { FilesService, type UploadedFileLike } from '../files/files.service.js';

export const STAMP_ORDER_FOLDER = 'vc/stamp-orders';

@Injectable()
export class StampOrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ids: IdGeneratorService,
    private readonly files: FilesService,
  ) {}

  /**
   * Stores the optional reference image (private Cloudinary asset) first, then the order with a fresh
   * VCS/STM/<year>/<seq> number in one transaction (the number rolls back with a failed insert).
   * If the database write fails, the uploaded image is deleted again.
   */
  async create(
    input: StampOrder,
    image: UploadedFileLike | undefined,
  ): Promise<StampOrderCreatedDto> {
    const stored = image
      ? await this.files.storeImage(image, STAMP_ORDER_FOLDER, 'private')
      : undefined;
    try {
      return await this.prisma.$transaction(async (tx) => {
        const orderNo = await this.ids.nextStampOrderNo(tx);
        await tx.stampOrder.create({
          data: {
            orderNo,
            customerName: input.customerName,
            mobile: input.mobile,
            email: input.email || null,
            stampType: input.stampType,
            size: input.size || null,
            quantity: input.quantity,
            requiredText: input.requiredText,
            address: input.address,
            referenceImageKey: stored?.key ?? null,
          },
        });
        return { orderNo };
      });
    } catch (err) {
      if (stored) await this.files.deleteQuietly(stored.key, 'private');
      throw err;
    }
  }
}
