import type { Prisma } from "@prisma/client";
import { prisma } from "../../shared/database/prisma";

export const conversationMemoryRepository = {
  async get(businessId: string, phone: string) {
    const row = await prisma.conversationMemory.findUnique({
      where: { businessId_phone: { businessId, phone } },
      select: { data: true },
    });
    return (row?.data ?? {}) as Prisma.JsonObject;
  },

  async save(businessId: string, phone: string, data: Prisma.InputJsonObject) {
    await prisma.conversationMemory.upsert({
      where: { businessId_phone: { businessId, phone } },
      create: { businessId, phone, data },
      update: { data },
      select: { businessId: true },
    });
  },
};
