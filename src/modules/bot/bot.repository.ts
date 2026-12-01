import type { Prisma } from "@prisma/client";
import { prisma } from "../../shared/database/prisma";
import { getBusinessId } from "../../shared/tenant/tenant-context";

export const botRepository = {
  async getSettings() {
    const business = await prisma.business.findFirst({
      where: { id: getBusinessId() },
      select: { botSettings: true },
    });
    return business?.botSettings;
  },

  async saveSettings(settings: Prisma.InputJsonObject) {
    await prisma.business.update({
      where: { id: getBusinessId() },
      data: { botSettings: settings },
      select: { id: true },
    });
  },
};
